/** Design tokens and the design brief. */
import { z } from "zod";
import { briefText, deleteToken, parseTokenModes, setBrief, setToken, setTokensCss, tokensCss } from "@design/core";
import { lines, text, tool } from "./registry";
import { feedback, framesUsing } from "./shared";

// ---------- tokens and brief ----------

tool({
  name: "tokens",
  title: "Tokens",
  description: "The design tokens (CSS variables in tokens.css, usable in any frame as var(--name)), with their value in each mode.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => {
    const { modes, tokens } = parseTokenModes(tokensCss(ws.doc));
    if (!tokens.length) return text("No tokens yet. set_tokens adds them.");
    const kinds = [...new Set(tokens.map((t) => t.kind))];
    return lines(
      modes.length ? `Modes: ${modes.join(", ")} (set theme on a frame to use one).` : "",
      ...kinds.flatMap((k) => [
        `${k}:`,
        ...tokens
          .filter((t) => t.kind === k)
          .map(
            (t) =>
              `  ${t.name}: ${t.value || "(not set)"}${Object.entries(t.modes)
                .map(([m, v]) => ` · ${m}: ${v}`)
                .join("")}`,
          ),
      ]),
    );
  },
});

tool({
  name: "set_tokens",
  title: "Set tokens",
  description:
    'Add or change tokens: set [{ name: "--color-primary", value: "#7c3aed", mode? }], remove names, or replace tokens.css ' +
    'entirely with css. mode sets a variable\'s value in a theme (e.g. "dark"). Everything using a token restyles.',
  input: {
    set: z.array(z.object({ name: z.string(), value: z.string(), mode: z.string().optional() })).optional(),
    remove: z.array(z.string()).optional(),
    css: z.string().optional().describe("The whole tokens.css (replaces it; keep variables frames already use)"),
    look: z.boolean().optional().describe("false: no picture of the frames using these tokens afterwards"),
  },
  run: async ({ set, remove, css, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if (!set?.length && !remove?.length && css === undefined) throw new Error("Give set, remove or css.");
    doc.transact(() => {
      if (css !== undefined) setTokensCss(doc, css, origin);
      for (const t of set ?? []) setToken(doc, t.name.startsWith("--") ? t.name : `--${t.name}`, t.value, origin, t.mode);
      for (const name of remove ?? []) deleteToken(doc, name.startsWith("--") ? name : `--${name}`, origin);
    }, origin);
    // A picture of where the change shows: frames that use the changed variables.
    const names = [...(set ?? []).map((t) => t.name), ...(remove ?? [])].map((n) => (n.startsWith("--") ? n : `--${n}`));
    const frames = framesUsing(ctx, css !== undefined ? [] : names);
    return {
      content: [
        {
          type: "text",
          text: `Tokens updated (${(set?.length ?? 0) + (remove?.length ?? 0)} change${(set?.length ?? 0) + (remove?.length ?? 0) === 1 ? "" : "s"}${css !== undefined ? ", file replaced" : ""}).`,
        },
        ...(await feedback(ctx, frames, frames, look)),
      ],
    };
  },
});

tool({
  name: "brief",
  title: "Brief",
  description: "The design brief (design.md): what this design is for, the brand and the rules to keep. Read it before designing.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => text(briefText(ws.doc).trim() || "No brief yet. set_brief records one (what it's for, audience, brand, rules)."),
});

tool({
  name: "set_brief",
  title: "Set brief",
  description:
    "Write the design brief (Markdown, replaces it): purpose, audience, brand voice, type and color decisions, rules to keep. People and agents read it first.",
  input: { text: z.string().max(50_000) },
  run: ({ text: t }, ctx, origin) => {
    setBrief(ctx.ws.doc, t, origin);
    return text("Brief saved (design.md).");
  },
});
