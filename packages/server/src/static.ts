/** Serves the built editor (a single-page app) from dist/editor or the editor workspace's build. */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";

const here = dirname(fileURLToPath(import.meta.url));
// DESIGN_EDITOR_DIST: serve another editor build (tests building into their own folder).
export const editorDist =
  [process.env.DESIGN_EDITOR_DIST, resolve(here, "editor"), resolve(here, "../../editor/dist")].find(
    (d): d is string => !!d && existsSync(join(d, "index.html")),
  ) ?? resolve(here, "../../editor/dist");

/**
 * The editor runs only its own scripts. Designs are sanitized HTML, but this
 * keeps a sanitizer slip from becoming script. Designs may load images and
 * fonts from anywhere and stylesheets (web fonts) over https.
 */
const EDITOR_CSP = [
  "default-src 'self'",
  // wasm-unsafe-eval: the geometry engine (booleans, offsets) is WebAssembly; it allows no eval.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src * data: blob:",
  "font-src * data:",
  "media-src * data: blob:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

export function serveEditor(app: Express) {
  app.use("/_editor", express.static(join(editorDist, "_editor"), { immutable: true, maxAge: "1y", index: false }));
  app.use(express.static(editorDist, { index: false }));
  app.get("/{*path}", (_req, res) => {
    const index = join(editorDist, "index.html");
    if (!existsSync(index)) return void res.status(500).type("text/plain").send("Editor not built. Run `npm run build` first.");
    res.set({ "cache-control": "no-cache", "content-security-policy": EDITOR_CSP }).sendFile(index);
  });
}
