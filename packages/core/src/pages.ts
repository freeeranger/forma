/**
 * Pages: a design holds several pages, each with its own frames.
 *
 * `pages` is an ordered list of { id, name }. Every frame node stores the id
 * of its page under "page"; frames with no (or an unknown) page belong to
 * the first page, so designs from before pages existed load unchanged.
 */
import * as Y from "yjs";
import { framesOf, getNode, isFrame, nodesOf, requireNode } from "./doc";
import { newId } from "./ids";
import type { OpResult } from "./ops";

/** Ruler guides on a page: vertical lines at canvas x, horizontal lines at canvas y. */
export type PageGuides = { x: number[]; y: number[] };
export type PageInfo = { id: string; name: string; guides?: PageGuides };
export type YPage = Y.Map<string>;

export const pagesOf = (doc: Y.Doc) => doc.getArray<YPage>("pages");

export function listPages(doc: Y.Doc): PageInfo[] {
  return pagesOf(doc)
    .toArray()
    .map((p) => {
      const guides = readGuides(p);
      return { id: String(p.get("id")), name: String(p.get("name") ?? "Page"), ...(guides ? { guides } : {}) };
    });
}

/** A page's guides (stored as JSON on the page), or null when it has none. */
function readGuides(p: YPage): PageGuides | null {
  const raw = p.get("guides");
  if (!raw) return null;
  try {
    const g = JSON.parse(raw) as Partial<PageGuides>;
    const nums = (a: unknown) => (Array.isArray(a) ? a.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : []);
    const out = { x: nums(g.x), y: nums(g.y) };
    return out.x.length || out.y.length ? out : null;
  } catch {
    return null;
  }
}

/** A page entry for the pages list (loading design.json, restoring a version). */
export function pageEntry(p: PageInfo): YPage {
  const m = new Y.Map<string>();
  m.set("id", p.id);
  m.set("name", p.name ?? "Page");
  if (p.guides && (p.guides.x?.length || p.guides.y?.length)) m.set("guides", JSON.stringify({ x: p.guides.x ?? [], y: p.guides.y ?? [] }));
  return m;
}

export function pageGuides(doc: Y.Doc, id: string): PageGuides {
  const p = pageMap(doc, id);
  return (p && readGuides(p)) ?? { x: [], y: [] };
}

/** Replace a page's ruler guides (whole canvas px). */
export function setPageGuides(doc: Y.Doc, id: string, guides: PageGuides, origin: unknown): OpResult {
  const p = pageMap(doc, id);
  if (!p) throw new Error(`Unknown page "${id}".`);
  const clean = (a: number[]) => [...new Set(a.filter(Number.isFinite).map((n) => Math.round(n)))];
  const g = { x: clean(guides.x), y: clean(guides.y) };
  doc.transact(() => {
    if (g.x.length || g.y.length) p.set("guides", JSON.stringify(g));
    else p.delete("guides");
  }, origin);
  return { ids: [id], warnings: [] };
}

function pageMap(doc: Y.Doc, id: string): YPage | undefined {
  return pagesOf(doc)
    .toArray()
    .find((p) => p.get("id") === id);
}

export function hasPage(doc: Y.Doc, id: string): boolean {
  return !!pageMap(doc, id);
}

/** The first page's id, creating "Page 1" when the design has none yet. */
export function ensurePage(doc: Y.Doc, origin: unknown): string {
  const first = pagesOf(doc).get(0);
  if (first) return String(first.get("id"));
  let id = "";
  doc.transact(() => {
    id = insertPage(doc, "Page 1", 0);
  }, origin);
  return id;
}

function insertPage(doc: Y.Doc, name: string, index: number, id = newId("p")): string {
  const p = new Y.Map<string>();
  p.set("id", id);
  p.set("name", name);
  const pages = pagesOf(doc);
  pages.insert(Math.max(0, Math.min(index, pages.length)), [p]);
  return id;
}

/** The page a frame is on (the first page when its page is missing). */
export function pageOf(doc: Y.Doc, frameId: string): string | undefined {
  const page = getNode(doc, frameId)?.get("page");
  if (typeof page === "string" && hasPage(doc, page)) return page;
  return pagesOf(doc).get(0)?.get("id");
}

/** Frames on a page, in canvas (layers panel) order. */
export function framesOnPage(doc: Y.Doc, pageId: string): string[] {
  // The page ids once, not per frame (pageOf looks the page up): designs can have hundreds of frames.
  const pages = pagesOf(doc)
    .toArray()
    .map((p) => p.get("id"));
  if (!pages.includes(pageId)) return [];
  const first = pages[0];
  return framesOf(doc)
    .toArray()
    .filter((f) => {
      const page = getNode(doc, f)?.get("page");
      return (typeof page === "string" && pages.includes(page) ? page : first) === pageId;
    });
}

export function createPage(doc: Y.Doc, name: string, origin: unknown, index?: number): OpResult {
  let id = "";
  doc.transact(() => {
    id = insertPage(doc, name.trim() || "Page", index ?? pagesOf(doc).length);
  }, origin);
  return { ids: [id], warnings: [] };
}

export function renamePage(doc: Y.Doc, id: string, name: string, origin: unknown): OpResult {
  const p = pageMap(doc, id);
  if (!p) throw new Error(`Unknown page "${id}". Call pages to see them.`);
  doc.transact(() => p.set("name", name.trim() || "Page"), origin);
  return { ids: [id], warnings: [] };
}

/** Delete a page and every frame on it. The last page can't be deleted. */
export function deletePage(doc: Y.Doc, id: string, origin: unknown): OpResult {
  const pages = pagesOf(doc);
  const index = pages.toArray().findIndex((p) => p.get("id") === id);
  if (index < 0) throw new Error(`Unknown page "${id}".`);
  if (pages.length === 1) throw new Error("A design needs at least one page.");
  const frames = framesOnPage(doc, id);
  doc.transact(() => {
    const list = framesOf(doc);
    for (const f of frames) {
      const i = list.toArray().indexOf(f);
      if (i >= 0) list.delete(i, 1);
      deleteTree(doc, f);
    }
    pages.delete(index, 1);
    // Comments pinned to this page (or its frames) go with it.
    const comments = doc.getMap<Y.Map<unknown>>("comments");
    for (const [cid, c] of [...comments.entries()]) {
      if (c.get("page") === id || frames.includes(String(c.get("frame")))) comments.delete(cid);
    }
  }, origin);
  return { ids: [id], warnings: [] };
}

function deleteTree(doc: Y.Doc, id: string) {
  const n = getNode(doc, id);
  if (!n) return;
  for (const c of (n.get("children") as Y.Array<string> | undefined)?.toArray() ?? []) deleteTree(doc, c);
  nodesOf(doc).delete(id);
}

export function movePage(doc: Y.Doc, id: string, index: number, origin: unknown): OpResult {
  const pages = pagesOf(doc);
  const from = pages.toArray().findIndex((p) => p.get("id") === id);
  if (from < 0) throw new Error(`Unknown page "${id}".`);
  doc.transact(() => {
    const name = String(pages.get(from).get("name"));
    const guides = pages.get(from).get("guides");
    pages.delete(from, 1);
    insertPage(doc, name, index, id);
    if (guides) pageMap(doc, id)?.set("guides", guides);
  }, origin);
  return { ids: [id], warnings: [] };
}

/** Move frames to another page. */
export function moveFramesToPage(doc: Y.Doc, frameIds: string[], pageId: string, origin: unknown): OpResult {
  if (!hasPage(doc, pageId)) throw new Error(`Unknown page "${pageId}".`);
  for (const f of frameIds) if (!isFrame(requireNode(doc, f))) throw new Error(`"${f}" is not a frame.`);
  doc.transact(() => {
    for (const f of frameIds) getNode(doc, f)!.set("page", pageId);
  }, origin);
  return { ids: frameIds, warnings: [] };
}
