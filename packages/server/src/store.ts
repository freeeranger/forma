/**
 * A design on disk: a folder of plain HTML/CSS files, git-friendly.
 *
 *   my-app.design/
 *     design.json      pages, frame order and canvas positions
 *     tokens.css       design tokens (CSS variables), shared by all frames
 *     comments.json    canvas comments (only once there are any)
 *     frames/*.html    one file per frame
 *     assets/          images
 *
 * The folder is loaded into a Yjs doc. Edits from any source save back
 * (debounced). Files changed outside the app (git pull, a text editor, a
 * coding agent) are reloaded into the doc.
 */
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { watch, type FSWatcher } from "chokidar";
import * as Y from "yjs";
import {
  commentsOf, commentsToJSON, DEFAULT_TOKENS, deleteNodes, ensurePage, frameInfo, framesOf, getNode, listPages,
  loadComments, loadFrame, pageOf, safeCssText, pagesOf, reader, serialize, setTokensCss, tokensCss, updateFrame,
  type Comment, type PageInfo,
} from "@design/core";

export const DISK = "disk";

type FrameEntry = { id: string; file: string; x: number; y: number; page?: string };
type DesignJson = { version: 2; pages: PageInfo[]; frames: FrameEntry[] };

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "frame";

export class DesignStore extends EventEmitter<{ saved: []; error: [Error] }> {
  readonly doc = new Y.Doc();
  private fileFor = new Map<string, string>(); // frame id → relative path
  private lastWritten = new Map<string, string>(); // relative path → content
  private saveTimer: NodeJS.Timeout | null = null;
  private saving: Promise<void> | null = null;
  private watcher: FSWatcher | null = null;

  constructor(readonly dir: string) {
    super();
  }

  get name() {
    return basename(this.dir).replace(/\.design$/, "");
  }

  async open(opts: { watch?: boolean } = {}) {
    await mkdir(join(this.dir, "frames"), { recursive: true });
    if (!existsSync(join(this.dir, "tokens.css"))) await this.write("tokens.css", DEFAULT_TOKENS);
    if (!existsSync(join(this.dir, "design.json"))) await this.write("design.json", designJson({ version: 2, pages: [], frames: [] }));

    const tokens = await readFile(join(this.dir, "tokens.css"), "utf8");
    this.lastWritten.set("tokens.css", tokens);
    setTokensCss(this.doc, tokens, DISK);

    const meta = await this.readDesignJson();
    this.applyPages(meta.pages);
    for (const entry of meta.frames) await this.loadFrameFile(entry);
    ensurePage(this.doc, DISK);
    await this.loadCommentsFile();

    this.doc.on("update", (_u, origin) => {
      if (origin !== DISK) this.scheduleSave();
    });
    if (opts.watch !== false) this.watch();
  }

  private async readDesignJson(): Promise<DesignJson> {
    const raw = await readFile(join(this.dir, "design.json"), "utf8");
    this.lastWritten.set("design.json", raw);
    const json = JSON.parse(raw) as Partial<DesignJson> & { version?: number };
    return {
      version: 2,
      pages: Array.isArray(json.pages) ? json.pages.filter((p) => p && typeof p.id === "string") : [],
      frames: Array.isArray(json.frames) ? json.frames : [],
    };
  }

  /** Make the doc's page list match design.json (ids and names, in order). */
  private applyPages(pages: PageInfo[]) {
    if (!pages.length) return;
    const current = listPages(this.doc);
    if (JSON.stringify(current) === JSON.stringify(pages.map(({ id, name }) => ({ id, name: name ?? "Page" })))) return;
    this.doc.transact(() => {
      const list = pagesOf(this.doc);
      list.delete(0, list.length);
      list.push(pages.map((p) => {
        const m = new Y.Map<string>();
        m.set("id", p.id);
        m.set("name", p.name ?? "Page");
        return m;
      }));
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
      const { ids: [id] } = loadFrame(this.doc, html, { x: entry.x, y: entry.y }, DISK, index, entry.page);
      this.fileFor.set(id, entry.file);
    } catch (e) {
      console.warn(`[design] could not load ${entry.file}: ${(e as Error).message}`);
    }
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

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), 250);
  }

  frameFileHTML(id: string): string {
    const { css } = frameInfo(this.doc, id);
    const body = serialize(reader(this.doc), id);
    return (css ? `<style>\n${safeCssText(css)}\n</style>\n` : "") + body + "\n";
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
      await this.write(file, this.frameFileHTML(id));
    }
    for (const [id, file] of [...this.fileFor]) {
      if (frames.includes(id)) continue;
      this.fileFor.delete(id);
      this.lastWritten.delete(file);
      await unlink(join(this.dir, file)).catch(() => {});
    }
    await this.write("design.json", designJson({ version: 2, pages: listPages(this.doc), frames: entries }));
    await this.write("tokens.css", tokensCss(this.doc));
    if (commentsOf(this.doc).size || this.lastWritten.has("comments.json")) {
      await this.write("comments.json", JSON.stringify({ comments: commentsToJSON(this.doc) }, null, 2) + "\n");
    }
    this.emit("saved");
  }

  /** Write a file atomically (temp file + rename), so a crash never leaves half a frame. */
  private async write(rel: string, content: string) {
    const previous = this.lastWritten.get(rel);
    if (previous === content) return;
    this.lastWritten.set(rel, content); // before writing, so the watcher ignores our own change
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

  private async onExternalChange(rel: string) {
    const path = join(this.dir, rel);
    const content = existsSync(path) ? await readFile(path, "utf8") : null;
    if (content !== null && this.lastWritten.get(rel) === content) return; // our own write
    try {
      if (rel === "tokens.css" && content !== null) {
        this.lastWritten.set(rel, content);
        setTokensCss(this.doc, content, DISK);
      } else if (rel === "comments.json" && content !== null) {
        await this.loadCommentsFile();
      } else if (rel === "design.json" && content !== null) {
        await this.reconcileDesignJson();
      } else if (rel.startsWith("frames/") && rel.endsWith(".html")) {
        const id = [...this.fileFor].find(([, f]) => f === rel)?.[0];
        if (!id) return; // not referenced by design.json (yet)
        if (content === null) {
          deleteNodes(this.doc, [id], DISK);
          this.fileFor.delete(id);
          return;
        }
        const { x, y } = frameInfo(this.doc, id);
        const page = pageOf(this.doc, id);
        const index = framesOf(this.doc).toArray().indexOf(id);
        this.fileFor.delete(id);
        await this.loadFrameFile({ id, file: rel, x, y, page }, index);
        console.log(`[design] reloaded ${rel} (changed on disk)`);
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
    const gone = framesOf(this.doc).toArray().filter((id) => !listed.has(id));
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

const designJson = (d: DesignJson) => JSON.stringify(d, null, 2) + "\n";
