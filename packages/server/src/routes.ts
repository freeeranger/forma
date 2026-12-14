/**
 * HTTP routes for one design, mounted at "/" in local mode and at
 * "/d/<file id>" in hosted mode. Who may do what is decided by `access`.
 */
import { extname } from "node:path";
import { getNode } from "@design/core";
import { fontFilesFor } from "./textoutline";
import express, { type Request, type Response, type NextFunction, type Router } from "express";
import { exportHandler } from "./export";
import { serveMcp } from "./mcp";
import { ICON_SETS, iconSvg, searchIcons } from "./icons";
import { listPlugins, pluginFile } from "./plugins";
import type { Role, User } from "./sync";
import type { ToolContext } from "./tools";
import { IMAGE_EXT, MAX_UPLOAD, MAX_VIDEO_UPLOAD, VIDEO_EXT, type Workspace } from "./workspace";

export type Access = { user: User; role: Role };

export type RouteOptions = {
  /** Who is asking, or null to refuse (the router answers 401). */
  access: (req: Request) => Access | null;
  /** Tool context for an MCP request, or null after answering it (e.g. 401 with OAuth metadata). */
  mcpContext: (req: Request, res: Response) => ToolContext | null;
  allowedHosts?: string[];
  /** Extra routes (chat, capture, Figma) added by the caller. */
  extend?: (router: Router, need: (role: Role) => express.RequestHandler) => void;
};

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ogv": "video/ogg",
};

/** Wrap an async handler so errors become JSON 400s instead of crashes. */
export const handle = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (!res.headersSent) res.status(400).json({ error: (e as Error).message });
  }
};

/** Last handler: errors become a JSON 500 (logged), never a stack trace sent to the client. */
export function jsonErrors(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  console.error("[design] request failed:", err);
  if (!res.headersSent) res.status(500).json({ error: "Something went wrong on the server." });
}

export function workspaceRouter(ws: Workspace, opts: RouteOptions): Router {
  const router = express.Router();
  const need = (role: Role) => (req: Request, res: Response, next: NextFunction) => {
    const a = opts.access(req);
    if (!a) return void res.status(401).json({ error: "Sign in to open this file." });
    if (role === "edit" && a.role !== "edit") return void res.status(403).json({ error: "You can only view this file." });
    res.locals.access = a;
    next();
  };

  router.all("/mcp", (req, res) => {
    const ctx = opts.mcpContext(req, res);
    if (ctx) void serveMcp(ctx, req, res, opts.allowedHosts);
  });

  // Images live in <design>/assets/ and frames reference them as ../assets/<file>.
  router.post(
    "/assets",
    need("edit"),
    handle(async (req, res) => {
      const type = (req.headers["content-type"] ?? "").split(";")[0];
      const video = !!VIDEO_EXT[type];
      if (!IMAGE_EXT[type] && !video) return res.status(415).json({ error: "Only images and videos (MP4, WebM, MOV) can be uploaded." });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > (video ? MAX_VIDEO_UPLOAD : MAX_UPLOAD))
          return res.status(413).json({ error: video ? "Video is larger than 200 MB." : "Image is larger than 25 MB." });
        chunks.push(chunk);
      }
      res.json({ src: await ws.saveAsset(Buffer.concat(chunks), type) });
    }),
  );
  router.get(
    "/assets",
    need("view"),
    handle(async (_req, res) => res.json({ assets: await ws.listAssets() })),
  );
  // Fonts copied from captured pages live in assets/fonts/.
  router.get(
    ["/assets/:name", "/assets/fonts/:font"],
    need("view"),
    handle(async (req, res) => {
      const name = req.params.font ? `fonts/${req.params.font}` : String(req.params.name);
      // Videos stream with range requests (seeking, and Safari won't play them otherwise).
      if (/\.(mp4|webm|mov|ogv)$/i.test(name)) {
        const file = ws.assetPath(name);
        if (!file) return res.status(404).end();
        res.set({ "cache-control": "private, max-age=31536000, immutable" });
        return res.type(MIME[extname(name).toLowerCase()]).sendFile(file);
      }
      const data = await ws.readAsset(name);
      if (!data) return res.status(404).end();
      res
        .set({
          "content-type": MIME[extname(name).toLowerCase()] ?? "application/octet-stream",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", // SVGs can't run scripts
          "cache-control": "private, max-age=31536000, immutable", // names are content hashes
        })
        .send(data);
    }),
  );

  router.get(
    "/api/icons/search",
    need("view"),
    handle(async (req, res) => {
      const prefix = typeof req.query.prefix === "string" && req.query.prefix ? [req.query.prefix] : ICON_SETS;
      res.json(await searchIcons(String(req.query.q ?? ""), { limit: 96, prefixes: prefix }));
    }),
  );
  router.get(
    "/api/icons/svg",
    need("view"),
    handle(async (req, res) => {
      res.type("text/plain").send(await iconSvg(String(req.query.name ?? ""), Number(req.query.size) || 24));
    }),
  );

  // Export layers as PNG / JPG / PDF, rendered like agents' pictures. Viewers can export what they can see.
  router.get(
    "/api/export",
    need("view"),
    handle(
      exportHandler(() => ({
        doc: ws.doc,
        assets: (name) => ws.readAsset(name),
        allowPrivate: !ws.opts.features.hosted,
      })),
    ),
  );

  // Font files for outlining text in the editor (its page may only fetch from this server).
  router.get(
    "/api/text-fonts",
    need("view"),
    handle(async (req, res) => {
      const q = (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : "");
      const frame = q("frame") && getNode(ws.doc, q("frame")) ? q("frame") : undefined;
      const faces = await fontFilesFor(
        ws.doc,
        frame,
        q("family").slice(0, 400),
        Number(q("weight")) || 400,
        q("style") === "italic" ? "italic" : "normal",
        (name) => ws.readAsset(name),
      );
      res.set("cache-control", "private, max-age=3600").json({ faces });
    }),
  );

  router.get(
    "/api/versions",
    need("view"),
    handle(async (_req, res) => res.json({ versions: await ws.versions.list() })),
  );
  router.post(
    "/api/versions",
    need("edit"),
    express.json(),
    handle(async (req, res) => {
      const a = res.locals.access as Access;
      res.json({ version: await ws.versions.create({ name: String(req.body?.name ?? ""), author: a.user.name }) });
    }),
  );
  router.patch(
    "/api/versions/:id",
    need("edit"),
    express.json(),
    handle(async (req, res) => {
      await ws.versions.rename(String(req.params.id), String(req.body?.name ?? ""));
      res.json({ ok: true });
    }),
  );
  router.delete(
    "/api/versions/:id",
    need("edit"),
    handle(async (req, res) => {
      await ws.versions.remove(String(req.params.id));
      res.json({ ok: true });
    }),
  );
  router.post(
    "/api/versions/:id/restore",
    need("edit"),
    handle(async (req, res) => {
      const a = res.locals.access as Access;
      await ws.versions.restore(String(req.params.id), a.user.name);
      res.json({ ok: true });
    }),
  );

  router.get(
    "/api/plugins",
    need("view"),
    handle(async (_req, res) => res.json({ plugins: await listPlugins(ws.dir) })),
  );
  router.get(
    "/plugins/:name/{*path}",
    need("view"),
    handle(async (req, res) => {
      const rel = ([] as string[]).concat((req.params as Record<string, string | string[]>).path ?? []).join("/");
      const file = await pluginFile(ws.dir, String(req.params.name), rel);
      if (!file) return res.status(404).end();
      // Plugin UIs run in a sandboxed iframe (no same-origin); this keeps them off the network too.
      res
        .set({
          "content-type": file.type,
          // sandbox: even opened directly (not in the editor's iframe), a plugin page gets an opaque origin.
          "content-security-policy":
            "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'",
        })
        .send(file.data);
    }),
  );

  opts.extend?.(router, need);
  return router;
}
