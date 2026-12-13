/** Comments: read, reply, comment. */
import { z } from "zod";
import { addComment, getNode, isFrame, layerName, listComments, replyToComment, resolveComment, type Comment } from "@design/core";
import { text, tool, type ToolContext } from "./registry";
import { requireLayer } from "./shared";

// ---------- comments ----------

function formatComment(ctx: ToolContext, c: Comment): string {
  const doc = ctx.ws.doc;
  const about = c.target && getNode(doc, c.target) ? ` about "${layerName(doc, c.target)}" #${c.target}` : "";
  const where = c.frame && getNode(doc, c.frame) ? ` on "${layerName(doc, c.frame)}" #${c.frame}` : "";
  const out = [`comment #${c.id}${where}${about}${c.resolved ? " [resolved]" : ""}`, `  ${c.author}: ${c.text}`];
  for (const r of c.replies) out.push(`  ${r.author}${r.ai ? " (AI)" : ""}: ${r.text}`);
  return out.join("\n");
}

tool({
  name: "comments",
  title: "Comments",
  description:
    "Comments people left on the canvas. filter ai (default): open threads addressed to you with @ai; open: all unresolved; all. " +
    "For @ai requests: do what they ask, then reply (resolve: true when done).",
  input: { filter: z.enum(["ai", "open", "all"]).optional() },
  readOnly: true,
  run: ({ filter }, ctx) => {
    const f = filter ?? "ai";
    const list = listComments(ctx.ws.doc, { includeResolved: f === "all", aiOnly: f === "ai" });
    if (!list.length) return text(f === "ai" ? "No open @ai comments." : "No comments.");
    return text(list.map((c) => formatComment(ctx, c)).join("\n\n"));
  },
});

tool({
  name: "reply",
  title: "Reply to comment",
  description: "Reply in a comment thread, e.g. to say what you changed; resolve: true closes it.",
  input: { id: z.string(), text: z.string(), resolve: z.boolean().optional() },
  run: ({ id, text: t, resolve }, ctx, origin) => {
    replyToComment(ctx.ws.doc, id, { author: ctx.agent, text: t, ai: true }, origin);
    if (resolve) resolveComment(ctx.ws.doc, id, true, origin);
    return text(resolve ? "Replied and resolved." : "Replied.");
  },
});

tool({
  name: "comment",
  title: "Add comment",
  description: "Pin a comment on a frame (optionally about a layer): a question for the person, or a note on a decision.",
  input: {
    frame: z.string(),
    text: z.string(),
    about: z.string().optional().describe("Layer id"),
    x: z.number().optional(),
    y: z.number().optional(),
  },
  run: ({ frame, text: t, about, x, y }, ctx, origin) => {
    if (!isFrame(requireLayer(ctx, frame))) throw new Error(`#${frame} isn't a frame.`);
    const id = addComment(
      ctx.ws.doc,
      { frame, target: about ?? null, x: x ?? 24, y: y ?? 24, author: ctx.agent, text: t, ai: true },
      origin,
    );
    return text(`Comment #${id} added.`);
  },
});
