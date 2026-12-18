/**
 * What the app remembers between launches, in state.json in its data folder: recent and pinned designs, the
 * designs that were open when it quit (opened again next time), the last window size, which updates you
 * want and which one it already told you about. Written a moment after a change, and right away when the app quits.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isDesignFolder } from "@freeeranger/forma/src/format";
import { basename, dirname } from "node:path";
import type { Prefs } from "./updates";

export type Recent = { dir: string; name: string; openedAt: number };
export type Pinned = { dir: string; name: string };
export type Bounds = { x: number; y: number; width: number; height: number; maximized?: boolean };
type Data = {
  recent: Recent[];
  pinned: Pinned[];
  session: string[];
  bounds?: Bounds;
  notifiedVersion?: string;
  /** Which updates, and how they install (updates.ts). */
  updates?: Partial<Prefs>;
  /** The editor's theme in use was dark (for the window's own colors before a page says so). */
  dark?: boolean;
  /** The interface scale (1 = 100%). */
  scale?: number;
};

const MAX_RECENT = 12;

/** A design's name from its folder: "Landing page.forma" → "Landing page". */
export const designName = (dir: string) => basename(dir).replace(/\.(forma|design)$/i, "") || basename(dir);

export class State {
  private data: Data = { recent: [], pinned: [], session: [] };
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Data>;
      this.data = {
        recent: Array.isArray(raw.recent) ? raw.recent.filter((r) => typeof r?.dir === "string") : [],
        pinned: Array.isArray(raw.pinned) ? raw.pinned.filter((r) => typeof r?.dir === "string") : [],
        session: Array.isArray(raw.session) ? raw.session.filter((d) => typeof d === "string") : [],
        bounds: raw.bounds,
        notifiedVersion: raw.notifiedVersion,
        updates: raw.updates && typeof raw.updates === "object" ? raw.updates : undefined,
        dark: typeof raw.dark === "boolean" ? raw.dark : undefined,
        scale: typeof raw.scale === "number" && raw.scale >= 0.5 && raw.scale <= 2 ? raw.scale : undefined,
      };
    } catch {
      // first launch, or unreadable: start fresh
    }
  }

  get recent(): readonly Recent[] {
    return this.data.recent;
  }

  /** A design was opened: first in the recent list. */
  opened(dir: string) {
    const rest = this.data.recent.filter((r) => r.dir !== dir);
    this.data.recent = [{ dir, name: designName(dir), openedAt: Date.now() }, ...rest].slice(0, MAX_RECENT);
    this.save();
  }

  forget(dir: string) {
    this.data.recent = this.data.recent.filter((r) => r.dir !== dir);
    this.save();
  }

  clearRecent() {
    this.data.recent = [];
    this.save();
  }

  isRecent(dir: string): boolean {
    return this.data.recent.some((r) => r.dir === dir);
  }

  /** A design's folder was renamed: it keeps its place in every list. */
  moved(from: string, to: string) {
    const name = designName(to);
    this.data.recent = this.data.recent.map((r) => (r.dir === from ? { ...r, dir: to, name } : r));
    this.data.pinned = this.data.pinned.map((p) => (p.dir === from ? { dir: to, name } : p));
    this.data.session = this.data.session.map((d) => (d === from ? to : d));
    this.save();
  }

  /** A design is gone (moved to the trash): off every list. */
  removed(dir: string) {
    this.data.recent = this.data.recent.filter((r) => r.dir !== dir);
    this.data.pinned = this.data.pinned.filter((p) => p.dir !== dir);
    this.data.session = this.data.session.filter((d) => d !== dir);
    this.save();
  }

  /** Pinned designs stay on the start page however long ago they were opened. */
  get pinned(): readonly Pinned[] {
    return this.data.pinned;
  }

  isPinned(dir: string): boolean {
    return this.data.pinned.some((p) => p.dir === dir);
  }

  pin(dir: string, on: boolean) {
    const rest = this.data.pinned.filter((p) => p.dir !== dir);
    this.data.pinned = on ? [...rest, { dir, name: designName(dir) }] : rest;
    this.save();
  }

  /** The designs open now (opened again at the next launch). */
  get session(): readonly string[] {
    return this.data.session;
  }

  set session(dirs: readonly string[]) {
    this.data.session = [...dirs];
    this.save();
  }

  get bounds(): Bounds | undefined {
    return this.data.bounds;
  }

  set bounds(b: Bounds) {
    this.data.bounds = b;
    this.save();
  }

  get dark(): boolean | undefined {
    return this.data.dark;
  }

  set dark(on: boolean) {
    this.data.dark = on;
    this.save();
  }

  get scale(): number {
    return this.data.scale ?? 1;
  }

  set scale(factor: number) {
    this.data.scale = factor;
    this.save();
  }

  get notifiedVersion(): string | undefined {
    return this.data.notifiedVersion;
  }

  set notifiedVersion(v: string) {
    this.data.notifiedVersion = v;
    this.save();
  }

  get updates(): Partial<Prefs> | undefined {
    return this.data.updates;
  }

  set updates(p: Prefs) {
    this.data.updates = p;
    this.save();
  }

  private save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 300);
  }

  /** Write now (when quitting). */
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
      renameSync(tmp, this.file);
    } catch (e) {
      console.error("[design] couldn't save the app's state:", e);
    }
  }
}

/** Is this folder a design (it has forma.json)? */
export const isDesign = isDesignFolder;
