/**
 * Hosted mode: `forma serve --data <dir>` runs a multi-user server.
 *
 * - Accounts (email + password) and sign-in sessions (HttpOnly cookies).
 * - Files with an owner, members (edit/view) and share links. View links
 *   work without an account; edit links add the signed-in person as a member.
 * - Live collaboration: every file is a Workspace; editors see each other's
 *   cursors, selections and pages.
 * - Remote MCP with OAuth 2.1: /mcp works on the person's active file
 *   (list_files / open_file switch it); /d/<id>/mcp is pinned to one file.
 *   claude.ai and ChatGPT connect to either URL as a custom connector.
 *
 * Run it behind HTTPS and set --public-url; cookies are Secure then.
 *
 * Personal (`--personal`): the same server for one person and their devices. There are no accounts:
 * devices connect with a code (pairing.ts), and the chat can use the Claude Code on this machine, like
 * local mode. View links still work for others; nobody else can sign in, edit or use the chat.
 */
import { createServer, type IncomingMessage } from "node:http";
import { appendFile, rm } from "node:fs/promises";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { renderSVG, renderUnicodeCompact } from "uqr";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { chatTurnContext, claudeCodeStatus } from "../chat/claudeCode";
import { mountAi } from "../chat/aiRoutes";
import { mountChat } from "../chat/routes";
import { acquireLock } from "../lock";
import { mountImports } from "../imports";
import { agentName, serveMcp } from "../mcp";
import { closeRenderer } from "../render";
import { jsonErrors, workspaceRouter, type Access } from "../routes";
import { localSettings } from "../local";
import { envOf, SettingsStore, type SettingsPatch } from "../settings";
import { serveEditor } from "../static";
import { colorFor, guestUser, type User } from "../sync";
import type { FileAccess, ToolContext } from "../tools";
import { Workspace } from "../workspace";
import { HostedDb, newToken, verifyPassword, type FileRecord, type Role, type UserRecord } from "./db";
import { DesignOAuth, SCOPE } from "./oauth";
import { authRouter } from "./oauthRouter";
import { consentPage, joinPage, loginPage, messagePage, pairPage, safeNext, signupPage } from "./pages";
import { CODE_MINUTES, deviceName, osUserName, PairingCodes, pairUrl, showCode } from "./pairing";
import type { Tailnet } from "./tailscale";
import { EMPTY_THUMBNAIL, firstFrames, fitOf, readFirstFrames, THUMBNAIL_CSP, thumbnailPage } from "../thumbnail";

export type HostedOptions = {
  dataDir: string;
  port: number;
  host: string;
  publicUrl: string;
  dev?: boolean;
  allowSignup?: boolean;
  /** For one person and their devices (see the top of this file). */
  personal?: boolean;
  /** Personal: let the chat's Claude Code be given full access (files, commands) in Settings. */
  fullAccess?: boolean;
  /** Its place on the owner's Tailscale network (--tailscale). */
  tailnet?: Tailnet;
};

const SESSION = "design_session";
const shareCookie = (fileId: string) => `design_share_${fileId}`;
const IDLE_CLOSE = 15 * 60 * 1000;
/** How long a personal server's device stays connected. */
const DEVICE_DAYS = 365;

function cookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // a malformed cookie is ignored, not fatal
    }
  }
  return out;
}

const toUser = (u: UserRecord): User => ({ id: u.id, name: u.name, color: colorFor(u.id) });

/** Open designs, loaded on demand and closed when idle. */
class WorkspacePool {
  private open = new Map<string, { ws: Promise<Workspace>; router?: Router; used: number }>();
  private sweeper: NodeJS.Timeout;

  constructor(
    private db: HostedDb,
    private publicUrl: string,
    private routerFor: (ws: Workspace, file: FileRecord) => Router,
  ) {
    this.sweeper = setInterval(() => void this.sweep(), 60_000);
    this.sweeper.unref();
  }

  get(id: string): Promise<Workspace> {
    if (!this.db.file(id)) return Promise.reject(new Error("No such file."));
    const entry = this.open.get(id);
    if (entry) {
      entry.used = Date.now();
      return entry.ws;
    }
    const ws = new Workspace(this.db.fileDir(id), {
      mcpUrl: `${this.publicUrl}/d/${id}/mcp`,
      features: { chat: true, hosted: true, figma: true },
      name: () => this.db.file(id)?.name ?? "Untitled",
    });
    const opened = ws.open().then(() => {
      ws.store.on("saved", () => {
        const f = this.db.file(id);
        if (f) {
          f.updatedAt = Date.now();
          this.db.files.save().catch((e: Error) => console.error(`[design] couldn't save files.json: ${e.message}`));
        }
      });
      return ws;
    });
    this.open.set(id, { ws: opened, used: Date.now() });
    opened.catch(() => this.open.delete(id));
    return opened;
  }

  /** Already-open workspaces (for finding where a person is active). */
  async loaded(): Promise<[string, Workspace][]> {
    return Promise.all([...this.open].map(async ([id, e]) => [id, await e.ws] as [string, Workspace]));
  }

  /** The workspace if it's already open; doesn't open it or keep it open longer. */
  peek(id: string): Promise<Workspace> | undefined {
    return this.open.get(id)?.ws;
  }

  async router(file: FileRecord): Promise<Router> {
    const ws = await this.get(file.id);
    const entry = this.open.get(file.id)!;
    entry.router ??= this.routerFor(ws, file);
    return entry.router;
  }

  async close(id: string) {
    const entry = this.open.get(id);
    this.open.delete(id);
    if (entry) await (await entry.ws).close();
  }

  private async sweep() {
    for (const [id, e] of this.open) {
      const ws = await e.ws.catch(() => null);
      if (ws && ws.sync.editorCount === 0 && !ws.holds.size && Date.now() - e.used > IDLE_CLOSE) await this.close(id);
    }
  }

  async closeAll() {
    clearInterval(this.sweeper);
    for (const id of [...this.open.keys()]) await this.close(id);
  }
}

export async function startHosted(opts: HostedOptions) {
  const publicUrl = opts.publicUrl.replace(/\/+$/, "");
  const base = new URL(publicUrl);
  const secure = base.protocol === "https:";
  const { tailnet } = opts;
  /** Where our own pages can be: on a tailnet without HTTPS, at any of the machine's names. */
  const origins = new Set([base.origin, ...(tailnet && !tailnet.https ? tailnet.origins : [])]);
  /** Where someone finds us: at the machine's name, or at its address for a device that can't look names up. */
  const here = (req: Request) =>
    tailnet && !tailnet.https && req.headers.host === `${tailnet.address}:${opts.port}` ? `http://${req.headers.host}` : publicUrl;
  // One server per data folder, for the same reason as one per design (see lock.ts).
  await acquireLock(opts.dataDir, opts.publicUrl);
  const db = await HostedDb.open(opts.dataDir);
  // The two kinds of server don't mix: a team's accounts would all get the owner's Claude Code, or be locked out.
  if (opts.personal && db.personal === false)
    throw new Error(
      `${opts.dataDir} belongs to a server with accounts. Give --personal another --data folder, or start it without --personal.`,
    );
  if (!opts.personal && db.personal) throw new Error(`${opts.dataDir} belongs to a personal server. Start it with --personal.`);
  const owner = opts.personal ? await db.owner(localSettings().get().name ?? osUserName()) : null;
  const pairing = new PairingCodes(opts.dataDir);
  const oauth = new DesignOAuth(opts.dataDir);
  const allowSignup = !owner && opts.allowSignup !== false;
  /** Where programs on this machine reach the server. */
  const loopback = `http://${["0.0.0.0", "::", "localhost"].includes(opts.host) ? "127.0.0.1" : opts.host.includes(":") ? `[${opts.host}]` : opts.host}:${opts.port}`;

  const settingsCache = new Map<string, SettingsStore>();
  const settingsFor = (userId: string) => {
    let s = settingsCache.get(userId);
    if (!s) {
      s = new SettingsStore(db.settingsFile(userId));
      settingsCache.set(userId, s);
    }
    return s;
  };

  const sessionUser = (req: IncomingMessage) => db.sessionUser(cookies(req.headers.cookie)[SESSION]);

  /** What a request may do with a file: membership first, then a share-link cookie. */
  const accessTo = (req: IncomingMessage, file: FileRecord): Access | null => {
    const user = sessionUser(req);
    const role = db.roleOf(file, user?.id);
    if (user && role) return { user: toUser(user), role };
    // A share-link cookie only ever grants viewing: edit links make you a member instead,
    // so removing a member (or revoking the link) really takes edit access away.
    const token = cookies(req.headers.cookie)[shareCookie(file.id)];
    const share = token ? file.shares.find((s) => s.token === token) : undefined;
    if (!share) return null;
    return { user: user ? toUser(user) : { id: "guest", name: "Guest", color: "#868e96" }, role: "view" };
  };

  // Which file a person's agents work on through /mcp: the one they opened or touched most recently.
  const chosen = new Map<string, { id: string; at: number }>();
  const activeFile = async (userId: string): Promise<string> => {
    let best = chosen.get(userId);
    for (const [id, ws] of await pool.loaded()) {
      const at = ws.sync.lastActivity(userId);
      if (at && (!best || at > best.at) && db.roleOf(db.file(id)!, userId)) best = { id, at };
    }
    if (best && db.file(best.id) && db.roleOf(db.file(best.id)!, userId)) return best.id;
    // No recent activity: the person's own most recent file, before anything shared with them.
    const files = db.filesFor(userId);
    const recent = files.find((f) => f.ownerId === userId) ?? files[0];
    if (recent) return recent.id;
    return (await db.createFile(userId, "Untitled")).id;
  };

  const fileAccess = (user: UserRecord, active: string): FileAccess => ({
    list: () =>
      db.filesFor(user.id).map((f) => ({
        id: f.id,
        name: f.name,
        role: db.roleOf(f, user.id)!,
        active: f.id === active,
        url: `${publicUrl}/d/${f.id}`,
      })),
    open: async (id) => {
      const f = db.file(id);
      if (!f || !db.roleOf(f, user.id)) throw new Error(`No file #${id} (call list_files).`);
      chosen.set(user.id, { id, at: Date.now() });
    },
    create: async (name) => {
      const f = await db.createFile(user.id, name);
      chosen.set(user.id, { id: f.id, at: Date.now() });
      return f.id;
    },
  });

  /** Sharing changed: drop or reconnect editors whose access changed. */
  const revalidate = async (fileId: string) => {
    for (const [id, ws] of await pool.loaded()) if (id === fileId) ws.sync.revalidate();
  };

  const toolContext = (ws: Workspace, user: UserRecord, agent: string, files?: FileAccess): ToolContext => ({
    ws,
    agent,
    user: toUser(user),
    allowPrivateUrls: false,
    files,
    figmaToken: () => settingsFor(user.id).get().figmaToken,
    reportGap: (line) => void appendFile(join(opts.dataDir, "agent-gaps.log"), `${line.replace(/\n/g, " ")}\n`).catch(() => {}),
  });

  const pool = new WorkspacePool(db, publicUrl, (ws, file) =>
    workspaceRouter(ws, {
      access: (req) => {
        const f = db.file(file.id);
        return f ? accessTo(req, f) : null;
      },
      // /d/<id>/mcp is answered before this router (it needs bearer auth, not cookies).
      mcpContext: (_req, res) => {
        res.status(404).end();
        return null;
      },
      extend: (router, need) => {
        const userOf = (req: Request) => {
          const u = sessionUser(req);
          if (!u) throw new Error("Sign in first.");
          return u;
        };
        // On a personal server the person asking owns the machine: its local models and private addresses are theirs.
        const own = { allowPrivateUrls: !!owner };
        mountChat(router, need, {
          ws,
          settings: (req) => settingsFor(userOf(req).id),
          context: (req) => ({ ...toolContext(ws, userOf(req), "Chat"), ...own }),
          owner: (req) => userOf(req).id,
          chatsDir: (userId) => db.chatsDir(userId, file.id),
          claudeCodeUrl: owner ? `${loopback}/d/${file.id}/mcp` : undefined,
          fullAccess: !!opts.fullAccess,
        });
        mountImports(router, need, {
          ws,
          context: (req) => ({ ...toolContext(ws, userOf(req), "Import"), ...own }),
          figmaToken: (req) => settingsFor(userOf(req).id).get().figmaToken,
        });
      },
    }),
  );

  const app = express();
  app.disable("x-powered-by");
  // Listening on the tailnet itself, nothing is in front that could say who's asking.
  app.set("trust proxy", tailnet && !tailnet.https ? false : "loopback");
  app.use((req, res, next) => {
    res.set({ "x-content-type-options": "nosniff", "referrer-policy": "same-origin" });
    // Cookie-authenticated writes must come from our own pages (SameSite=Lax covers most of this; Origin covers the rest).
    const origin = req.headers.origin;
    const bearerOrOAuth = /^\/(mcp|d\/[^/]+\/mcp|token|register|revoke)$/.test(req.path);
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && !origins.has(origin) && !bearerOrOAuth) {
      return void res.status(403).json({ error: "Cross-site request refused." });
    }
    next();
  });

  // OAuth authorization server + metadata for the account-level MCP endpoint.
  app.use(
    (owner || tailnet ? authRouter : mcpAuthRouter)({
      provider: oauth,
      issuerUrl: base,
      resourceServerUrl: new URL("/mcp", base),
      scopesSupported: [SCOPE],
      resourceName: "design",
    }),
  );
  app.get("/.well-known/oauth-protected-resource/d/:id/mcp", (req, res) => {
    res.json({
      resource: `${publicUrl}/d/${req.params.id}/mcp`,
      authorization_servers: [base.href],
      scopes_supported: [SCOPE],
      resource_name: "forma",
    });
  });

  const bearer = (path: string) =>
    requireBearerAuth({ verifier: oauth, resourceMetadataUrl: `${publicUrl}/.well-known/oauth-protected-resource${path}` });
  const mcpUser = (req: Request): UserRecord | null => {
    const userId = req.auth?.extra?.userId;
    const resource = req.auth?.resource;
    if (resource && !resource.href.startsWith(publicUrl)) return null; // token minted for another server
    return typeof userId === "string" ? (db.userById(userId) ?? null) : null;
  };
  app.all("/mcp", bearer("/mcp"), async (req, res) => {
    const user = mcpUser(req);
    if (!user) return void res.status(401).json({ error: "invalid_token" });
    const active = await activeFile(user.id);
    const ws = await pool.get(active);
    const ctx = toolContext(ws, user, agentName(req.headers["user-agent"]), fileAccess(user, active));
    await serveMcp({ ...ctx, readOnly: db.roleOf(db.file(active)!, user.id) === "view" }, req, res);
  });
  app.all(
    "/d/:id/mcp",
    // A chat turn of the owner's Claude Code: its token (one turn, this design only) is its way in.
    async (req, res, next) => {
      const turn = owner ? chatTurnContext(req) : undefined;
      if (!turn || turn.ws !== (await pool.peek(String(req.params.id)))) return next();
      await serveMcp(turn, req, res);
    },
    (req, res, next) => bearer(`/d/${req.params.id}/mcp`)(req, res, next),
    async (req, res) => {
      const user = mcpUser(req);
      const file = db.file(String(req.params.id));
      if (!user || !file || !db.roleOf(file, user.id)) return void res.status(404).json({ error: "No such file." });
      const ws = await pool.get(file.id);
      // A view-only member's agent can read but not edit.
      const ctx = toolContext(ws, user, agentName(req.headers["user-agent"]));
      await serveMcp(db.roleOf(file, user.id) === "view" ? { ...ctx, readOnly: true } : ctx, req, res);
    },
  );

  // ---------- sign in ----------

  const cookieFlags = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  const signIn = async (res: Response, user: UserRecord, next: string) => {
    const token = await db.createSession(user.id);
    res.setHeader("set-cookie", `${SESSION}=${token}; ${cookieFlags}; Max-Age=${30 * 86400}`);
    res.redirect(303, next);
  };
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
  const form = express.urlencoded({ extended: false, limit: "16kb" });

  // Personal: a code instead of an account.
  if (owner) {
    /**
     * The owner's own devices are known from Tailscale and need no code. With full access they do: then a device
     * that gets in can have the whole machine, and other programs on your devices can ask to get in too.
     */
    const known = async (req: Request) => {
      if (!tailnet || opts.fullAccess) return false;
      // Through `tailscale serve`, which says who asks, and no other proxy that may be in front.
      if (tailnet.https && req.headers.host !== base.host) return false;
      return tailnet.mine(req.ip?.replace(/^::ffff:/, ""));
    };
    app.get(["/login", "/signup"], (req, res) => void res.redirect(302, `/pair?next=${encodeURIComponent(safeNext(req.query.next))}`));
    app.post(["/login", "/signup"], (_req, res) => void res.status(404).end());
    app.get("/pair{/:code}", async (req, res) => {
      const next = safeNext(req.query.next);
      if (sessionUser(req)) return void res.redirect(302, next);
      const code = req.params.code ? showCode(req.params.code) : undefined;
      // On an Android phone the link can go to the app instead. (`app=no`: it isn't there, the phone came back.)
      const android = /Android/.test(req.headers["user-agent"] ?? "") && req.query.app !== "no";
      const mine = await known(req);
      const app = android && (code || mine) ? pairUrl(here(req), code ?? "") : undefined;
      res.set("cache-control", "no-store").type("html").send(pairPage({ next, code, app, mine }));
    });
    // A click, not just opening the link: a chat app previewing the link would use the code up.
    app.post("/pair", limiter, form, async (req, res) => {
      const next = safeNext(req.body.next);
      const code = String(req.body.code ?? "").slice(0, 20);
      if (!pairing.redeem(code) && !(await known(req)))
        return void res
          .status(401)
          .type("html")
          .send(
            pairPage({ next, code, error: code ? `That code doesn't work. Codes work once, for ${CODE_MINUTES} minutes.` : undefined }),
          );
      // The Android app says which phone it's on; a browser only what its User-Agent tells.
      const name = String(req.body.device ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      const token = await db.createSession(owner.id, DEVICE_DAYS, name || deviceName(req.headers["user-agent"]));
      res.setHeader("set-cookie", `${SESSION}=${token}; ${cookieFlags}; Max-Age=${DEVICE_DAYS * 86400}`);
      res.redirect(303, next);
    });
  }

  app.get("/login", (req, res) => void res.type("html").send(loginPage({ next: safeNext(req.query.next), allowSignup })));
  app.post("/login", limiter, form, async (req, res) => {
    const next = safeNext(req.body.next);
    const email = String(req.body.email ?? "");
    const user = db.userByEmail(email);
    // Always hash, so response time doesn't reveal whether the account exists.
    const ok = await verifyPassword(String(req.body.password ?? ""), user?.password ?? "scrypt:00:00");
    if (!user || !ok)
      return void res
        .status(401)
        .type("html")
        .send(loginPage({ next, email, allowSignup, error: "Wrong email or password." }));
    await signIn(res, user, next);
  });
  app.get("/signup", (req, res) => {
    if (!allowSignup) return void res.type("html").send(messagePage("Invite only", "Ask an admin of this server for an account."));
    res.type("html").send(signupPage({ next: safeNext(req.query.next) }));
  });
  app.post("/signup", limiter, form, async (req, res) => {
    if (!allowSignup) return void res.status(403).end();
    const next = safeNext(req.body.next);
    try {
      const user = await db.createUser(String(req.body.email ?? ""), String(req.body.name ?? ""), String(req.body.password ?? ""));
      await signIn(res, user, next);
    } catch (e) {
      res
        .status(400)
        .type("html")
        .send(signupPage({ next, email: req.body.email, name: req.body.name, error: (e as Error).message }));
    }
  });
  app.post("/logout", async (req, res) => {
    const token = cookies(req.headers.cookie)[SESSION];
    if (token) await db.endSession(token);
    res.setHeader("set-cookie", `${SESSION}=; ${cookieFlags}; Max-Age=0`);
    res.redirect(303, "/login");
  });

  // ---------- OAuth consent ----------

  app.get("/oauth/consent", (req, res) => {
    const user = sessionUser(req);
    if (!user) return void res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    const p = oauth.pending(String(req.query.request ?? ""));
    if (!p) return void res.status(400).type("html").send(messagePage("Link expired", "Start connecting again from your AI app."));
    res.type("html").send(
      consentPage({
        request: String(req.query.request),
        client: p.client.client_name ?? "An MCP client",
        redirectHost: new URL(p.params.redirectUri).host,
        user: user.email && `${user.name} (${user.email})`,
      }),
    );
  });
  app.post("/oauth/consent", form, async (req, res) => {
    const user = sessionUser(req);
    if (!user) return void res.redirect(303, "/login");
    try {
      res.redirect(303, await oauth.decide(String(req.body.request ?? ""), user.id, req.body.decision === "allow"));
    } catch (e) {
      res
        .status(400)
        .type("html")
        .send(messagePage("Couldn't connect", (e as Error).message));
    }
  });

  // ---------- API ----------

  const api = express.Router();
  api.use(express.json({ limit: "256kb" }));
  const requireUser = (req: Request, res: Response, next: NextFunction) => {
    const user = sessionUser(req);
    if (!user) return void res.status(401).json({ error: "Sign in first." });
    res.locals.user = user;
    next();
  };
  const owned = (req: Request, res: Response): FileRecord | null => {
    const f = db.file(String(req.params.id));
    const user = res.locals.user as UserRecord;
    if (!f || !db.roleOf(f, user.id)) {
      res.status(404).json({ error: "No such file." });
      return null;
    }
    return f;
  };
  const fileView = (f: FileRecord, userId: string) => ({
    id: f.id,
    name: f.name,
    role: db.roleOf(f, userId),
    owner: db.userById(f.ownerId)?.name ?? "?",
    isOwner: f.ownerId === userId,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    url: `/d/${f.id}`,
    mcpUrl: `${publicUrl}/d/${f.id}/mcp`,
  });

  api.get("/info", (req, res) => {
    const user = sessionUser(req);
    if (owner) db.touch(cookies(req.headers.cookie)[SESSION]);
    res.json({
      mode: "hosted",
      // `tailscale`: the machine's name there, and whether the owner's devices connect without a code.
      personal: owner
        ? { fullAccess: !!opts.fullAccess, tailscale: tailnet ? { name: tailnet.name, open: !opts.fullAccess } : null }
        : null,
      publicUrl: here(req),
      mcpUrl: `${publicUrl}/mcp`,
      user: user ? { ...toUser(user), email: user.email, was: user.was } : null,
      allowSignup,
    });
  });
  api.get("/files", requireUser, (_req, res) => {
    const user = res.locals.user as UserRecord;
    res.json({ files: db.filesFor(user.id).map((f) => fileView(f, user.id)) });
  });
  api.post("/files", requireUser, async (req, res) => {
    const user = res.locals.user as UserRecord;
    res.json({ file: fileView(await db.createFile(user.id, String(req.body?.name ?? "Untitled")), user.id) });
  });
  api.patch("/files/:id", requireUser, async (req, res) => {
    const f = owned(req, res);
    if (!f) return;
    if (db.roleOf(f, (res.locals.user as UserRecord).id) !== "edit")
      return void res.status(403).json({ error: "You can only view this file." });
    f.name =
      String(req.body?.name ?? f.name)
        .trim()
        .slice(0, 100) || f.name;
    await db.files.save();
    res.json({ file: fileView(f, (res.locals.user as UserRecord).id) });
  });
  api.delete("/files/:id", requireUser, async (req, res) => {
    const f = owned(req, res);
    if (!f) return;
    const user = res.locals.user as UserRecord;
    if (f.ownerId !== user.id) {
      // Members "delete" by leaving.
      delete f.members[user.id];
      await db.files.save();
      await revalidate(f.id);
    } else {
      // Forget the file first, so nothing can reopen it while it closes.
      db.files.data.files = db.files.data.files.filter((x) => x.id !== f.id);
      await db.files.save();
      await pool.close(f.id);
      await rm(db.fileDir(f.id), { recursive: true, force: true });
      for (const id of [f.ownerId, ...Object.keys(f.members)]) await rm(db.chatsDir(id, f.id), { recursive: true, force: true });
    }
    res.json({ ok: true });
  });

  const ownerOnly = (req: Request, res: Response): FileRecord | null => {
    const f = owned(req, res);
    if (f && f.ownerId !== (res.locals.user as UserRecord).id) {
      res.status(403).json({ error: "Only the owner can change sharing." });
      return null;
    }
    return f;
  };
  // Link tokens are capabilities: only the owner sees them.
  const sharingView = (f: FileRecord, userId: string) => ({
    shares:
      f.ownerId !== userId
        ? []
        : f.shares.map((s) => ({ token: s.token, role: s.role, url: `${publicUrl}/s/${s.token}`, createdAt: s.createdAt })),
    members: Object.entries(f.members).map(([id, role]) => ({
      id,
      role,
      name: db.userById(id)?.name ?? "?",
      email: db.userById(id)?.email ?? "",
    })),
    owner: { id: f.ownerId, name: db.userById(f.ownerId)?.name ?? "?", email: db.userById(f.ownerId)?.email ?? "" },
  });
  api.get("/files/:id/sharing", requireUser, (req, res) => {
    const f = owned(req, res);
    if (f) res.json(sharingView(f, (res.locals.user as UserRecord).id));
  });
  api.post("/files/:id/shares", requireUser, async (req, res) => {
    const f = ownerOnly(req, res);
    if (!f) return;
    const role: Role = req.body?.role === "edit" ? "edit" : "view";
    // Editing needs an account, and a personal server has only its owner.
    if (owner && role === "edit") return void res.status(400).json({ error: "A personal server only has view links." });
    f.shares.push({ token: newToken(18), role, createdAt: Date.now(), createdBy: (res.locals.user as UserRecord).id });
    await db.files.save();
    await revalidate(f.id);
    res.json(sharingView(f, (res.locals.user as UserRecord).id));
  });
  api.delete("/files/:id/shares/:token", requireUser, async (req, res) => {
    const f = ownerOnly(req, res);
    if (!f) return;
    f.shares = f.shares.filter((s) => s.token !== req.params.token);
    await db.files.save();
    await revalidate(f.id);
    res.json(sharingView(f, (res.locals.user as UserRecord).id));
  });
  api.post("/files/:id/members", requireUser, async (req, res) => {
    const f = ownerOnly(req, res);
    if (!f) return;
    const invitee = db.userByEmail(String(req.body?.email ?? ""));
    if (!invitee) return void res.status(404).json({ error: "No account with that email yet. Send them a share link instead." });
    if (invitee.id !== f.ownerId) f.members[invitee.id] = req.body?.role === "view" ? "view" : "edit";
    await db.files.save();
    await revalidate(f.id);
    res.json(sharingView(f, (res.locals.user as UserRecord).id));
  });
  api.delete("/files/:id/members/:userId", requireUser, async (req, res) => {
    const f = ownerOnly(req, res);
    if (!f) return;
    delete f.members[String(req.params.userId)];
    await db.files.save();
    await revalidate(f.id);
    res.json(sharingView(f, (res.locals.user as UserRecord).id));
  });

  api.get("/settings", requireUser, (_req, res) => void res.json(settingsFor((res.locals.user as UserRecord).id).view()));
  api.put("/settings", requireUser, async (req, res) => {
    try {
      const user = res.locals.user as UserRecord;
      const patch = req.body as SettingsPatch;
      // A team's accounts have their name.
      if (!owner) delete patch.name;
      const env = patch.ai?.env;
      // They'd say where this server sends requests, and what it runs.
      if (!owner && env) return void res.status(403).json({ error: "Environment variables aren't available on a shared server." });
      // With the right variable Claude Code runs anything: only removing them needs no more than this.
      const runs = Object.values(env?.["claude-code"] ?? {}).some((value) => value !== null);
      if (owner && !opts.fullAccess && (runs || (patch.ai?.access && patch.ai.access !== "design")))
        return void res.status(403).json({ error: "Start the server with --full-access to allow this." });
      const settings = await settingsFor(user.id).update(patch);
      if (owner && patch.name !== undefined) await db.rename(user, settings.name ?? osUserName());
      res.json(settings);
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  mountAi(api, "", requireUser, { settings: (_req, res) => settingsFor((res.locals.user as UserRecord).id), own: !!owner });
  if (owner) {
    // Settings can be open with no design open (the dashboard).
    api.get("/chat/claude-code", requireUser, async (req, res) => {
      const vars = envOf(settingsFor((res.locals.user as UserRecord).id).get(), "claude-code");
      res.json(await claudeCodeStatus(vars, req.query.fresh === "1"));
    });
    api.get("/devices", requireUser, (req, res) => void res.json({ devices: db.devices(cookies(req.headers.cookie)[SESSION]) }));
    api.post("/devices/code", requireUser, (req, res) => {
      const code = pairing.create();
      const url = pairUrl(here(req), code);
      res.json({ code, url, qr: renderSVG(url, { border: 2 }), minutes: CODE_MINUTES });
    });
    api.delete("/devices/:id", requireUser, async (req, res) => {
      if (!(await db.removeDevice(String(req.params.id)))) return void res.status(404).json({ error: "No such device." });
      // Whatever it has open closes now, not when it reloads.
      for (const [, ws] of await pool.loaded()) ws.sync.revalidate();
      res.json({ ok: true });
    });
  }
  api.get(
    "/connections",
    requireUser,
    (_req, res) => void res.json({ connections: oauth.connections((res.locals.user as UserRecord).id) }),
  );
  api.delete("/connections/:clientId", requireUser, async (req, res) => {
    await oauth.disconnect((res.locals.user as UserRecord).id, String(req.params.clientId));
    res.json({ ok: true });
  });
  app.use("/api", api);

  // ---------- share links ----------

  app.get("/s/:token", async (req, res) => {
    const found = db.shareByToken(String(req.params.token));
    if (!found)
      return void res.status(404).type("html").send(messagePage("Link not found", "This share link was removed or never existed."));
    const { file, share } = found;
    const user = sessionUser(req);
    if (share.role === "edit") {
      // Joining changes your access, so it takes a click (a POST), not just a visit.
      if (!user) return void res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
      if (db.roleOf(file, user.id) === "edit") return void res.redirect(302, `/d/${file.id}`);
      return void res
        .type("html")
        .send(joinPage({ token: share.token, file: file.name, owner: db.userById(file.ownerId)?.name ?? "someone" }));
    }
    res.setHeader(
      "set-cookie",
      `${shareCookie(file.id)}=${share.token}; Path=/d/${file.id}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=${365 * 86400}`,
    );
    res.redirect(302, `/d/${file.id}`);
  });
  app.post("/s/:token", async (req, res) => {
    const found = db.shareByToken(String(req.params.token));
    const user = sessionUser(req);
    if (found?.share.role !== "edit")
      return void res.status(404).type("html").send(messagePage("Link not found", "This share link was removed or never existed."));
    if (!user) return void res.redirect(303, `/login?next=${encodeURIComponent(`/s/${found.share.token}`)}`);
    if (db.roleOf(found.file, user.id) !== "edit" && found.file.ownerId !== user.id) {
      found.file.members[user.id] = "edit";
      await db.files.save();
      await revalidate(found.file.id);
    }
    res.redirect(303, `/d/${found.file.id}`);
  });

  // ---------- files ----------

  // Dashboard thumbnails. Answered here rather than by the file's router so that
  // listing files doesn't open every design (see thumbnail.ts).
  app.get("/d/:id/thumbnail", async (req, res, next) => {
    const file = db.file(String(req.params.id));
    if (!file) return void res.status(404).json({ error: "No such file." });
    if (!accessTo(req, file)) return void res.status(401).json({ error: "Sign in to open this file." });
    const size = (v: unknown, fallback: number) => Math.min(1600, Math.max(40, Math.round(Number(v)) || fallback));
    const width = size(req.query.w, 280);
    const height = size(req.query.h, Math.round(width * 0.625));
    const fit = fitOf(req.query.fit);
    try {
      const ws = await pool.peek(file.id)?.catch(() => null);
      const shown = ws ? firstFrames(ws.doc, fit) : await readFirstFrames(db.fileDir(file.id), fit);
      // Deleted while we were reading it.
      if (!db.file(file.id)) return void res.status(404).json({ error: "No such file." });
      res.set({ "content-security-policy": THUMBNAIL_CSP, "cache-control": "private, max-age=60" }).type("html");
      if (!shown.length) return void res.send(EMPTY_THUMBNAIL);
      res.send(thumbnailPage(shown, { width, height, fit, base: `/d/${file.id}/frames/` }));
    } catch (e) {
      if (!db.file(file.id)) return void res.status(404).json({ error: "No such file." });
      next(e);
    }
  });

  app.use("/d/:id", async (req, res, next) => {
    const file = db.file(String(req.params.id));
    if (req.path === "/") return next(); // the editor page itself is the SPA
    if (!file) return void res.status(404).json({ error: "No such file." });
    try {
      (await pool.router(file))(req, res, next);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  if (opts.dev) app.get("/", (_req, res) => void res.type("text/plain").send("Dev mode: open the Vite URL (http://localhost:5173)."));
  else serveEditor(app);

  app.use(jsonErrors);
  const server = createServer(app);
  server.on("upgrade", async (req, socket, head) => {
    // Nothing a client sends may throw out of here: an unhandled rejection would stop the server.
    try {
      const m = /^\/d\/([\w-]+)\/ws$/.exec(new URL(req.url ?? "/", "http://x").pathname);
      const file = m ? db.file(m[1]) : undefined;
      const origin = req.headers.origin;
      const access = file ? accessTo(req, file) : null;
      if (!file || !access || (origin && !origins.has(origin) && !opts.dev)) return void socket.destroy();
      const ws = await pool.get(file.id);
      const recheck = () => {
        const f = db.file(file.id);
        return (f && accessTo(req, f)?.role) ?? null;
      };
      // Guests on view links get their own name and color.
      ws.sync.handleUpgrade(req, socket, head, access.user.id === "guest" ? guestUser() : access.user, access.role, recheck);
    } catch {
      socket.destroy();
    }
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => resolveListen());
  });
  // With HTTPS on, the machine's plain address still says where to go: it's what you'd type.
  if (tailnet?.https) {
    const plain = createServer((req, res) => {
      if (/^\/api\/info(\?|$)/.test(req.url ?? "")) return void app(req, res);
      res.writeHead(302, { location: `${publicUrl}${req.url ?? "/"}` }).end();
    });
    plain.on("error", (e) => console.error(`[design] ${tailnet.address}:${opts.port} isn't available: ${e.message}`));
    plain.listen(opts.port, tailnet.address);
  }
  if (owner) printPersonal(opts, publicUrl, db.devices(undefined).length ? null : pairing.create());
  else
    console.log(`
  design (hosted)  data: ${opts.dataDir}

  Open     ${publicUrl}
  MCP      ${publicUrl}/mcp   (OAuth: add it as a custom connector in claude.ai or ChatGPT)
`);

  const shutdown = async () => {
    server.close();
    await pool.closeAll();
    await closeRenderer();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  return { server, close: shutdown };
}

/** What `forma serve --personal` says once it's up; with no device connected yet, how to connect the first. */
function printPersonal(opts: HostedOptions, publicUrl: string, code: string | null) {
  const { tailnet } = opts;
  console.log(`
  Forma, just for you
  Open      ${publicUrl}
  Designs   ${join(opts.dataDir, "files")}`);
  if (tailnet?.why) console.log(`\n  Over plain http, which Tailscale encrypts. For https, ${tailnet.why}.`);
  if (code) printPairing(publicUrl, code);
  else if (tailnet) console.log(`\n  Connect another device: open the Forma app there and type ${tailnet.name}, or go to ${publicUrl}\n`);
  else console.log("\n  Connect another device: forma pair\n");
}

/** A code for one new device, with its link as a QR code to scan. */
export function printPairing(publicUrl: string, code: string) {
  const url = pairUrl(publicUrl, code);
  const { hostname } = new URL(publicUrl);
  // "localhost" on a phone is the phone: a QR code would lead nowhere.
  if (["localhost", "127.0.0.1"].includes(hostname))
    return console.log(`
  Open this to connect a browser on this computer. It works once, for ${CODE_MINUTES} minutes.

  Link      ${url}
  Code      ${code}

  Other devices can't reach this address: start with --tailscale, or --public-url and your own proxy.
`);
  const qr = renderUnicodeCompact(url, { border: 2 }).replace(/^/gm, "  ");
  const typed = hostname.endsWith(".ts.net") ? ` and type ${hostname.split(".")[0]}` : "";
  console.log(`
  To connect your phone, open the Forma app there${typed}${typed ? ", or" : " and"} scan this:

${qr}

  Link      ${url}
  Code      ${code}   (works once, for ${CODE_MINUTES} minutes)
`);
}
