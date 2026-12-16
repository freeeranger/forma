/** Tells screen readers what got selected (the canvas itself is visual only). */
import { useEffect, useState } from "react";
import { frameOf, getNode, layerName, isBoard } from "@design/core";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { tagOf } from "./selection";

function describe(ids: string[]): string {
  const alive = ids.filter((id) => getNode(doc, id));
  if (!alive.length) return "";
  if (alive.length > 1) return `${alive.length} layers selected`;
  const id = alive[0];
  if (isBoard(getNode(doc, id))) return `Frame ${layerName(doc, id)} selected`;
  const frame = frameOf(doc, id);
  return `${layerName(doc, id)}, ${tagOf(id)}, selected${frame ? ` in ${layerName(doc, frame)}` : ""}`;
}

export function SelectionAnnouncer() {
  const selection = useEditor((s) => s.selection);
  const [text, setText] = useState("");
  useEffect(() => {
    // Debounced: a marquee drag changes the selection many times a second.
    const t = setTimeout(() => setText(describe(selection)), 250);
    return () => clearTimeout(t);
  }, [selection]);
  return (
    <div className="sr-only" role="status" aria-live="polite">
      {text}
    </div>
  );
}
