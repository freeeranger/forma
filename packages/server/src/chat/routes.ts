/**
 * POST <base>/api/chat  { chatId?, message }  →  text/event-stream of ChatEvents.
 * The final "done" event is preceded by { type: "chat", id } so the editor can continue the conversation.
 */
import express, { type Request, type RequestHandler, type Router } from "express";
import type { Role } from "../sync";
import type { SettingsStore } from "../settings";
import type { ToolContext } from "../tools";
import type { Workspace } from "../workspace";
import { Conversations, runChat, type ChatEvent } from "./agent";
import { describeError } from "./shared";

export type ChatMount = {
  ws: Workspace;
  settings: (req: Request) => SettingsStore;
  context: (req: Request) => ToolContext;
};

export function mountChat(router: Router, need: (role: Role) => RequestHandler, opts: ChatMount) {
  const conversations = new Conversations();

  router.post("/api/chat", need("edit"), express.json({ limit: "1mb" }), async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) return void res.status(400).json({ error: "Write a message first." });
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (e: ChatEvent | { type: "chat"; id: string }) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let stop = "end_turn";
    try {
      const id = await runChat({
        conversations,
        chatId: typeof req.body?.chatId === "string" ? req.body.chatId : undefined,
        message,
        settings: opts.settings(req).get(),
        ctx: opts.context(req),
        emit: (e) => {
          if (e.type === "done") stop = e.stop; // sent after the chat id below
          else send(e);
        },
        signal: abort.signal,
      });
      send({ type: "chat", id });
      send({ type: "done", stop: abort.signal.aborted ? "stopped" : stop });
    } catch (e) {
      if (!abort.signal.aborted) send({ type: "error", ...describeError(e) });
    }
    res.end();
  });

  router.delete("/api/chat/:id", need("edit"), (req, res) => {
    conversations.delete(String(req.params.id));
    res.json({ ok: true });
  });
}
