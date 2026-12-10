import type * as Y from "yjs";
import { attrsOf, childrenOf, frameInfo, framesOf, getNode, isFrame, styleOf, textContent } from "./doc";

/** A compact, token-cheap text outline of layers for AI agents. */
export function outline(doc: Y.Doc, rootId?: string, maxDepth = 6): string {
  const lines: string[] = [];

  const describe = (id: string): string => {
    const n = getNode(doc, id)!;
    const tag = String(n.get("tag"));
    const name = attrsOf(n)?.get("data-name");
    const style = styleOf(n);
    const bits: string[] = [];
    const display = style?.get("display");
    if (display === "flex" || display === "inline-flex") {
      bits.push(style?.get("flex-direction")?.startsWith("column") ? "flex-col" : "flex-row");
    } else if (display === "grid") bits.push("grid");
    const pos = style?.get("position");
    if (pos === "absolute" || pos === "fixed") bits.push(pos);
    const onlyText = (childrenOf(n)?.toArray() ?? []).every((c) => getNode(doc, c)?.get("type") === "text");
    const text = onlyText ? textContent(doc, id, 50) : "";
    return [
      tag,
      name ? `"${name}"` : "",
      `#${id}`,
      bits.join(" "),
      text ? `“${text}”` : "",
    ].filter(Boolean).join(" ");
  };

  const walk = (id: string, depth: number) => {
    const n = getNode(doc, id);
    if (!n || n.get("type") === "text") return;
    if (isFrame(n)) {
      const f = frameInfo(doc, id);
      const size = `${f.width ?? "auto"}×${f.height ?? "auto"}`;
      lines.push(`${"  ".repeat(depth)}frame "${f.name}" #${id} ${size} at (${f.x}, ${f.y})`);
    } else {
      lines.push("  ".repeat(depth) + describe(id));
    }
    const kids = (childrenOf(n)?.toArray() ?? []).filter((c) => getNode(doc, c)?.get("type") !== "text");
    if (depth + 1 > maxDepth && kids.length) {
      lines.push(`${"  ".repeat(depth + 1)}… ${kids.length} more layers (call get_outline with id #${id})`);
      return;
    }
    for (const c of kids) walk(c, depth + 1);
  };

  if (rootId) walk(rootId, 0);
  else {
    const frames = framesOf(doc).toArray();
    if (frames.length === 0) return "(no frames yet: create one with create_frame)";
    for (const f of frames) walk(f, 0);
  }
  return lines.join("\n");
}
