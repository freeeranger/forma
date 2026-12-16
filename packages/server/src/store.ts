/**
 * A design on disk: a folder of plain HTML/CSS files, git-friendly.
 *
 *   my-app.forma/
 *     forma.json      pages, frame order and canvas positions
 *     tokens.css       design tokens (CSS variables), shared by all frames
 *     comments.json    canvas comments (only once there are any)
 *     frames/*.html    one file per frame
 *     assets/          images (fonts/: web fonts copied from captured pages)
 *
 * The folder is loaded into a Yjs doc. Edits from any source save back
 * (debounced). Files changed outside the app (git pull, a text editor, a
 * coding agent) are reloaded into the doc.
 */
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { upgradeManifest } from "./format";
import { basename, dirname, join, relative } from "node:path";
import { watch, type FSWatcher } from "chokidar";
import * as Y from "yjs";
import {
  commentsOf,
  commentsToJSON,
  DEFAULT_TOKENS,
  deleteNodes,
  ensurePage,
  frameInfo,
  frameOf,
  framesOf,
  getNode,
  listPages,
  nodesOf,
  loadComments,
  loadFrame,
  reloadFrame,
  briefText,
  setBrief,
  pageOf,
  safeCssText,
  pagesOf,
  pageEntry,
  reader,
  serialize,
  setTokensCss,
  tokensCss,
  updateFrame,
  type Comment,
  type PageInfo,
} from "@forma/core";

export const DISK = "disk";

type FrameEntry = { id: string; file: string; x: number; y: number; page?: string };
type DesignJson = { version: 2; pages: PageInfo[]; frames: FrameEntry[] };

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "frame";

export class DesignStore extends EventEmitter<{ saved: []; error: [Error]; reloaded: [string] }> {
  readonly doc = new Y.Doc();
  private fileFor = new Map<string, string>(); // frame id → relative path
  private lastWritten = new Map<string, string>(); // relative path → content
  /**
   * Recent contents we wrote, per file. The watcher reports a write ~150ms+ later; by then a newer
   * save may have replaced lastWritten, and our own older write must still not count as an outside edit.
   */
  private recentWrites = new Map<string, string[]>();
  /**
   * Frames changed since the last save (null: all of them, as on the first save). Only these are
   * serialized and checked against the disk: a big design has hundreds of frames, and a save runs
   * after every burst of edits.
   */
  private dirty: Set<string> | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private saving: Promise<void> | null = null;
  private watcher: FSWatcher | null = null;

  constructor(readonly dir: string) {
    super();
  }

  get name() {
    return basename(this.dir).replace(/\.forma$/, "");
  }

  async open(opts: { watch?: boolean } = {}) {
    await mkdir(join(this.dir, "frames"), { recursive: true });
    upgradeManifest(this.dir);
    if (!existsSync(join(this.dir, "tokens.css"))) await this.write("tokens.css", DEFAULT_TOKENS);
    if (!existsSync(join(this.dir, "forma.json"))) await this.write("forma.json", formaJson({ version: 2, pages: [], frames: [] }));

    const tokens = await readFile(join(this.dir, "tokens.css"), "utf8");
    this.lastWritten.set("tokens.css", tokens);
    setTokensCss(this.doc, tokens, DISK);

    const meta = await this.readDesignJson();
    this.applyPages(meta.pages);
    for (const entry of meta.frames) await this.loadFrameFile(entry);
    ensurePage(this.doc, DISK);
    await this.loadCommentsFile();
    await this.loadBrief();

    this.doc.on("afterTransaction", (tr) => this.noteChanges(tr));
    this.doc.on("update", (_u, origin) => {
      if (origin !== DISK) this.scheduleSave();
    });
    if (opts.watch !== false) this.watch();
  }

  private async readDesignJson(): Promise<DesignJson> {
    const raw = await readFile(join(this.dir, "forma.json"), "utf8");
    this.lastWritten.set("forma.json", raw);
    const json = JSON.parse(raw) as Partial<DesignJson> & { version?: number };
    return {
      version: 2,
      pages: Array.isArray(json.pages) ? json.pages.filter((p) => p && typeof p.id === "string") : [],
      frames: Array.isArray(json.frames) ? json.frames : [],
    };
  }

  /** Make the doc's page list match forma.json (ids and names, in order). */
  private applyPages(pages: PageInfo[]) {
    if (!pages.length) return;
    const current = listPages(this.doc);
    // Compared as the doc lists them (guides only when there are some).
    const wanted = pages.map((p) => {
      const m = pageEntry(p);
      const guides = m.get("guides");
      return { id: p.id, name: p.name ?? "Page", ...(guides ? { guides: JSON.parse(guides) } : {}) };
    });
    if (JSON.stringify(current) === JSON.stringify(wanted)) return;
    this.doc.transact(() => {
      const list = pagesOf(this.doc);
      list.delete(0, list.length);
      list.push(pages.map(pageEntry));
    }, DISK);
  }

  private async loadFrameFile(entry: FrameEntry, index?: number) {
    const path = join(this.dir, entry.file);
    if (!existsSync(path)) {
      console.warn(`[design] missing frame file ${entry.file}, skipping`);
      return;
    }
    const html = await readFile(path, "utf8");
    this.lastWritten.set(entry.file, html);
    try {
      const {
        ids: [id],
      } = loadFrame(this.doc, html, { x: entry.x, y: entry.y }, DISK, index, entry.page);
      this.fileFor.set(id, entry.file);
    } catch (e) {
      console.warn(`[design] could not load ${entry.file}: ${(e as Error).message}`);
    }
  }

  /** design.md: the brief people and agents read first (optional). */
  private async loadBrief() {
    const path = join(this.dir, "design.md");
    if (!existsSync(path)) return;
    const text = await readFile(path, "utf8");
    this.lastWritten.set("design.md", text);
    setBrief(this.doc, text, DISK);
  }

  private async loadCommentsFile() {
    const path = join(this.dir, "comments.json");
    if (!existsSync(path)) return;
    const raw = await readFile(path, "utf8");
    this.lastWritten.set("comments.json", raw);
    try {
      const data = JSON.parse(raw) as { comments?: Comment[] };
      loadComments(this.doc, Array.isArray(data.comments) ? data.comments : [], DISK);
    } catch (e) {
      console.warn(`[design] could not read comments.json: ${(e as Error).message}`);
    }
  }

  /** Note which frames a transaction touched (any origin: a reloaded frame is saved in its normal form, as before). */
  private noteChanges(tr: Y.Transaction) {
    if (!this.dirty) return;
    const nodes: unknown = nodesOf(this.doc);
    for (const [type, keys] of tr.changed) {
      if (type === nodes) {
        // Added or removed layers: removed ones are covered by their parent's children change.
        for (const k of keys) if (k) this.noteFrameOf(k);
        continue;
      }
      // Walk up from a nested attrs/style/children type to the layer that owns it.
      let t: { parent: unknown } | null = type;
      while (t && t.parent !== nodes) t = t.parent as { parent: unknown } | null;
      if (t) this.noteFrameOf(String((t as unknown as Y.Map<unknown>).get("id")));
    }
  }

  private noteFrameOf(id: string) {
    const frame = frameOf(this.doc, id);
    if (frame) this.dirty?.add(frame);
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), 250);
  }

  frameFileHTML(id: string): string {
    const { css } = frameInfo(this.doc, id);
    const body = serialize(reader(this.doc), id);
    return `${(css ? `<style>\n${safeCssText(css)}\n</style>\n` : "") + body}\n`;
  }

  /** Write everything that changed. Saves never overlap. */
  async save(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    while (this.saving) await this.saving;
    this.saving = this.writeAll().catch((e: Error) => {
      console.error(`[design] save failed: ${e.message}`);
      this.emit("error", e);
    });
    try {
      await this.saving;
    } finally {
      this.saving = null;
    }
  }

  private async writeAll() {
    const frames = framesOf(this.doc).toArray();
    const entries: FrameEntry[] = [];
    const usedFiles = new Set(this.fileFor.values());
    const dirty = this.dirty;
    this.dirty = new Set();
    try {
      await this.writeFrames(frames, entries, usedFiles, dirty);
    } catch (e) {
      // Not all written: try these again next time.
      if (dirty) for (const id of dirty) this.dirty?.add(id);
      else this.dirty = null;
      throw e;
    }
    for (const [id, file] of [...this.fileFor]) {
      if (frames.includes(id)) continue;
      this.fileFor.delete(id);
      this.lastWritten.delete(file);
      await unlink(join(this.dir, file)).catch(() => {});
    }
    await this.write("forma.json", formaJson({ version: 2, pages: listPages(this.doc), frames: entries }));
    await this.write("tokens.css", tokensCss(this.doc));
    if (briefText(this.doc) || this.lastWritten.has("design.md")) await this.write("design.md", briefText(this.doc));
    if (commentsOf(this.doc).size || this.lastWritten.has("comments.json")) {
      await this.write("comments.json", `${JSON.stringify({ comments: commentsToJSON(this.doc) }, null, 2)}\n`);
    }
    this.emit("saved");
  }

  /** Write each changed frame's file (and new frames' files); list every frame for forma.json. */
  private async writeFrames(frames: string[], entries: FrameEntry[], usedFiles: Set<string>, dirty: Set<string> | null) {
    for (const id of frames) {
      if (!getNode(this.doc, id)) continue;
      let file = this.fileFor.get(id);
      if (!file) {
        const base = `frames/${slug(frameInfo(this.doc, id).name)}`;
        file = `${base}.html`;
        for (let i = 2; usedFiles.has(file) || existsSync(join(this.dir, file)); i++) file = `${base}-${i}.html`;
        usedFiles.add(file);
        this.fileFor.set(id, file);
      }
      const { x, y } = frameInfo(this.doc, id);
      entries.push({ id, file, x, y, page: pageOf(this.doc, id) });
      // Unchanged since it was last written (or loaded): nothing to write, and no outside edit to protect.
      if (dirty && !dirty.has(id) && this.lastWritten.has(file)) continue;
      // Edited on disk since our last write, and the watcher hasn't caught up: merge that first, or this save erases it.
      await this.absorbOutsideEdit(id, file);
      await this.write(file, this.frameFileHTML(id));
    }
  }

  /** Write a file atomically (temp file + rename), so a crash never leaves half a frame. */
  private async write(rel: string, content: string) {
    const previous = this.lastWritten.get(rel);
    if (previous === content) return;
    this.lastWritten.set(rel, content); // before writing, so the watcher ignores our own change
    const recent = this.recentWrites.get(rel) ?? [];
    recent.push(content);
    this.recentWrites.set(rel, recent.slice(-8));
    const target = join(this.dir, rel);
    const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.tmp`); // dotfiles are ignored by the watcher
    try {
      await writeFile(tmp, content);
      await rename(tmp, target);
    } catch (e) {
      // Not written: forget it, so the next save tries again.
      if (previous === undefined) this.lastWritten.delete(rel);
      else this.lastWritten.set(rel, previous);
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }

  private watch() {
    this.watcher = watch(this.dir, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
      ignored: (p: string) => /(^|[/\\])\.|node_modules|(^|[/\\])assets([/\\]|$)/.test(relative(this.dir, p)),
    });
    const onChange = (abs: string) => void this.onExternalChange(relative(this.dir, abs).split("\\").join("/"));
    this.watcher.on("add", onChange).on("change", onChange).on("unlink", onChange);
  }

  /**
   * The file now holds content we didn't write (merged in): our earlier writes can no longer be
   * the watcher catching up (the file has held other content since), so they stop counting as
   * ours. Otherwise putting a file back to an earlier saved version (git checkout) would be ignored.
   */
  private tookOutside(rel: string, content: string) {
    this.lastWritten.set(rel, content);
    this.recentWrites.delete(rel);
  }

  /** Has this file changed on disk in a way we didn't write? Then return what's there. */
  private async outsideContent(rel: string): Promise<string | null> {
    const written = this.lastWritten.get(rel);
    if (written === undefined) return null;
    const content = await readFile(join(this.dir, rel), "utf8").catch(() => null);
    if (content === null || content === written || this.recentWrites.get(rel)?.includes(content)) return null;
    return content;
  }

  private async absorbOutsideEdit(id: string, rel: string) {
    const content = await this.outsideContent(rel);
    if (content === null) return;
    const base = this.lastWritten.get(rel);
    this.tookOutside(rel, content);
    if (reloadFrame(this.doc, id, content, DISK, base)?.changes) {
      console.log(`[design] merged ${rel} (changed on disk)`);
      this.emit("reloaded", rel);
    }
  }

  private async onExternalChange(rel: string) {
    const path = join(this.dir, rel);
    const content = existsSync(path) ? await readFile(path, "utf8") : null;
    if (content !== null && (this.lastWritten.get(rel) === content || this.recentWrites.get(rel)?.includes(content))) return; // our own write
    try {
      if (rel === "tokens.css" && content !== null) {
        this.tookOutside(rel, content);
        setTokensCss(this.doc, content, DISK);
      } else if (rel === "comments.json" && content !== null) {
        await this.loadCommentsFile();
      } else if (rel === "design.md" && content !== null) {
        this.tookOutside(rel, content);
        setBrief(this.doc, content, DISK);
      } else if (rel === "forma.json" && content !== null) {
        await this.reconcileDesignJson();
      } else if (rel.startsWith("frames/") && rel.endsWith(".html")) {
        const id = [...this.fileFor].find(([, f]) => f === rel)?.[0];
        if (!id) return; // not referenced by forma.json (yet)
        if (content === null) {
          deleteNodes(this.doc, [id], DISK);
          this.fileFor.delete(id);
          return;
        }
        // Merge only what changed on disk since our last write, so edits made meanwhile survive.
        const base = this.lastWritten.get(rel);
        this.tookOutside(rel, content);
        const r = reloadFrame(this.doc, id, content, DISK, base);
        if (r) {
          if (!r.changes) return;
        } else {
          const { x, y } = frameInfo(this.doc, id);
          const page = pageOf(this.doc, id);
          const index = framesOf(this.doc).toArray().indexOf(id);
          this.fileFor.delete(id);
          await this.loadFrameFile({ id, file: rel, x, y, page }, index);
        }
        console.log(`[design] reloaded ${rel} (changed on disk)`);
        this.emit("reloaded", rel);
      }
    } catch (e) {
      console.warn(`[design] could not apply change to ${rel}: ${(e as Error).message}`);
    }
  }

  private async reconcileDesignJson() {
    const meta = await this.readDesignJson();
    this.applyPages(meta.pages);
    const listed = new Set<string>();
    for (const entry of meta.frames) {
      listed.add(entry.id);
      const n = getNode(this.doc, entry.id);
      if (n) {
        updateFrame(this.doc, entry.id, { x: entry.x, y: entry.y }, DISK);
        if (entry.page && n.get("page") !== entry.page) this.doc.transact(() => n.set("page", entry.page), DISK);
      } else {
        await this.loadFrameFile(entry);
      }
    }
    const gone = framesOf(this.doc)
      .toArray()
      .filter((id) => !listed.has(id));
    if (gone.length) deleteNodes(this.doc, gone, DISK);
    for (const id of gone) this.fileFor.delete(id);
    ensurePage(this.doc, DISK);
  }

  async close() {
    if (this.saveTimer || this.saving) await this.save();
    await this.watcher?.close();
    this.watcher = null;
  }
}

const formaJson = (d: DesignJson) => `${JSON.stringify(d, null, 2)}\n`;
