/** Versions, undo, and the task: show, finish. */
import { z } from "zod";
import { layerName } from "@design/core";
import { text, tool } from "./registry";
import { requireLayer } from "./shared";

// ---------- versions, undo, collaboration ----------

tool({
  name: "versions",
  title: "Versions",
  description: "Saved versions of the design (named ones and autosaves), newest first.",
  input: {},
  readOnly: true,
  run: async (_args, { ws }) => {
    const list = await ws.versions.list();
    if (!list.length) return text("No versions yet. save_version saves one.");
    return text(
      list
        .slice(0, 30)
        .map(
          (v) =>
            `version #${v.id} "${v.name}" ${new Date(v.at).toISOString().slice(0, 16).replace("T", " ")} by ${v.author}${v.auto ? " (autosave)" : ""}, ${v.frames} frames`,
        )
        .join("\n"),
    );
  },
});

tool({
  name: "save_version",
  title: "Save version",
  description: "Save a named version of the whole design (e.g. before a big change), so it can be restored.",
  input: { name: z.string() },
  run: async ({ name }, ctx) => {
    const v = await ctx.ws.versions.create({ name, author: ctx.agent });
    return text(`Saved version "${v?.name ?? name}"${v ? ` #${v.id}` : ""}.`);
  },
});

tool({
  name: "restore_version",
  title: "Restore version",
  description: "Bring back a saved version (the current design is saved as a version first, so nothing is lost).",
  input: { id: z.string() },
  destructive: true,
  run: async ({ id }, ctx) => {
    await ctx.ws.versions.restore(id, ctx.agent);
    return text(`Restored version #${id}. The design before it was saved as a version.`);
  },
});

tool({
  name: "undo",
  title: "Undo AI",
  description: "Undo the last AI change (your last task, normally), or redo it. People can do the same with Undo AI in the editor.",
  input: { redo: z.boolean().optional() },
  run: ({ redo }, ctx) => {
    const before = ctx.ws.agents.state;
    if (redo ? !before.redo : !before.undo) return text(`Nothing to ${redo ? "redo" : "undo"}.`);
    if (redo) ctx.ws.agents.redo();
    else ctx.ws.agents.undo();
    return text(`${redo ? "Redid" : "Undid"}: ${redo ? before.redo : before.undo}.`);
  },
});

tool({
  name: "show",
  title: "Show the person",
  description:
    "Select layers in the person's editor and bring them into view (switching page if needed), e.g. to present what you made. note shows next to it.",
  input: { ids: z.array(z.string()).min(1).max(50), note: z.string().max(200).optional() },
  readOnly: true,
  run: ({ ids, note }, ctx) => {
    ids.forEach((id) => {
      requireLayer(ctx, id);
    });
    if (!ctx.ws.sync.editorCount) return text("No editor is open; nothing to show it in.");
    ctx.ws.sync.broadcast({ type: "agent-focus", agent: ctx.agent, ids, note });
    return text(`Showing ${ids.map((id) => `"${layerName(ctx.ws.doc, id)}"`).join(", ")} in the editor.`);
  },
});

tool({
  name: "finish",
  title: "Finish",
  description:
    "Say you're done with the task: the editor stops showing you as working and closes your undo step. (Or pass done: true on your last change.)",
  input: { summary: z.string().max(300).optional().describe("One line on what you did, shown to the person") },
  readOnly: true,
  // callTool closes the task after this (with a last review of what it changed).
  run: ({ summary }, ctx) => {
    if (summary && ctx.ws.sync.editorCount) ctx.ws.sync.broadcast({ type: "notice", text: `${ctx.agent}: ${summary}` });
    return text("Done.");
  },
});
