/**
 * A design on disk: a folder of plain HTML/CSS files, git-friendly.
 *
 *   my-app.design/
 *     design.json      frame order + canvas positions
 *     tokens.css       design tokens (CSS variables), shared by all frames
 *     frames/*.html    one file per frame
 *
 * The folder is loaded into a Yjs doc. Edits from any source save back
 * (debounced). Files changed outside the app (git pull, a text editor, a
 * coding agent) are reloaded into the doc.
 */
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { watch, type FSWatcher } from "chokidar";
import * as Y from "yjs";
import { deleteNodes, frameInfo, framesOf, getNode, loadFrame, reader, serialize, updateFrame } from "@design/core";

export const DISK = "disk";

type DesignJson = { version: 1; frames: { id: string; file: string; x: number; y: number }[] };

const DEFAULT_TOKENS = `/* Design tokens: CSS variables available in every frame. Edit freely. */
:root {
  --color-bg: #ffffff;
  --color-surface: #f8fafc;
  --color-text: #0f172a;
  --color-muted: #64748b;
  --color-border: #e2e8f0;
  --color-primary: #4f46e5;
  --color-on-primary: #ffffff;
  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 20px;
}
`;

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "frame";

export class DesignStore extends EventEmitter<{ tokens: [css: string]; saved: [] }> {
  readonly doc = new Y.Doc();
  tokens = "";
  private fileFor = new Map<string, string>(); // frame id → relative path
  private lastWritten = new Map<string, string>(); // relative path → content
  private saveTimer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;

  constructor(readonly dir: string) {
    super();
  }

  get name() {
    return basename(this.dir).replace(/\.design$/, "");
  }

  async open() {
    await mkdir(join(this.dir, "frames"), { recursive: true });
    if (!existsSync(join(this.dir, "tokens.css"))) await this.write("tokens.css", DEFAULT_TOKENS);
    if (!existsSync(join(this.dir, "design.json"))) await this.write("design.json", this.designJson({ version: 1, frames: [] }));

    this.tokens = await readFile(join(this.dir, "tokens.css"), "utf8");
    this.lastWritten.set("tokens.css", this.tokens);
    const meta = await this.readDesignJson();
    for (const entry of meta.frames) await this.loadFrameFile(entry);

    this.doc.on("update", (_u, origin) => {
      if (origin !== DISK) this.scheduleSave();
    });
    this.watch();
  }

  setTokens(css: string) {
    this.tokens = css;
    this.emit("tokens", css);
    void this.write("tokens.css", css);
  }

  private async readDesignJson(): Promise<DesignJson> {
    const raw = await readFile(join(this.dir, "design.json"), "utf8");
    this.lastWritten.set("design.json", raw);
    const json = JSON.parse(raw) as DesignJson;
    return { version: 1, frames: Array.isArray(json.frames) ? json.frames : [] };
  }

  private async loadFrameFile(entry: DesignJson["frames"][number], index?: number) {
    const path = join(this.dir, entry.file);
    if (!existsSync(path)) {
      console.warn(`[design] missing frame file ${entry.file}, skipping`);
      return;
    }
    const html = await readFile(path, "utf8");
    this.lastWritten.set(entry.file, html);
    try {
      const { ids: [id] } = loadFrame(this.doc, html, { x: entry.x, y: entry.y }, DISK, index);
      this.fileFor.set(id, entry.file);
    } catch (e) {
      console.warn(`[design] could not load ${entry.file}: ${(e as Error).message}`);
    }
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), 250);
  }

  frameFileHTML(id: string): string {
    const { css } = frameInfo(this.doc, id);
    const body = serialize(reader(this.doc), id);
    return (css ? `<style>\n${css}\n</style>\n` : "") + body + "\n";
  }

  async save() {
    this.saveTimer = null;
    const frames = framesOf(this.doc).toArray();
    const entries: DesignJson["frames"] = [];
    const usedFiles = new Set(this.fileFor.values());
    for (const id of frames) {
      let file = this.fileFor.get(id);
      if (!file) {
        const base = `frames/${slug(frameInfo(this.doc, id).name)}`;
        file = `${base}.html`;
        for (let i = 2; usedFiles.has(file) || existsSync(join(this.dir, file)); i++) file = `${base}-${i}.html`;
        usedFiles.add(file);
        this.fileFor.set(id, file);
      }
      const { x, y } = frameInfo(this.doc, id);
      entries.push({ id, file, x, y });
      await this.write(file, this.frameFileHTML(id));
    }
    for (const [id, file] of [...this.fileFor]) {
      if (frames.includes(id)) continue;
      this.fileFor.delete(id);
      this.lastWritten.delete(file);
      await unlink(join(this.dir, file)).catch(() => {});
    }
    await this.write("design.json", this.designJson({ version: 1, frames: entries }));
    this.emit("saved");
  }

  private designJson(d: DesignJson) {
    return JSON.stringify(d, null, 2) + "\n";
  }

  private async write(rel: string, content: string) {
    if (this.lastWritten.get(rel) === content) return;
    this.lastWritten.set(rel, content); // before writing, so the watcher ignores our own change
    await writeFile(join(this.dir, rel), content);
  }

  private watch() {
    this.watcher = watch(this.dir, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
      ignored: (p: string) => /(^|[/\\])\.|node_modules/.test(relative(this.dir, p)),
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
        this.tokens = content;
        this.emit("tokens", content);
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
        const index = framesOf(this.doc).toArray().indexOf(id);
        this.fileFor.delete(id);
        await this.loadFrameFile({ id, file: rel, x, y }, index);
        console.log(`[design] reloaded ${rel} (changed on disk)`);
      }
    } catch (e) {
      console.warn(`[design] could not apply change to ${rel}: ${(e as Error).message}`);
    }
  }

  private async reconcileDesignJson() {
    const meta = await this.readDesignJson();
    const listed = new Set<string>();
    for (const entry of meta.frames) {
      listed.add(entry.id);
      if (getNode(this.doc, entry.id)) {
        updateFrame(this.doc, entry.id, { x: entry.x, y: entry.y }, DISK);
      } else {
        await this.loadFrameFile(entry);
      }
    }
    const gone = framesOf(this.doc).toArray().filter((id) => !listed.has(id));
    if (gone.length) deleteNodes(this.doc, gone, DISK);
    for (const id of gone) this.fileFor.delete(id);
  }

  async close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      await this.save();
    }
    await this.watcher?.close();
  }
}
