/**
 * A chat turn's scope: what the person had selected when they sent the message. Selecting a layer
 * and asking for a change means "change this": the layer and what's inside it, not its parent, its
 * siblings, the rest of the frame or other frames, unless the message clearly asks for more.
 *
 * So the turn's message carries the selection with its HTML and the rule (scopeContext), reviews
 * report problems inside the scope only (tools/shared.ts feedback), and each change that touched
 * layers outside it comes back with a note saying which (watchScope, in callTool).
 */
import type * as Y from "yjs";
import { childrenOf, frameOf, getNode, isFrame, isInside, layerName, nodesOf, outline, parentOf, reader, serialize } from "@design/core";
import { AgentOrigin } from "../agent";

/** The selection's roots: layers that still exist, minus ones inside another selected layer. */
export function scopeOf(doc: Y.Doc, selection: string[]): string[] {
  const live = [...new Set(selection)].filter((id) => getNode(doc, id));
  return live.filter((id) => !live.some((o) => o !== id && isInside(doc, id, o)));
}

/** A layer that is one of the scope's layers or inside one. */
export const inScope = (doc: Y.Doc, scope: readonly string[], id: string) => scope.some((s) => isInside(doc, id, s));

const HTML_BUDGET = 6000;

/** What the message says about the selection: the rule, and each selected layer's HTML (or outline when big). */
export function scopeContext(doc: Y.Doc, scope: readonly string[]): string {
  if (!scope.length) return "";
  let budget = HTML_BUDGET;
  const parts = scope.slice(0, 8).map((id) => {
    const f = frameOf(doc, id);
    const where = isFrame(getNode(doc, id)) ? " (a whole frame)" : f ? ` in frame "${layerName(doc, f)}" #${f}` : "";
    const html = serialize(reader(doc), id);
    let body: string;
    if (html.length <= budget) {
      body = html;
      budget -= html.length;
    } else body = `${outline(doc, id, 5, { maxLines: 40 })}\n(Big: read it with selection for its HTML.)`;
    return `#${id} "${layerName(doc, id)}"${where}:\n${body}`;
  });
  const which = scope.length === 1 ? `"${layerName(doc, scope[0])}"` : `these ${scope.length} layers`;
  return [
    `[Scope: the person selected ${which}, so this message is about ${scope.length === 1 ? "it" : "them"}. ` +
      `Change only the selected layer${scope.length === 1 ? "" : "s"} and what's inside; leave the parent, siblings, the rest of the frame and other frames as they are, ` +
      `unless the message clearly asks for more (e.g. "the whole page", "all the cards", "the nav too").]`,
    ...parts,
    ...(scope.length > 8 ? [`… and ${scope.length - 8} more selected (selection lists them).`] : []),
  ].join("\n");
}

/**
 * Watch the design while a tool runs in a scoped turn; `stop` returns a note naming the layers
 * outside the scope that the change touched ("" when it kept to the scope).
 *
 * A selected layer the tool replaced (draw with replace) hands its place on: the new layers drawn
 * where it was join the scope, so later calls of the turn keep to them.
 */
export function watchScope(doc: Y.Doc, scope: string[]): { stop: () => string } {
  const nodes = nodesOf(doc);
  const before = new Set(nodes.keys());
  const parents = new Map(scope.map((id) => [id, parentOf(getNode(doc, id)!)]));
  // The children of every layer around the scope, to tell "the selected layer was replaced or
  // reordered" (fine) from "a sibling was added or removed" (outside).
  const around = new Map<string, string[]>();
  for (const id of scope)
    for (let p = parentOf(getNode(doc, id)!); p && !around.has(p); p = parentOf(getNode(doc, p)!))
      around.set(p, childrenOf(getNode(doc, p)!)?.toArray() ?? []);

  const edited = new Set<string>();
  const restructured = new Set<string>();
  const owner = (id: string) => {
    const n = nodes.get(id);
    if (n?.get("type") !== "text") return id;
    const p = n.get("parent");
    return typeof p === "string" ? p : id;
  };
  const onTransaction = (tr: Y.Transaction) => {
    if (!(tr.origin instanceof AgentOrigin)) return; // the person's own edits meanwhile are theirs
    for (const [type, keys] of tr.changed) {
      if (type === (nodes as unknown)) {
        for (const k of keys) if (k && nodes.has(k)) edited.add(owner(k)); // added layers
        continue;
      }
      let t = type as unknown as Y.AbstractType<unknown>;
      while (t.parent && t.parent !== (nodes as unknown)) t = t.parent as Y.AbstractType<unknown>;
      if (!t.parent) continue;
      const node = t as unknown as Y.Map<unknown>;
      const id = String(node.get("id"));
      if (type === node.get("children") && node.get("type") !== "text") restructured.add(id);
      else edited.add(owner(id));
    }
  };
  doc.on("afterTransaction", onTransaction);

  return {
    stop() {
      doc.off("afterTransaction", onTransaction);
      // Selected layers that were replaced: the new layers in their place take over.
      for (const [id, parent] of parents) {
        if (getNode(doc, id) || !parent || !getNode(doc, parent)) continue;
        const taking = (childrenOf(getNode(doc, parent)!)?.toArray() ?? []).filter((c) => !before.has(c));
        scope.splice(scope.indexOf(id), 1, ...taking);
      }
      for (let i = scope.length - 1; i >= 0; i--) if (!getNode(doc, scope[i])) scope.splice(i, 1);
      if (!scope.length) return "";

      const outside = new Set<string>();
      for (const id of edited) if (getNode(doc, id) && !inScope(doc, scope, id)) outside.add(id);
      for (const id of restructured) {
        if (!getNode(doc, id) || inScope(doc, scope, id)) continue;
        const was = around.get(id);
        if (!was) {
          outside.add(id);
          continue;
        }
        // Around the scope: only changes to its other children count.
        const now = childrenOf(getNode(doc, id)!)?.toArray() ?? [];
        const others = (list: string[]) => list.filter((c) => !parents.has(c) && !(getNode(doc, c) && inScope(doc, scope, c)));
        const a = others(was);
        const b = others(now);
        if (a.length !== b.length || a.some((c, i) => c !== b[i])) outside.add(id);
      }
      if (!outside.size) return "";
      const list = [...outside].slice(0, 8).map((id) => `"${layerName(doc, id)}" #${id}`);
      const sel = scope.length === 1 ? `"${layerName(doc, scope[0])}" #${scope[0]}` : `${scope.length} layers`;
      return (
        `Outside the selection: this also changed ${list.join(", ")}${outside.size > 8 ? ` and ${outside.size - 8} more` : ""}. ` +
        `The person selected ${sel} and asked about that. Unless their message clearly asked for changes beyond it, put those back as they were and keep to the selection.`
      );
    },
  };
}
