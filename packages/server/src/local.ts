/**
 * Local mode: `design my-app.design` serves one design on 127.0.0.1 with the
 * editor, live sync, the MCP endpoint and the built-in chat.
 *
 * Only this machine can connect, and requests must come from a local page:
 * the Host header must be localhost (DNS rebinding) and any Origin must be
 * a local one (other websites can't drive the server from your browser).
 */
import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type NextFunction } from "express";
import { chatTurnContext } from "./chat/claudeCode";
import { mountChat } from "./chat/routes";
import { mountImports } from "./imports";
import { agentName } from "./mcp";
import { closeRenderer } from "./render";
import { jsonErrors, workspaceRouter } from "./routes";
import { configDir, SettingsStore, type SettingsPatch } from "./settings";
import { serveEditor } from "./static";
import { colorFor, type User } from "./sync";
import type { ToolContext } from "./tools";
import { Workspace } from "./workspace";

export type LocalOptions = { dir: string; port: number; host?: string; dev?: boolean };

const isLocalOrigin = (origin: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

/** What agents said they needed and couldn't do (report_gap): a log next to the settings. */
function reportGap(line: string) {
  console.log(`[design] agent reported a gap: ${line}`);
  void mkdir(configDir(), { recursive: true })
    .then(() => appendFile(join(configDir(), "agent-gaps.log"), `${line.replace(/\n/g, " ")}\n`))
    .catch(() => {});
}

export async function startLocal(opts: LocalOptions) {
  const port = opts.port;
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (opts.dev) allowedHosts.push("127.0.0.1:5173", "localhost:5173");
  const mcpUrl = `http://localhost:${port}/mcp`;
  const settings = new SettingsStore(join(configDir(), "settings.json"));

  const ws = new Workspace(opts.dir, { mcpUrl, features: { chat: true, hosted: false, figma: true } });
  await ws.open();

  const localUser = (): User => {
    const name = settings.get().name ?? "You";
    return { id: "local", name, color: colorFor(name) };
  };
  const toolContext = (req: Request, agent?: string): ToolContext => ({
    ws,
    agent: agent ?? agentName(req.headers["user-agent"]),
    allowPrivateUrls: true,
    figmaToken: () => settings.get().figmaToken,
    reportGap: (line) => reportGap(line),
  });

  const app = express();
  app.disable("x-powered-by");
  app.use((req: Request, res: Response, next: NextFunction) => {
    const host = req.headers.host ?? "";
    const origin = req.headers.origin;
    // Plugin frames are sandboxed (opaque origin) and Firefox sends `Origin: null` when they load
    // their own scripts; those are static files, so reads there are fine.
    const pluginRead = origin === "null" && req.method === "GET" && req.path.startsWith("/plugins/");
    if (!allowedHosts.includes(host) || (origin && !pluginRead && !isLocalOrigin(origin))) {
      return void res.status(403).json({ error: "Only local pages can use this server." });
    }
    next();
  });

  app.get("/api/info", (_req, res) => {
    res.json({ mode: "local", name: ws.name, mcpUrl, user: localUser(), features: ws.opts.features });
  });
  app.get("/api/settings", (_req, res) => res.json(settings.view()));
  app.put("/api/settings", express.json(), async (req, res) => {
    try {
      res.json(await settings.update(req.body as SettingsPatch));
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });

  app.use(
    workspaceRouter(ws, {
      access: () => ({ user: localUser(), role: "edit" }),
      // Requests from a Claude Code chat turn act as that turn (one undo step, chat highlights).
      mcpContext: (req) => chatTurnContext(req) ?? toolContext(req),
      allowedHosts,
      extend: (router, need) => {
        mountChat(router, need, { ws, settings: () => settings, context: (req) => toolContext(req, "Chat") });
        mountImports(router, need, { ws, context: (req) => toolContext(req, "Import"), figmaToken: () => settings.get().figmaToken });
      },
    }),
  );

  if (opts.dev) {
    app.get("/", (_req, res) => void res.type("text/plain").send("Dev mode: open the Vite URL (http://localhost:5173)."));
  } else serveEditor(app);

  app.use(jsonErrors);
  const server = createServer(app);
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const origin = req.headers.origin ?? "";
      if (url.pathname !== "/ws" || !allowedHosts.includes(req.headers.host ?? "") || (origin && !isLocalOrigin(origin))) {
        socket.destroy();
        return;
      }
      ws.sync.handleUpgrade(req, socket, head, localUser(), "edit");
    } catch {
      socket.destroy();
    }
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "EADDRINUSE") reject(new Error(`Port ${port} is already in use (another design server?). Try --port ${port + 1}.`));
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
    claude mcp add --transport http design ${mcpUrl}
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
