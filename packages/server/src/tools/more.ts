/** Gaps, code export, imports (web pages, Figma), and files. */
import { z } from "zod";
import { exportCode, exportTailwind, layerName, loadTailwind, tokensCss } from "@design/core";
import { captureToFrame, importFigma } from "../imports";
import { lines, text, tool } from "./registry";
import { defaultPage, feedback, requireLayer } from "./shared";
import { lookArg } from "./draw";

tool({
  name: "report_gap",
  title: "Report a missing capability",
  description: "Tell the developers what you needed to do and couldn't with these tools. It doesn't add tools; it records the gap.",
  input: { need: z.string().max(2000) },
  readOnly: true,
  run: ({ need }, ctx) => {
    ctx.reportGap?.(`${new Date().toISOString()} ${ctx.agent}: ${need}`);
    return text("Recorded. Carry on with the closest thing that works.");
  },
});

// ---------- handoff and imports ----------

tool({
  name: "export_code",
  title: "Export code",
  description:
    "Clean HTML and CSS for a frame or layer, for building it in a codebase: no editor ids, the tokens it uses included. " +
    "mode classes (styles in named classes, default), inline (as designed) or tailwind (Tailwind CSS v4 classes; css holds the @theme for the tokens it uses).",
  input: { id: z.string(), mode: z.enum(["classes", "inline", "tailwind"]).optional() },
  readOnly: true,
  run: async ({ id, mode }, ctx) => {
    requireLayer(ctx, id);
    const doc = ctx.ws.doc;
    const tokens = tokensCss(doc);
    const { html, css } =
      mode === "tailwind" ? exportTailwind(doc, id, tokens, await loadTailwind(tokens)) : exportCode(doc, id, mode ?? "classes", tokens);
    return text(`<!-- HTML -->\n${html}\n\n/* CSS */\n${css || "/* (none) */"}`);
  },
});

tool({
  name: "capture_url",
  title: "Capture web page",
  description:
    "Capture a live web page into a new frame of editable layers (HTML with inline styles), e.g. to redesign an existing site. What changes at tablet and phone width, and on hover, press and focus, comes along as data-style-* overrides. width is the browser width (default 1440).",
  input: {
    url: z.string(),
    width: z.number().int().min(320).max(3840).optional(),
    name: z.string().optional(),
    page: z.string().optional(),
    look: lookArg,
  },
  run: async ({ url, width, name, page, look }, ctx, origin) => {
    const r = await captureToFrame(
      ctx.ws,
      url,
      { width, name, page: page ?? defaultPage(ctx), allowPrivate: ctx.allowPrivateUrls },
      origin,
    );
    return {
      content: [
        {
          type: "text",
          text: [
            `Captured into frame "${layerName(ctx.ws.doc, r.id)}" #${r.id}.`,
            ...r.warnings.slice(0, 10).map((w) => `Note: ${w}`),
          ].join("\n"),
        },
        ...(await feedback(ctx, [r.id], [r.id], look)),
      ],
    };
  },
});

tool({
  name: "import_figma",
  title: "Import from Figma",
  description:
    "Import a Figma file (or one node, if the URL has node-id) as new pages and frames, with auto layout, styles, text, images, vectors " +
    "and components. Needs a Figma personal access token, saved by the person in settings or passed as token.",
  input: { url: z.string().describe("figma.com/design/… or file key"), token: z.string().optional() },
  run: async ({ url, token }, ctx, origin) => {
    const r = await importFigma(ctx.ws, url, token ?? ctx.figmaToken?.() ?? "", origin);
    return lines(
      `Imported ${r.frames.length} frames on ${r.pages.length} new page${r.pages.length === 1 ? "" : "s"} (${r.pages.join(", ")}).`,
      ...r.warnings.slice(0, 15).map((w) => `Note: ${w}`),
    );
  },
});

// ---------- files (hosted, account-level endpoint) ----------

tool({
  name: "list_files",
  title: "List files",
  description:
    "Design files you can open. Tools work on the active file: the one marked active (the person's open file, or the one you opened).",
  input: {},
  readOnly: true,
  hostedOnly: true,
  run: (_args, ctx) =>
    text(
      ctx
        .files!.list()
        .map((f) => `file "${f.name}" #${f.id}${f.role === "view" ? " (view only)" : ""}${f.active ? " [active]" : ""} ${f.url}`)
        .join("\n") || "No files yet.",
    ),
});

tool({
  name: "open_file",
  title: "Open file",
  description: "Make a file the active one; following tool calls work on it.",
  input: { id: z.string() },
  hostedOnly: true,
  readOnly: true,
  run: async ({ id }, ctx) => {
    await ctx.files!.open(id);
    return text(`Opened #${id}. Call outline to see it.`);
  },
});

tool({
  name: "create_file",
  title: "Create file",
  description: "Create a new design file and make it active.",
  input: { name: z.string() },
  hostedOnly: true,
  run: async ({ name }, ctx) => {
    const id = await ctx.files!.create(name);
    return text(`Created and opened file #${id}.`);
  },
});
