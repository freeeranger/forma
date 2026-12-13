/**
 * Version history: snapshots of a design you can go back to.
 *
 * Stored in <design>/.history/ as gzipped JSON of plain content (frame
 * HTML, pages, tokens), so old versions stay readable even if the doc
 * format changes. Named versions are kept; automatic ones (taken every
 * few minutes while the design changes) are pruned to the latest 50.
 * Restoring first saves the current state, so a restore can be undone.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import * as Y from "yjs";
import {
  deleteNodes,
  frameInfo,
  framesOf,
  listPages,
  loadFrame,
  pageOf,
  pagesOf,
  reader,
  serialize,
  setTokensCss,
  tokensCss,
  type PageInfo,
  briefText,
  setBrief,
} from "@design/core";

const gz = promisify(gzip);
const gunz = promisify(gunzip);

export type VersionMeta = { id: string; name: string; at: number; author: string; auto: boolean; frames: number };
type Snapshot = {
  pages: PageInfo[];
  frames: { id: string; x: number; y: number; page: string | undefined; html: string }[];
  tokens: string;
  /** design.md (absent in versions saved before briefs existed). */
  brief?: string;
};

const MAX_AUTO = 50;
export const RESTORE = "restore";

export function snapshotDoc(doc: Y.Doc): Snapshot {
  const read = reader(doc);
  return {
    pages: listPages(doc),
    frames: framesOf(doc)
      .toArray()
      .map((id) => {
        const { x, y, css } = frameInfo(doc, id);
        return { id, x, y, page: pageOf(doc, id), html: (css ? `<style>\n${css}\n</style>\n` : "") + serialize(read, id) };
      }),
    tokens: tokensCss(doc),
    brief: briefText(doc),
  };
}

const hashOf = (s: Snapshot) => createHash("sha1").update(JSON.stringify(s)).digest("hex");

export class VersionStore {
  private dir: string;
  private index: VersionMeta[] = [];
  private lastHash = "";
  private loaded = false;

  constructor(
    designDir: string,
    private doc: Y.Doc,
  ) {
    this.dir = join(designDir, ".history");
  }

  private async load() {
    if (this.loaded) return;
    this.loaded = true;
    const file = join(this.dir, "index.json");
    if (!existsSync(file)) return;
    try {
      const data = JSON.parse(await readFile(file, "utf8")) as { versions?: VersionMeta[] };
      this.index = Array.isArray(data.versions) ? data.versions : [];
    } catch {
      this.index = [];
    }
  }

  async list(): Promise<VersionMeta[]> {
    await this.load();
    return [...this.index].sort((a, b) => b.at - a.at);
  }

  /** Save the current state. Automatic saves are skipped when nothing changed since the last version. */
  async create(opts: { name?: string; author: string; auto?: boolean }): Promise<VersionMeta | null> {
    await this.load();
    const snap = snapshotDoc(this.doc);
    const hash = hashOf(snap);
    if (opts.auto && hash === this.lastHash) return null;
    this.lastHash = hash;
    const meta: VersionMeta = {
      id: randomUUID().slice(0, 12),
      name: opts.name?.trim() || (opts.auto ? "Autosave" : "Version"),
      at: Date.now(),
      author: opts.author,
      auto: !!opts.auto,
      frames: snap.frames.length,
    };
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${meta.id}.json.gz`), await gz(JSON.stringify(snap)));
    this.index.push(meta);
    await this.prune();
    await this.saveIndex();
    return meta;
  }

  private known(id: string) {
    if (!/^[\w-]+$/.test(id) || !this.index.some((v) => v.id === id)) throw new Error("Unknown version.");
  }

  async rename(id: string, name: string): Promise<void> {
    await this.load();
    this.known(id);
    const v = this.index.find((x) => x.id === id);
    if (!v) throw new Error("Unknown version.");
    v.name = name.trim() || v.name;
    v.auto = false; // a named version is kept
    await this.saveIndex();
  }

  async remove(id: string): Promise<void> {
    await this.load();
    this.known(id);
    this.index = this.index.filter((v) => v.id !== id);
    await unlink(join(this.dir, `${id}.json.gz`)).catch(() => {});
    await this.saveIndex();
  }

  async read(id: string): Promise<Snapshot> {
    await this.load();
    this.known(id);
    return JSON.parse(String(await gunz(await readFile(join(this.dir, `${id}.json.gz`))))) as Snapshot;
  }

  /** Make the design match a version. The current state is saved first. */
  async restore(id: string, author: string): Promise<void> {
    const snap = await this.read(id);
    const meta = this.index.find((v) => v.id === id)!;
    await this.create({ name: `Before restoring “${meta.name}”`, author });
    applySnapshot(this.doc, snap);
    this.lastHash = hashOf(snapshotDoc(this.doc));
  }

  private async prune() {
    const autos = this.index.filter((v) => v.auto).sort((a, b) => a.at - b.at);
    for (const v of autos.slice(0, Math.max(0, autos.length - MAX_AUTO))) {
      this.index = this.index.filter((x) => x.id !== v.id);
      await unlink(join(this.dir, `${v.id}.json.gz`)).catch(() => {});
    }
  }

  private async saveIndex() {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, "index.json"), `${JSON.stringify({ versions: this.index }, null, 2)}\n`);
  }
}

/** Replace pages, frames and tokens with a snapshot's, in one transaction. */
export function applySnapshot(doc: Y.Doc, snap: Snapshot) {
  doc.transact(() => {
    const frames = framesOf(doc).toArray();
    if (frames.length) deleteNodes(doc, frames, RESTORE);
    const pages = pagesOf(doc);
    pages.delete(0, pages.length);
    pages.push(
      snap.pages.map((p) => {
        const m = new Y.Map<string>();
        m.set("id", p.id);
        m.set("name", p.name);
        return m;
      }),
    );
    snap.frames.forEach((f, i) => {
      loadFrame(doc, f.html, { x: f.x, y: f.y }, RESTORE, i, f.page);
    });
    setTokensCss(doc, snap.tokens, RESTORE);
    if (snap.brief !== undefined) setBrief(doc, snap.brief, RESTORE);
  }, RESTORE);
}
