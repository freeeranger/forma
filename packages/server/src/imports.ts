/**
 * Bringing outside designs in: capture a live web page into editable layers,
 * or import a Figma file (pages, frames, components) through Figma's API.
 * Available as tools (capture_url, import_figma) and editor routes.
 */
import express, { type Request, type RequestHandler, type Router } from "express";
import { randomBytes } from "node:crypto";
import { createFrame, hasPage, insertFigmaImport } from "@design/core";
import { AgentOrigin } from "./agent";
import { captureUrl } from "./capture";
import { fetchFigmaImport } from "./figma";
import type { Role } from "./sync";
import type { ToolContext } from "./tools";
import type { Workspace } from "./workspace";

export type CaptureOptions = { width?: number; page?: string; name?: string; allowPrivate: boolean };

/** Font files already copied into each design, by source URL, so capturing the same site again doesn't refetch them. */
const copiedFonts = new WeakMap<Workspace, Map<string, string>>();

/** Capture a URL as a new frame. Returns the frame id and any warnings. */
export async function captureToFrame(ws: Workspace, url: string, opts: CaptureOptions, origin: unknown) {
  let fontCache = copiedFonts.get(ws);
  if (!fontCache) {
    fontCache = new Map();
    copiedFonts.set(ws, fontCache);
  }
  // Forget copies deleted from assets/fonts/ since.
  for (const [src, saved] of fontCache) if (!ws.assetPath(saved.replace(/^\.\.\/assets\//, ""))) fontCache.delete(src);
  const cap = await captureUrl(url, {
    width: opts.width,
    allowPrivate: opts.allowPrivate,
    saveFont: (data, ext) => ws.saveFont(data, ext),
    fontCache,
  });
  const name = opts.name?.trim() || cap.title.trim().slice(0, 60) || new URL(cap.url).hostname;
  const r = createFrame(
    ws.doc,
    {
      name,
      html: cap.html,
      width: cap.width,
      background: cap.background || "#ffffff",
      page: opts.page && hasPage(ws.doc, opts.page) ? opts.page : undefined,
    },
    origin,
  );
  return { id: r.ids[0], warnings: [...cap.warnings, ...r.warnings] };
}

/** Import a Figma file: each Figma page becomes a page here (named "<page> (Figma)" when the name is taken). */
export async function importFigma(ws: Workspace, url: string, token: string, origin: unknown) {
  if (!token) throw new Error("A Figma personal access token is needed (Figma → Settings → Security → Personal access tokens).");
  // A fresh id prefix per import, so importing the same file twice keeps component links apart.
  const idPrefix = `fg${randomBytes(3).toString("hex")}`;
  const imported = await fetchFigmaImport(url, token, { saveAsset: (data, type) => ws.saveAsset(data, type), idPrefix });
  const r = insertFigmaImport(ws.doc, imported, origin);
  return { pages: r.pages, frames: r.ids, warnings: [...new Set([...imported.warnings, ...r.warnings])] };
}

export type ImportMount = {
  ws: Workspace;
  context: (req: Request) => ToolContext;
  figmaToken: (req: Request) => string | undefined;
};

export function mountImports(router: Router, need: (role: Role) => RequestHandler, opts: ImportMount) {
  router.post("/api/capture", need("edit"), express.json(), async (req, res) => {
    try {
      // Imports go on the agent undo stack, so the editor's "Undo" for imports works the same way.
      const url = String(req.body?.url ?? "");
      const origin = new AgentOrigin("Import", `capture ${url.replace(/^https?:\/\//, "").slice(0, 40)}`);
      const out = await opts.ws.agents.step(() =>
        captureToFrame(
          opts.ws,
          url,
          {
            width: Number(req.body?.width) || undefined,
            page: typeof req.body?.page === "string" ? req.body.page : undefined,
            allowPrivate: opts.context(req).allowPrivateUrls,
          },
          origin,
        ),
      );
      res.json(out);
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  router.post("/api/figma", need("edit"), express.json(), async (req, res) => {
    try {
      const token = typeof req.body?.token === "string" && req.body.token.trim() ? req.body.token.trim() : (opts.figmaToken(req) ?? "");
      const origin = new AgentOrigin("Import", "Figma file");
      res.json(await opts.ws.agents.step(() => importFigma(opts.ws, String(req.body?.url ?? ""), token, origin)));
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
}
