/**
 * Local mode: `forma my-app.forma` serves one design on 127.0.0.1 with the
 * editor, live sync, the MCP endpoint and the built-in chat. The desktop app
 * serves several the same way (host.ts), each under /d/<id>.
 *
 * Only this machine can connect, and requests must come from a local page:
 * the Host header must be localhost (DNS rebinding) and any Origin must be
 * a local one (other websites can't drive the server from your browser).
 */
import { createServer, type IncomingMessage } from "node:http";
import { existsSync } from "node:fs";
import { appendFile, mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type NextFunction, type Router } from "express";
import { mountAi } from "./chat/aiRoutes";
import { chatTurnContext } from "./chat/claudeCode";
import { mountChat } from "./chat/routes";
import { mountImports } from "./imports";
import { agentName } from "./mcp";
import { designId } from "./paths";
import { closeRenderer } from "./render";
import { jsonErrors, workspaceRouter } from "./routes";
import { configDir, SettingsStore, type SettingsPatch } from "./settings";
import { serveEditor } from "./static";
import { colorFor, type Features, type User } from "./sync";
import type { ToolContext } from "./tools";
import { Workspace } from "./workspace";

export type LocalOptions = { dir: string; port: number; host?: string; dev?: boolean };

/** What local designs can do (all of it: this is the person's own machine). */
export const LOCAL_FEATURES: Features = { chat: true, hosted: false, figma: true };

const isLocalOrigin = (origin: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

/** The Host header values a server on `port` answers to. */
export const localHosts = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];

/** Settings shared by every local design (the name people see, keys for the chat and Figma). */
export const localSettings = () => new SettingsStore(join(configDir(), "settings.json"));

/** Where the chats on a local design are kept: beside the settings, by the design's folder. */
export const localChatsDir = (dir: string) => join(configDir(), "chats", designId(dir));

/** A design's folder was renamed: its chats move along. */
export async function moveLocalChats(from: string, to: string) {
  const [old, next] = [localChatsDir(from), localChatsDir(to)];
  if (old === next || !existsSync(old)) return;
  await rm(next, { recursive: true, force: true });
  await rename(old, next);
}

/** The one person using a local server. */
export function localUser(settings: SettingsStore): User {
  const name = settings.get().name ?? "You";
  return { id: "local", name, color: colorFor(name) };
}

/** Requests only from this machine's own pages (see the top of this file). */
export function localGuard(allowedHosts: () => string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    // Plugin frames are sandboxed (opaque origin) and Firefox sends `Origin: null` when they load
    // their own scripts; those are static files, so reads there are fine.
    const pluginRead = origin === "null" && req.method === "GET" && /^(\/d\/[\w-]+)?\/plugins\//.test(req.path);
    if (!allowedHosts().includes(req.headers.host ?? "") || (origin && !pluginRead && !isLocalOrigin(origin))) {
      return void res.status(403).json({ error: "Only local pages can use this server." });
    }
    next();
  };
}

/** May this WebSocket upgrade go ahead (a local page, on one of our host names)? */
export function localUpgradeAllowed(req: IncomingMessage, allowedHosts: string[]): boolean {
  const origin = req.headers.origin ?? "";
  return allowedHosts.includes(req.headers.host ?? "") && (!origin || isLocalOrigin(origin));
}

/** What agents said they needed and couldn't do (report_gap): a log next to the settings. */
function reportGap(line: string) {
  console.log(`[design] agent reported a gap: ${line}`);
  void mkdir(configDir(), { recursive: true })
    .then(() => appendFile(join(configDir(), "agent-gaps.log"), `${line.replace(/\n/g, " ")}\n`))
    .catch(() => {});
}

/**
 * One local design's routes (settings, assets, MCP, chat, imports, …), relative to where they're
 * mounted: "/" for the CLI, "/d/<id>" in the desktop app.
 */
/**
 * The AI and import settings: one set for the computer, not per design. The editor asks for them at
 * `/api/settings` on the origin (whichever design it has open), so a host of many designs serves them there too,
 * with what they're about: the providers' models, and updating Claude Code.
 */
export function settingsRouter(settings: SettingsStore): Router {
  const router = express.Router();
  router.get("/api/settings", (_req, res) => res.json(settings.view()));
  router.put("/api/settings", express.json(), async (req, res) => {
    try {
      res.json(await settings.update(req.body as SettingsPatch));
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  mountAi(router, "/api", (_req, _res, next) => next(), { settings: () => settings, own: true });
  return router;
}

export function localDesignRouter(ws: Workspace, settings: SettingsStore, allowedHosts: () => string[]): Router {
  const toolContext = (req: Request, agent?: string): ToolContext => ({
    ws,
    agent: agent ?? agentName(req.headers["user-agent"]),
    allowPrivateUrls: true,
    figmaToken: () => settings.get().figmaToken,
    reportGap: (line) => reportGap(line),
  });

  // Agents that used this design's MCP endpoint since it opened (the built-in chat's turns aside):
  // name → last request. Settings shows them, so you can tell your agent is connected.
  const agents = new Map<string, number>();

  const router = express.Router();
  router.use(settingsRouter(settings));
  router.get("/api/agents", (_req, res) => {
    const list = [...agents].map(([name, lastSeen]) => ({ name, lastSeen })).sort((a, b) => b.lastSeen - a.lastSeen);
    res.json({ agents: list });
  });
  router.use(
    workspaceRouter(ws, {
      access: () => ({ user: localUser(settings), role: "edit" }),
      // Requests from a Claude Code chat turn act as that turn (one undo step, chat highlights).
      mcpContext: (req) => {
        const turn = chatTurnContext(req);
        if (turn) return turn;
        const ctx = toolContext(req);
        agents.set(ctx.agent, Date.now());
        return ctx;
      },
      allowedHosts: allowedHosts(),
      extend: (r, need) => {
        mountChat(r, need, {
          ws,
          settings: () => settings,
          context: (req) => toolContext(req, "Chat"),
          owner: () => "local",
          chatsDir: () => localChatsDir(ws.dir),
          claudeCodeUrl: ws.opts.mcpUrl,
        });
        mountImports(r, need, { ws, context: (req) => toolContext(req, "Import"), figmaToken: () => settings.get().figmaToken });
      },
    }),
  );
  return router;
}

export async function startLocal(opts: LocalOptions) {
  const port = opts.port;
  const allowedHosts = localHosts(port);
  if (opts.dev) allowedHosts.push("127.0.0.1:5173", "localhost:5173");
  const mcpUrl = `http://localhost:${port}/mcp`;
  const settings = localSettings();

  const ws = new Workspace(opts.dir, { mcpUrl, features: LOCAL_FEATURES });
  await ws.open();

  const app = express();
  app.disable("x-powered-by");
  app.use(localGuard(() => allowedHosts));
  app.get("/api/info", (_req, res) => {
    res.json({ mode: "local", name: ws.name, mcpUrl, user: localUser(settings), features: ws.opts.features });
  });
  app.use(localDesignRouter(ws, settings, () => allowedHosts));

  if (opts.dev) {
    app.get("/", (_req, res) => void res.type("text/plain").send("Dev mode: open the Vite URL (http://localhost:5173)."));
  } else serveEditor(app);

  app.use(jsonErrors);
  const server = createServer(app);
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== "/ws" || !localUpgradeAllowed(req, allowedHosts)) {
        socket.destroy();
        return;
      }
      ws.sync.handleUpgrade(req, socket, head, localUser(settings), "edit");
    } catch {
      socket.destroy();
    }
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "EADDRINUSE") reject(new Error(`Port ${port} is already in use (another Forma server?). Try --port ${port + 1}.`));
      else reject(e);
    });
    server.listen(port, opts.host ?? "127.0.0.1", () => resolveListen());
  });

  const editorUrl = opts.dev ? "http://localhost:5173" : `http://localhost:${port}`;
  console.log(`
  design: ${ws.name}  (${opts.dir})

  Editor   ${editorUrl}
  MCP      ${mcpUrl}

  Connect Claude Code:
    claude mcp add --transport http forma ${mcpUrl}
`);

  const shutdown = async () => {
    server.close();
    await ws.close();
    await closeRenderer();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  return { server, ws, close: shutdown };
}
