/**
 * The chat over HTTP. A person's conversations on the design (chats.ts), for all of their devices:
 *
 *   GET    <base>/api/chats                      { chats: [{ id, title, at, running }] }, newest first
 *   POST   <base>/api/chats/import               { chats: [{ id, at, items }] }  (from a browser that kept them itself)
 *   GET    <base>/api/chats/:id/live             text/event-stream: the conversation, then its reply's events until it ends
 *   GET    <base>/api/chats/:id/status?unlike=…  how its reply is going; waits while it's `unlike` (for notifications)
 *   POST   <base>/api/chats/:id/stop
 *   POST   <base>/api/chats/:id/undone           { item, undone }
 *   DELETE <base>/api/chats/:id,  POST …/restore (for a little while)
 *
 *   POST   <base>/api/chat             { chatId, userId, replyId, message, images?: [{ mediaType, data, thumb }] }
 *                                      or { chatId, userId, replyId, again: { how, withoutImages?, undone? } }
 *                                      Either with `profile`: whose settings to use, here and from now on.
 *                                      Answers like /live. The reply goes on when the connection doesn't.
 *   POST   <base>/api/chat/permission  { id, allow }  answers a "permission" event (Claude Code with full access)
 *   POST   <base>/api/chat/steer       { chatId, id, message }  passes a message to the reply under way
 */
import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import { z } from "zod";
import type { ChatMessage } from "@forma/core";
import type { Role } from "../sync";
import type { SettingsStore } from "../settings";
import type { ToolContext } from "../tools";
import type { Workspace } from "../workspace";
import { CHAT_ID, ChatConflict, Chats } from "./chats";
import { modelLists } from "./models";
import { MAX_IMAGES, parseImages, type ChatImage } from "./shared";

export type ChatMount = {
  ws: Workspace;
  person: (req: Request) => SettingsStore;
  context: (req: Request) => ToolContext;
  /** Whose chats these are. */
  owner: (req: Request) => string;
  /** The folder for a person's chats on this design. */
  chatsDir: (owner: string) => string;
  /** Where this machine's Claude Code reaches the design (its MCP URL); leave out where it isn't offered. */
  claudeCodeUrl?: string;
  /** false: Claude Code gets the design's tools only, whatever the settings say (a personal server without --full-access). */
  fullAccess?: boolean;
};

/** Keeps the connection alive through proxies, and tells a device whose network changed that it's gone. */
const HEARTBEAT = 15_000;

const id = z.string().regex(CHAT_ID);
const thumb = z
  .string()
  .regex(/^data:image\/(webp|jpeg|png);base64,/)
  .max(200_000);
const part = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({ kind: z.literal("thinking"), text: z.string(), start: z.number().optional(), ms: z.number().optional() }),
  z.object({
    kind: z.literal("tool"),
    id: z.string(),
    name: z.string().optional(),
    title: z.string(),
    doing: z.string().optional(),
    failed: z.string().optional(),
    look: z.boolean().optional(),
    status: z.enum(["running", "ok", "error"]),
    summary: z.string().optional(),
  }),
  z.object({
    kind: z.literal("ask"),
    id: z.string(),
    title: z.string(),
    detail: z.string(),
    status: z.enum(["waiting", "allowed", "denied", "expired"]),
  }),
  z.object({ kind: z.literal("steer"), id: z.string(), text: z.string(), status: z.enum(["sending", "read"]) }),
]);
const item = z.discriminatedUnion("role", [
  z.object({ id: z.string(), role: z.literal("user"), text: z.string(), images: z.array(thumb).max(MAX_IMAGES).optional() }),
  z.object({
    id: z.string(),
    role: z.literal("assistant"),
    parts: z.array(part),
    changed: z.array(z.string()).optional(),
    made: z.array(z.string()).optional(),
    removed: z.array(z.string()).optional(),
    summary: z.string().optional(),
    undone: z.boolean().optional(),
  }),
  z.object({ id: z.string(), role: z.literal("notice"), text: z.string() }),
  z.object({ id: z.string(), role: z.literal("error"), text: z.string(), code: z.enum(["auth", "setup", "images"]).optional() }),
]);
const imported = z.object({ chats: z.array(z.object({ id, at: z.number(), items: z.array(item) })).max(50) });

const sent = z.object({
  chatId: id,
  userId: id,
  replyId: id,
  message: z.string().optional(),
  profile: z.string().optional(),
  again: z.object({ how: z.enum(["retry", "fresh"]), withoutImages: z.boolean().optional(), undone: z.boolean().optional() }).optional(),
});

/** Start an event stream; the returned function sends to it. */
function stream(res: Response) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const beat = setInterval(() => res.write(": still here\n\n"), HEARTBEAT);
  res.on("close", () => clearInterval(beat));
  return (m: ChatMessage) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(m)}\n\n`);
    // The reply is over, or there was none under way.
    if (m.type === "end" || (m.type === "chat" && !m.running)) res.end();
  };
}

export function mountChat(router: Router, need: (role: Role) => RequestHandler, opts: ChatMount) {
  const chats = new Chats(opts.ws, opts.chatsDir);
  const edit = need("edit");
  const json = express.json({ limit: "1mb" });
  const chatOf = (req: Request) => String(req.params.id);
  /** Answer what a conversation doesn't have. */
  const found = (res: Response, ok: boolean) =>
    ok ? void res.json({ ok: true }) : void res.status(404).json({ error: "That conversation is gone." });

  router.get("/api/chats", edit, async (req, res) => void res.json({ chats: await chats.list(opts.owner(req)) }));

  router.post("/api/chats/import", edit, express.json({ limit: "20mb" }), async (req, res) => {
    const body = imported.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Those aren't chats." });
    await chats.import(opts.owner(req), body.data.chats);
    res.json({ ok: true });
  });

  router.get("/api/chats/:id/live", edit, async (req, res) => {
    // Nothing goes out before we know there's something to follow.
    let send: ((m: ChatMessage) => void) | undefined;
    const attached = await chats.attach(opts.owner(req), chatOf(req), (m) => {
      send ??= stream(res);
      send(m);
    });
    if (!attached) return void res.status(404).json({ error: "That conversation is gone." });
    res.on("close", attached.detach);
  });

  router.get("/api/chats/:id/status", edit, async (req, res) => {
    const unlike = typeof req.query.unlike === "string" ? req.query.unlike : undefined;
    const status = await chats.status(opts.owner(req), chatOf(req), unlike);
    if (status) res.json(status);
    else res.status(404).json({ error: "That conversation is gone." });
  });

  router.post("/api/chats/:id/stop", edit, async (req, res) => found(res, await chats.stop(opts.owner(req), chatOf(req))));
  router.post("/api/chats/:id/undone", edit, json, async (req, res) =>
    found(res, await chats.setUndone(opts.owner(req), chatOf(req), String(req.body?.item), req.body?.undone === true)),
  );
  router.post("/api/chats/:id/restore", edit, async (req, res) => found(res, await chats.restore(opts.owner(req), chatOf(req))));
  router.delete("/api/chats/:id", edit, async (req, res) => found(res, await chats.remove(opts.owner(req), chatOf(req))));

  // Room for a few attached images (the editor downscales them first).
  router.post("/api/chat", edit, express.json({ limit: "40mb" }), async (req, res) => {
    const body = sent.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Expected { chatId, userId, replyId, message }." });
    const message = body.data.message?.trim() ?? "";
    if (!message && !body.data.again) return void res.status(400).json({ error: "Write a message first." });
    let images: ChatImage[];
    let thumbs: string[];
    try {
      images = parseImages(req.body?.images);
      thumbs = images.map((_, i) => thumb.parse((req.body.images as { thumb?: unknown }[])[i].thumb));
    } catch (e) {
      return void res.status(400).json({ error: e instanceof z.ZodError ? "An image has no thumbnail." : (e as Error).message });
    }
    const person = opts.person(req);
    const dir = opts.chatsDir(opts.owner(req));
    // The one the person saw as they sent it, should another device have switched.
    const profile = body.data.profile ? person.profile(body.data.profile) : person.of(dir);
    if (!profile) return void res.status(400).json({ error: "That profile was deleted. Choose another one." });
    person.use(profile.id, dir);
    const settings = profile.get();
    let send: ((m: ChatMessage) => void) | undefined;
    try {
      const detach = await chats.send(
        opts.owner(req),
        { ...body.data, message, images, thumbs },
        {
          settings: opts.fullAccess === false ? { ...settings, ai: { ...settings.ai, access: "design" } } : settings,
          lists: modelLists(profile),
          ctx: opts.context(req),
          claudeCodeUrl: opts.claudeCodeUrl,
        },
        (m) => {
          send ??= stream(res);
          send(m);
        },
      );
      res.on("close", detach);
    } catch (e) {
      if (!(e instanceof ChatConflict)) throw e;
      res.status(409).json({ error: e.message });
    }
  });

  // A message for the reply that's running (steering): { chatId, id, message }. 409 when none is running
  // (it just ended): the editor then sends it as the next message instead.
  router.post("/api/chat/steer", edit, json, async (req, res) => {
    const { chatId, id } = req.body ?? {};
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (typeof chatId !== "string" || typeof id !== "string" || !CHAT_ID.test(id) || !message)
      return void res.status(400).json({ error: "Expected { chatId, id, message }." });
    if (!(await chats.steer(opts.owner(req), chatId, { id, text: message })))
      return void res.status(409).json({ error: "No reply is running." });
    res.json({ ok: true });
  });

  // The person's answer to Claude Code's question (full access): { id, allow }.
  router.post("/api/chat/permission", edit, json, async (req, res) => {
    const { id, allow } = req.body ?? {};
    if (typeof id !== "string" || typeof allow !== "boolean") return void res.status(400).json({ error: "Expected { id, allow }." });
    if (!(await chats.answer(opts.owner(req), id, allow)))
      return void res.status(404).json({ error: "That question isn't waiting anymore." });
    res.json({ ok: true });
  });
}
