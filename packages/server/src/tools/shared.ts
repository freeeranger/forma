import {
  frameInfo,
  frameOf,
  framesOnPage,
  getNode,
  hasPage,
  isFrame,
  isInside,
  layerName,
  listPages,
  parentOf,
  styleOf,
  childrenOf,
} from "@design/core";
import { inScope } from "../chat/scope";
import { type View, withView, type Inspection, type Problem } from "../view";
import type { Workspace } from "../workspace";
import type { ToolContent, ToolContext } from "./registry";

// ---------- shared helpers ----------

/** The page agents work on when they don't say: the one the person is looking at. */
export function defaultPage(ctx: ToolContext): string | undefined {
  const page = ctx.ws.sync.currentPage(ctx.user?.id);
  return page && hasPage(ctx.ws.doc, page) ? page : undefined;
}

/** Frames whose styles or CSS use any of these variables (for feedback after token changes), else the page in view. */
export function framesUsing(ctx: ToolContext, names: string[], max = 2): string[] {
  const doc = ctx.ws.doc;
  const pages = defaultPage(ctx) ? [defaultPage(ctx)!, ...listPages(doc).map((p) => p.id)] : listPages(doc).map((p) => p.id);
  const all = [...new Set(pages.flatMap((p) => framesOnPage(doc, p)))];
  if (!names.length) return all.slice(0, max);
  const uses = (frame: string) => {
    let hit = names.some((n) => frameInfo(doc, frame).css.includes(`var(${n}`));
    const walk = (id: string) => {
      if (hit) return;
      const n = getNode(doc, id);
      if (n?.get("type") !== "element") return;
      for (const [, v] of styleOf(n)?.entries() ?? []) if (names.some((name) => v.includes(`var(${name}`))) hit = true;
      for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
    };
    walk(frame);
    return hit;
  };
  const using = all.filter(uses);
  return (using.length ? using : all).slice(0, max);
}

export function requireLayer(ctx: ToolContext, id: string) {
  const n = getNode(ctx.ws.doc, id);
  if (!n) throw new Error(`No layer #${id} (deleted, or a typo). Call outline or search for current ids.`);
  return n;
}

export const viewSource = (ctx: ToolContext) => ({
  doc: ctx.ws.doc,
  assets: (name: string) => ctx.ws.readAsset(name),
  allowPrivate: ctx.allowPrivateUrls,
});

// Rendered layout per frame, reused until the design changes.
export const layoutCache = new WeakMap<Workspace, { version: number; frames: Map<string, Inspection> }>();
export function cacheFor(ws: Workspace) {
  let c = layoutCache.get(ws);
  if (!c || c.version !== ws.version) {
    c = { version: ws.version, frames: new Map() };
    layoutCache.set(ws, c);
  }
  return c.frames;
}

/** Layout and review for frames, rendering the ones not cached. Returns null when rendering isn't possible. */
export async function layoutOf(ctx: ToolContext, frames: string[]): Promise<Map<string, Inspection> | null> {
  const cache = cacheFor(ctx.ws);
  const missing = frames.filter((f) => !cache.has(f));
  if (missing.length) {
    try {
      await withView(viewSource(ctx), missing, { scale: 0.25 }, async (v) => {
        for (const f of missing) cache.set(f, await v.inspect(f));
      });
    } catch {
      return null;
    }
  }
  return new Map(frames.map((f) => [f, cache.get(f)!]));
}

export const PICTURE_WIDTH = 800;

/** Problems left in every frame this agent's task changed, or "" when there are none. */
export async function taskReview(ctx: ToolContext): Promise<string> {
  const doc = ctx.ws.doc;
  const frames = ctx.ws.tasks.framesOf(ctx.agent).filter((f) => isFrame(getNode(doc, f)));
  if (!frames.length) return "";
  const layout = await layoutOf(ctx, frames.slice(0, 8));
  if (!layout) return "";
  const parts = [...layout]
    .filter(([, i]) => i.problems.some((p) => p.severity === "error"))
    .map(
      ([f, i]) =>
        `"${layerName(doc, f)}":\n${formatProblems(
          doc,
          i.problems.filter((p) => p.severity === "error"),
          [],
          6,
        ).join("\n")}`,
    );
  return parts.length
    ? `Before you call it done, problems remain in frames this task changed:\n${parts.join("\n")}\nFix them (edit), unless they're deliberate.`
    : `Final check: no problems in the ${frames.length} frame${frames.length === 1 ? "" : "s"} this task changed.`;
}

export function formatProblems(doc: ToolContext["ws"]["doc"], problems: Problem[], focus: string[], max: number): string[] {
  if (!problems.length) return [];
  const inFocus = (p: Problem) => focus.some((f) => p.id === f || isInside(doc, p.id, f) || isInside(doc, f, p.id));
  const sorted = [...problems].sort(
    (a, b) => Number(!inFocus(a)) - Number(!inFocus(b)) || Number(a.severity !== "error") - Number(b.severity !== "error"),
  );
  const shown = sorted.slice(0, max).map((p) => `- ${p.severity === "error" ? "" : "(minor) "}#${p.id} "${p.name}": ${p.message}`);
  const rest = sorted.length - shown.length;
  return [...shown, ...(rest > 0 ? [`- … and ${rest} more (inspect for all)`] : [])];
}

/** The section of a frame a change is in (its child of the frame), for a closer picture; the frame itself when it spans sections. */
export function pictureTarget(doc: ToolContext["ws"]["doc"], frame: string, focus: string[], insp: Inspection | undefined): string {
  const tops = new Set<string>();
  for (const id of focus) {
    if (!getNode(doc, id) || frameOf(doc, id) !== frame) continue;
    if (id === frame) return frame;
    let cur = id;
    for (let p = parentOf(getNode(doc, cur)!); p && p !== frame; p = parentOf(getNode(doc, p)!)) cur = p;
    tops.add(cur);
  }
  if (tops.size !== 1) return frame;
  const [top] = tops;
  const fb = insp?.boxes.get(frame);
  const tb = insp?.boxes.get(top);
  // A section that's most of the frame anyway: show the frame.
  return fb && tb && tb.h * tb.w < 0.6 * fb.h * fb.w ? top : frame;
}

/** In a turn about one selected layer, picture that layer (when it's big enough to see on its own). */
function scopeTarget(doc: ToolContext["ws"]["doc"], frame: string, scope: string[], insp: Inspection): string | undefined {
  const here = scope.filter((id) => frameOf(doc, id) === frame);
  if (here.length !== 1) return undefined;
  const b = insp.boxes.get(here[0]);
  return b && b.w >= 48 && b.h >= 24 ? here[0] : undefined;
}

/**
 * What a change answers with: a picture of where it happened and the
 * problems the review finds there. look: false skips rendering (for quick
 * batches; look on the last one).
 */
export async function feedback(ctx: ToolContext, frames: string[], focus: string[], look: boolean | undefined): Promise<ToolContent[]> {
  const doc = ctx.ws.doc;
  const live = [...new Set(frames)].filter((f) => isFrame(getNode(doc, f)));
  if (!ctx.origin) ctx.ws.tasks.noteFrames(ctx.agent, live);
  if (!live.length) return [];
  const shown = live.slice(0, 3);
  // The selection a chat turn is about, while it exists (a draw that replaced it hands over after the call).
  const scope = (ctx.scope ?? []).filter((id) => getNode(doc, id));
  const out: ToolContent[] = [];
  const notes: string[] = [];
  try {
    await withView(viewSource(ctx), shown, look === false ? { scale: 0.25 } : { pictureWidth: PICTURE_WIDTH }, async (v: View) => {
      const cache = cacheFor(ctx.ws);
      for (const f of shown) {
        const insp = await v.inspect(f);
        cache.set(f, insp);
        // The review always comes back (it's cheap text); the picture only with look.
        if (look !== false) {
          const target = scopeTarget(doc, f, scope, insp) ?? pictureTarget(doc, f, focus, insp);
          const b = insp.boxes.get(target);
          const pic = await v.picture(target, target === f ? 3 : 2);
          const what = target === f ? `frame "${layerName(doc, f)}"` : `"${layerName(doc, target)}" in "${layerName(doc, f)}"`;
          notes.push(
            `Picture: ${what}${b ? ` (${b.w}×${b.h})` : ""}${pic.cut ? ", top part only (render a section to see the rest)" : ""}.`,
          );
          for (const c of pic.chunks) out.push({ type: "image", data: c.png.toString("base64"), mimeType: "image/png" });
        }
        // A turn about a selection hears about problems there only: the rest of the frame isn't its business.
        const mine = scope.length ? insp.problems.filter((p) => getNode(doc, p.id) && inScope(doc, scope, p.id)) : insp.problems;
        const elsewhere = insp.problems.length - mine.length;
        const problems = formatProblems(doc, mine, focus, 8);
        const where = scope.length ? `the selection in "${layerName(doc, f)}"` : `"${layerName(doc, f)}"`;
        notes.push(
          (problems.length ? `Problems in ${where}:\n${problems.join("\n")}` : `No problems found in ${where}.`) +
            (elsewhere ? `\n(${elsewhere} more elsewhere in the frame, outside the selection: not part of this request.)` : ""),
        );
      }
    });
  } catch (e) {
    notes.push(`(Couldn't render for a picture: ${(e as Error).message.split("\n")[0]})`);
  }
  if (live.length > shown.length) notes.push(`${live.length - shown.length} more frames changed (render them to check).`);
  return [{ type: "text", text: notes.join("\n") }, ...out];
}

export const fmtIds = (named: { id: string; name: string }[], max = 40) =>
  named
    .slice(0, max)
    .map((n) => `${n.name} #${n.id}`)
    .join(", ") + (named.length > max ? `, … ${named.length - max} more` : "");
