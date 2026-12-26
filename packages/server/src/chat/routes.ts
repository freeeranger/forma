/**
 * POST <base>/api/chat  { chatId?, message, images?: [{ mediaType, data }], retry? }  →  text/event-stream of ChatEvents.
 * The final "done" event is preceded by { type: "chat", id } so the editor can continue the conversation.
 * POST <base>/api/chat/permission  { id, allow }  answers a "permission" event (Claude Code with full access).
 * POST <base>/api/chat/steer  { chatId, id, message }  passes a message to the reply under way (steering).
 */
import express, { type Request, type RequestHandler, type Router } from "express";
import type { Role } from "../sync";
import type { SettingsStore } from "../settings";
import type { ToolContext } from "../tools";
import type { Workspace } from "../workspace";
import { Conversations, runChat, type ChatEvent } from "./agent";
import { answerPermission, claudeCodeStatus } from "./claudeCode";
import { describeError, parseImages, type ChatImage } from "./shared";

export type ChatMount = {
  ws: Workspace;
  settings: (req: Request) => SettingsStore;
  context: (req: Request) => ToolContext;
  /** Where this machine's Claude Code reaches the design (its MCP URL); leave out where it isn't offered. */
  claudeCodeUrl?: string;
  /** false: Claude Code gets the design's tools only, whatever the settings say (a personal server without --full-access). */
  fullAccess?: boolean;
};

export function mountChat(router: Router, need: (role: Role) => RequestHandler, opts: ChatMount) {
  const conversations = new Conversations();

  // Room for a few attached images (the editor downscales them first).
  router.post("/api/chat", need("edit"), express.json({ limit: "40mb" }), async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) return void res.status(400).json({ error: "Write a message first." });
    let images: ChatImage[];
    try {
      images = parseImages(req.body?.images);
    } catch (e) {
      return void res.status(400).json({ error: (e as Error).message });
    }
    const settings = opts.settings(req).get();
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (e: ChatEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let stop = "end_turn";
    try {
      const id = await runChat({
        conversations,
        chatId: typeof req.body?.chatId === "string" ? req.body.chatId : undefined,
        message,
        images,
        retry: req.body?.retry === "undone" || req.body?.retry === "again" ? req.body.retry : undefined,
        settings: opts.fullAccess === false ? { ...settings, ai: { ...settings.ai, access: "design" } } : settings,
        ctx: opts.context(req),
        emit: (e) => {
          if (e.type === "done")
            stop = e.stop; // sent after the chat id below
          else send(e);
        },
        signal: abort.signal,
        claudeCodeUrl: opts.claudeCodeUrl,
      });
      send({ type: "chat", id });
      send({ type: "done", stop: abort.signal.aborted ? "stopped" : stop });
    } catch (e) {
      if (!abort.signal.aborted) send({ type: "error", ...describeError(e) });
    }
    res.end();
  });

  // A message for the reply that's running (steering): { chatId, id, message }. 409 when none is running
  // (it just ended): the editor then sends it as the next message instead.
  router.post("/api/chat/steer", need("edit"), express.json({ limit: "1mb" }), (req, res) => {
    const { chatId, id } = req.body ?? {};
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (typeof chatId !== "string" || typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || !message)
      return void res.status(400).json({ error: "Expected { chatId, id, message }." });
    if (!conversations.steer(chatId, { id, text: message })) return void res.status(409).json({ error: "No reply is running." });
    res.json({ ok: true });
  });

  // Is the person's Claude Code installed and signed in? Never asked on a team's server.
  router.get("/api/chat/claude-code", need("edit"), async (req, res) => {
    if (!opts.claudeCodeUrl) return void res.json({ installed: false, hosted: true });
    res.json(await claudeCodeStatus(req.query.fresh === "1"));
  });

  // The person's answer to Claude Code's question (full access): { id, allow }.
  router.post("/api/chat/permission", need("edit"), express.json(), (req, res) => {
    const { id, allow } = req.body ?? {};
    if (typeof id !== "string" || typeof allow !== "boolean") return void res.status(400).json({ error: "Expected { id, allow }." });
    if (!answerPermission(id, allow)) return void res.status(404).json({ error: "That question isn't waiting anymore." });
    res.json({ ok: true });
  });

  router.delete("/api/chat/:id", need("edit"), (req, res) => {
    conversations.delete(String(req.params.id));
    res.json({ ok: true });
  });
}
