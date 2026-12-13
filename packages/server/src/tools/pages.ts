/** Pages: list and edit. */
import { z } from "zod";
import { createPage, deletePage, framesOnPage, listPages, renamePage } from "@design/core";
import { lines, text, tool } from "./registry";
import { defaultPage } from "./shared";

// ---------- pages ----------

tool({
  name: "pages",
  title: "Pages",
  description: "Pages with their ids and frame counts; the one the person is viewing is marked.",
  input: {},
  readOnly: true,
  run: (_args, ctx) => {
    const current = defaultPage(ctx);
    return text(
      listPages(ctx.ws.doc)
        .map(
          (p) =>
            `page "${p.name}" #${p.id}: ${framesOnPage(ctx.ws.doc, p.id).length} frames${p.id === current ? " (the person is viewing it)" : ""}`,
        )
        .join("\n"),
    );
  },
});

tool({
  name: "edit_pages",
  title: "Edit pages",
  description: "Create, rename or delete pages (deleting a page deletes its frames). Move frames between pages with edit { id, page }.",
  input: {
    create: z.array(z.string()).optional(),
    rename: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    remove: z.array(z.string()).optional(),
  },
  destructive: true,
  run: ({ create, rename, remove }, ctx, origin) => {
    const doc = ctx.ws.doc;
    const made: string[] = [];
    doc.transact(() => {
      for (const name of create ?? []) made.push(`"${name}" #${createPage(doc, name, origin).ids[0]}`);
      for (const r of rename ?? []) renamePage(doc, r.id, r.name, origin);
      for (const id of remove ?? []) deletePage(doc, id, origin);
    }, origin);
    return lines(
      made.length && `Created ${made.join(", ")}.`,
      rename?.length && `Renamed ${rename.length}.`,
      remove?.length && `Deleted ${remove.length}.`,
    );
  },
});
