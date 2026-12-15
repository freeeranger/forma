/**
 * The desktop app's server: one local server, on one port, for every design the app has open. Each
 * design lives under /d/<id>/ (the editor already knows that layout from hosted mode), with the same
 * routes and the same local-only rules as `design <folder>` (local.ts).
 *
 * One origin for all of them on purpose: the editor's own preferences (panels, export settings) are
 * per origin, and a design's chat history is per path. A design's id comes from its folder, so its
 * page and its MCP URL stay the same from one launch to the next while the port does.
 *
 * The app's start window is the editor's start page at /start, with thumbnails of the designs it
 * lists from /start/<key>/thumbnail (only folders the app hands over in `thumbnailDir`).
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import express, { type Router } from "express";
import { closeRenderer } from "./render";
import { jsonErrors } from "./routes";
import { EMPTY_THUMBNAIL, firstFrame, readFirstFrame, THUMBNAIL_CSP, thumbnailPage } from "./thumbnail";
import {
  LOCAL_FEATURES,
  localDesignRouter,
  localGuard,
  localHosts,
  localSettings,
  localUpgradeAllowed,
  localUser,
  settingsRouter,
} from "./local";
import { serveEditor } from "./static";
import { Workspace } from "./workspace";

export type OpenDesign = {
  id: string;
  /** The design's folder (absolute). */
  dir: string;
  name: string;
  /** The editor for this design. */
  url: string;
  mcpUrl: string;
};

type Entry = { info: Omit<OpenDesign, "name">; ws: Workspace; router: Router };

export type HostOptions = {
  /** Ports to try in order (the first free one is used; none free: any port). */
  ports?: number[];
  host?: string;
};

/** The folder's id: the same every time it's opened from the same place, before it exists and after. */
export function designId(dir: string): string {
  return createHash("sha256")
    .update(realPath(resolve(dir)))
    .digest("hex")
    .slice(0, 12);
}

/** The path through any symlinks; for a folder not made yet, through its nearest existing parent's. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

export class DesignHost {
  private readonly open = new Map<string, Entry>();
  /** Designs being opened (a second open of the same folder waits for the first). */
  private readonly opening = new Map<string, Promise<OpenDesign>>();
  /** Designs being closed (opening one again waits until its folder is free). */
  private readonly closing = new Map<string, Promise<void>>();
  private readonly settings = localSettings();
  private hosts: string[] = [];
  /** The folder of a design the start page shows, by its key (the app's recent, pinned and example designs). */
  thumbnailDir: (key: string) => string | undefined = () => undefined;

  private constructor(
    private readonly server: Server,
    readonly port: number,
  ) {
    this.hosts = localHosts(port);
  }

  /** The address designs are served from, e.g. http://localhost:7777. */
  get origin(): string {
    return `http://localhost:${this.port}`;
  }

  static async start(opts: HostOptions = {}): Promise<DesignHost> {
    const app = express();
    app.disable("x-powered-by");
    const server = createServer(app);
    const port = await listen(server, opts.ports ?? [7777], opts.host ?? "127.0.0.1");
    const host = new DesignHost(server, port);
    host.mount(app);
    return host;
  }

  private mount(app: express.Express) {
    app.use(localGuard(() => this.hosts));
    // The editor asks this before it knows which design it is; the design itself comes over its socket.
    app.get("/api/info", (_req, res) => {
      res.json({ mode: "local", name: "", mcpUrl: "", user: localUser(this.settings), features: LOCAL_FEATURES });
    });
    // The editor's settings (the chat's model and keys, the Figma token) are global, asked for at the root.
    app.use(settingsRouter(this.settings));
    this.mountThumbnails(app);
    app.use("/d/:id", (req, res, next) => {
      const entry = this.open.get(String(req.params.id));
      if (!entry) return void res.status(404).type("text/plain").send("This design isn't open.");
      entry.router(req, res, next);
    });
    serveEditor(app);
    app.use(jsonErrors);

    this.server.on("upgrade", (req, socket, head) => {
      try {
        const m = /^\/d\/([\w-]+)\/ws$/.exec(new URL(req.url ?? "/", "http://localhost").pathname);
        const entry = m ? this.open.get(m[1]) : undefined;
        if (!entry || !localUpgradeAllowed(req, this.hosts)) {
          socket.destroy();
          return;
        }
        entry.ws.sync.handleUpgrade(req, socket, head, localUser(this.settings), "edit");
      } catch {
        socket.destroy();
      }
    });
  }

  /** Thumbnails for the start page: open designs from their live doc, the others read from disk (thumbnail.ts). */
  private mountThumbnails(app: express.Express) {
    const size = (v: unknown, fallback: number) => Math.min(1600, Math.max(40, Math.round(Number(v)) || fallback));
    app.get("/start/:key/thumbnail", async (req, res, next) => {
      const key = String(req.params.key);
      const dir = this.thumbnailDir(key);
      if (!dir) return void res.status(404).type("text/plain").send("No such design.");
      const width = size(req.query.w, 280);
      const height = size(req.query.h, Math.round(width * 0.75));
      try {
        const open = this.open.get(designId(dir))?.ws.doc;
        const found = open ? { doc: open, frameId: firstFrame(open) } : await readFirstFrame(dir);
        res.set({ "content-security-policy": THUMBNAIL_CSP, "cache-control": "no-cache" }).type("html");
        if (!found?.frameId) return void res.send(EMPTY_THUMBNAIL);
        // More canvas around the frame than the hosted dashboard's cards: these sit on their own.
        const inset = Math.round(Math.min(width, height) * 0.12);
        res.send(thumbnailPage(found.doc, found.frameId, { width, height, inset, base: `/start/${key}/frames/` }));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return void res.status(404).type("text/plain").send("No such design.");
        next(e);
      }
    });
    // A design's images (frames reference them as ../assets/<file>).
    app.get("/start/:key/assets/:name", (req, res) => {
      const dir = this.thumbnailDir(String(req.params.key));
      if (!dir) return void res.status(404).end();
      res.sendFile(String(req.params.name), { root: join(dir, "assets"), dotfiles: "deny", maxAge: 0 }, (e) => {
        if (e && !res.headersSent) res.status(404).end();
      });
    });
  }

  /** Open a design folder (creating it if it doesn't exist); opening one that's open returns it. */
  async openDesign(dir: string): Promise<OpenDesign> {
    const id = designId(dir);
    const open = this.open.get(id);
    if (open) return this.describe(open);
    const pending = this.opening.get(id);
    if (pending) return pending;
    const opening = (this.closing.get(id) ?? Promise.resolve())
      .then(() => this.start(id, resolve(dir)))
      .finally(() => this.opening.delete(id));
    this.opening.set(id, opening);
    return opening;
  }

  private async start(id: string, dir: string): Promise<OpenDesign> {
    const url = `${this.origin}/d/${id}/`;
    const mcpUrl = `${this.origin}/d/${id}/mcp`;
    const ws = new Workspace(dir, { mcpUrl, features: LOCAL_FEATURES });
    await ws.open();
    const entry: Entry = { info: { id, dir, url, mcpUrl }, ws, router: localDesignRouter(ws, this.settings, () => this.hosts) };
    this.open.set(id, entry);
    return this.describe(entry);
  }

  private describe(e: Entry): OpenDesign {
    return { ...e.info, name: e.ws.name };
  }

  /** The open design with this id, if any. */
  get(id: string): OpenDesign | undefined {
    const e = this.open.get(id);
    return e && this.describe(e);
  }

  list(): OpenDesign[] {
    return [...this.open.values()].map((e) => this.describe(e));
  }

  /** Close a design: its editors disconnect, pending writes finish, its folder is unlocked. */
  async closeDesign(id: string): Promise<void> {
    const e = this.open.get(id);
    if (!e) return this.closing.get(id);
    this.open.delete(id);
    const closing = e.ws.close().finally(() => this.closing.delete(id));
    this.closing.set(id, closing);
    await closing;
  }

  /** Close every design and stop serving. */
  async stop(): Promise<void> {
    await Promise.allSettled([...this.open.keys()].map((id) => this.closeDesign(id)));
    await new Promise<void>((done) => {
      this.server.close(() => done());
      this.server.closeAllConnections();
    });
    await closeRenderer();
  }
}

/** Listen on the first free port of `ports`, else on any free port; resolves to the port. */
async function listen(server: Server, ports: number[], host: string): Promise<number> {
  for (const port of [...ports, 0]) {
    const ok = await new Promise<boolean>((done, fail) => {
      const onError = (e: NodeJS.ErrnoException) => {
        server.off("listening", onListening);
        if (e.code === "EADDRINUSE" || e.code === "EACCES") done(false);
        else fail(e);
      };
      const onListening = () => {
        server.off("error", onError);
        done(true);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    });
    if (ok) {
      const address = server.address();
      if (address && typeof address === "object") return address.port;
    }
  }
  throw new Error("No port to listen on.");
}
