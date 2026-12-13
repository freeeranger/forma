/** Images, icons, fonts and the design's assets. */
import { z } from "zod";
import { findFonts } from "../fonts";
import { searchIcons } from "../icons";
import { findImages } from "../media";
import { fetchPublic } from "../net";
import { text, tool } from "./registry";

// ---------- images, icons, fonts ----------

tool({
  name: "find_images",
  title: "Find images",
  description: "Search openly licensed photos (Openverse). Returns direct https URLs with size and credit, for <img src> or add_image.",
  input: { query: z.string(), shape: z.enum(["wide", "tall", "square"]).optional(), limit: z.number().int().min(1).max(30).optional() },
  readOnly: true,
  run: async ({ query, shape, limit }) => {
    const found = await findImages(query, { shape, limit: limit ?? 10 });
    if (!found.length) return text(`No images for "${query}". Try other words.`);
    return text(
      found
        .map((f) => `${f.url}${f.width ? ` (${f.width}×${f.height})` : ""} — ${f.title || "untitled"}, by ${f.credit}, ${f.license}`)
        .join("\n"),
    );
  },
});

tool({
  name: "find_icons",
  title: "Find icons",
  description:
    'Search 200,000+ open-source icons (Iconify). Names like lucide:arrow-right go in <span data-icon="…"></span> in draw. set limits to one icon set (lucide, tabler, ph, mdi, heroicons…).',
  input: { query: z.string(), set: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
  readOnly: true,
  run: async ({ query, set, limit }) => {
    const r = await searchIcons(query, { limit: limit ?? 24, prefixes: set ? [set] : undefined });
    return text(r.icons.length ? r.icons.join("\n") : `No icons for "${query}".`);
  },
});

tool({
  name: "find_fonts",
  title: "Find fonts",
  description:
    "Google Fonts by name or category (serif, sans-serif, display, handwriting, monospace), most popular first, with weights. Use any of them by name in font-family: it's imported automatically.",
  input: {
    query: z.string().optional(),
    category: z.enum(["serif", "sans-serif", "display", "handwriting", "monospace"]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  },
  readOnly: true,
  run: async ({ query, category, limit }) => {
    const fonts = await findFonts({ query, category, limit: limit ?? 30 });
    if (!fonts.length) return text("No fonts match.");
    return text(fonts.map((f) => `${f.family} (${f.category}; weights ${f.weights.join(", ")}${f.italic ? "; italics" : ""})`).join("\n"));
  },
});

tool({
  name: "assets",
  title: "Images in the design",
  description: "Images saved in the design's assets folder (uploaded by people or saved with add_image), with their src.",
  input: {},
  readOnly: true,
  run: async (_args, { ws }) => {
    const list = await ws.listAssets();
    return text(list.length ? list.map((a) => `${a.src} (${Math.round(a.size / 1024)} KB)`).join("\n") : "No images yet.");
  },
});

tool({
  name: "add_image",
  title: "Save image",
  description: "Download an image URL into the design's assets (so it keeps working offline). Returns the src to use.",
  input: { url: z.string() },
  run: async ({ url }, ctx) => {
    const { data, contentType } = await fetchPublic(url, { allowPrivate: ctx.allowPrivateUrls, accept: "image/*" });
    const type = contentType.split(";")[0].trim() || "application/octet-stream";
    if (!type.startsWith("image/")) throw new Error(`That URL is ${type || "not an image"}, not an image.`);
    const src = await ctx.ws.saveAsset(data, type);
    return text(`Saved. Use src="${src}"`);
  },
});
