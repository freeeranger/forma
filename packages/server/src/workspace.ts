/**
 * Everything that belongs to one open design: the files on disk and their
 * live doc, component syncing, the agent history, version history and the
 * editors connected to it. Local mode has one; hosted mode opens one per
 * file on demand.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isInside } from "./paths";
import { ComponentSync, changedLayers, regenerateAll, watchGenerated } from "@forma/core";
import { loadGeometry } from "@forma/core/node";
import { AgentHistory, AgentTasks } from "./agent";
import { acquireLock } from "./lock";
import { DesignStore } from "./store";
import { SyncHub, type Features } from "./sync";
import { watchTextOutlines } from "./textoutline";
import { VersionStore } from "./versions";

export const COMPONENTS = "components";
export const GENERATED = "generated";
const AUTOSAVE_EVERY = 10 * 60 * 1000;

export type WorkspaceOptions = {
  /** Public URL of this design's MCP endpoint (shown to people connecting agents). */
  mcpUrl: string;
  features: Features;
  /** Display name override (hosted files have names that aren't folder names). */
  name?: () => string;
};

export class Workspace {
  private releaseLock: () => void = () => {};
  readonly store: DesignStore;
  readonly sync: SyncHub;
  readonly agents: AgentHistory;
  readonly tasks: AgentTasks;
  readonly versions: VersionStore;
  /** Goes up with every change to the design (caches of rendered layout key on it). */
  version = 0;
  /** Work under way that keeps the design open with nobody looking at it (chat replies). */
  readonly holds = new Set<unknown>();
  /** Run (and waited for) before the design closes. */
  readonly beforeClose: (() => Promise<void>)[] = [];
  private stopComponents: () => void = () => {};
  private stopGenerated: () => void = () => {};
  private stopOutlines: () => void = () => {};
  private autosave: NodeJS.Timeout | null = null;
  private changedSinceVersion = false;

  constructor(
    readonly dir: string,
    readonly opts: WorkspaceOptions,
  ) {
    this.store = new DesignStore(dir);
    this.agents = new AgentHistory(this.store.doc);
    this.tasks = new AgentTasks(this.agents);
    this.versions = new VersionStore(dir, this.store.doc);
    this.sync = new SyncHub(this.store.doc, {
      name: () => this.name,
      mcpUrl: opts.mcpUrl,
      features: opts.features,
      history: () => this.agents.state,
      statuses: () => this.tasks.statuses,
      onAgentUndo: () => this.agents.undo(),
      onAgentRedo: () => this.agents.redo(),
    });
    // Save failures are logged by the store and retried on the next change; they must never throw.
    this.store.on("error", () => {});
    // Say so when a file edited outside the app changed the design, so nobody is surprised by it.
    this.store.on("reloaded", (rel) =>
      this.sync.broadcast({ type: "notice", text: `${rel.replace(/^frames\//, "")} was changed outside the editor and reloaded.` }),
    );
    this.agents.on("activity", (activity) => this.sync.broadcast({ type: "agent-activity", activity }));
    this.agents.on("change", (history) => this.sync.broadcast({ type: "agent-history", history }));
    this.tasks.on("status", (statuses) => this.sync.broadcast({ type: "agent-status", statuses }));
    this.store.doc.on("update", () => this.version++);
  }

  get doc() {
    return this.store.doc;
  }

  get name() {
    return this.opts.name?.() ?? this.store.name;
  }

  async open() {
    // Before reading anything: a second server on the same folder would fight this one over every save.
    this.releaseLock = await acquireLock(this.dir, this.opts.mcpUrl.replace(/\/mcp$/, ""));
    try {
      await this.store.open();
    } catch (e) {
      this.releaseLock();
      throw e;
    }
    // Boolean groups, vector modifiers and masks follow every change made here (agents, files
    // edited on disk, component syncing); editors do the same for theirs. Designs saved by
    // something else are brought up to date once.
    await loadGeometry();
    this.stopGenerated = watchGenerated(this.store.doc);
    regenerateAll(this.store.doc, GENERATED);
    // Text that booleans and masks use is measured again when it changes (needs the renderer).
    this.stopOutlines = watchTextOutlines(
      { doc: this.store.doc, assets: (name) => this.readAsset(name), allowPrivate: false },
      GENERATED,
      (tr) => changedLayers(this.store.doc, tr),
    );
    // Created after loading, so component snapshots start from the design as saved.
    this.stopComponents = new ComponentSync(this.store.doc, COMPONENTS).track();
    this.store.doc.on("update", () => {
      this.changedSinceVersion = true;
    });
    this.autosave = setInterval(() => void this.autoVersion(), AUTOSAVE_EVERY);
    this.autosave.unref();
  }

  private async autoVersion() {
    if (!this.changedSinceVersion) return;
    this.changedSinceVersion = false;
    await this.versions.create({ author: "Autosave", auto: true }).catch((e: Error) => {
      console.warn(`[design] autosave version failed: ${e.message}`);
    });
  }

  /** Images in assets/, newest first. */
  async listAssets(): Promise<{ name: string; src: string; size: number; at: number }[]> {
    const dir = join(this.dir, "assets");
    if (!existsSync(dir)) return [];
    const out = [];
    for (const name of await readdir(dir)) {
      if (!/\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mov|ogv)$/i.test(name)) continue;
      const s = await stat(join(dir, name));
      out.push({ name, src: `../assets/${name}`, size: s.size, at: s.mtimeMs });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  /** Save image or video bytes into assets/ (named by content hash) and return the src frames use. */
  async saveAsset(data: Buffer, contentType: string): Promise<string> {
    const type = contentType.split(";")[0].trim().toLowerCase();
    const ext = IMAGE_EXT[type] ?? VIDEO_EXT[type];
    if (!ext) throw new Error(`Unsupported file type "${contentType}".`);
    const name = createHash("sha1").update(data).digest("hex").slice(0, 12) + ext;
    await mkdir(join(this.dir, "assets"), { recursive: true });
    const file = join(this.dir, "assets", name);
    if (!existsSync(file)) await writeFile(file, data);
    return `../assets/${name}`;
  }

  /** Save a font file into assets/fonts/ (named by content hash) and return the src CSS uses. */
  async saveFont(data: Buffer, ext: string): Promise<string> {
    const name = createHash("sha1").update(data).digest("hex").slice(0, 12) + ext;
    await mkdir(join(this.dir, "assets", "fonts"), { recursive: true });
    const file = join(this.dir, "assets", "fonts", name);
    if (!existsSync(file)) await writeFile(file, data);
    return `../assets/fonts/${name}`;
  }

  /** Absolute path of an asset, or null if it isn't one. */
  assetPath(name: string): string | null {
    const assets = resolve(this.dir, "assets");
    const file = resolve(assets, name);
    return isInside(assets, file) && existsSync(file) ? file : null;
  }

  async readAsset(name: string) {
    const file = this.assetPath(name);
    return file ? readFile(file) : null;
  }

  async close() {
    if (this.autosave) clearInterval(this.autosave);
    for (const fn of this.beforeClose) await fn();
    await this.autoVersion();
    this.stopComponents();
    this.stopGenerated();
    this.stopOutlines();
    this.sync.closeAll();
    this.tasks.destroy();
    this.agents.destroy();
    await this.store.close();
    this.releaseLock();
  }
}

export const IMAGE_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
};
export const VIDEO_EXT: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/ogg": ".ogv",
};
export const MAX_UPLOAD = 25 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD = 200 * 1024 * 1024;
