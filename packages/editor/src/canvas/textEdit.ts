/** Edit a text layer in place (double-click, Enter, or the text tool). */
import { setText } from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useEditor } from "../state/store";
import { elementFor, onFullRender } from "./renderer";
import { isTextEditable } from "./selection";

let cleanup: (() => void) | null = null;

/**
 * The edited text as typed. innerText would apply CSS text-transform
 * (baking "uppercase" into the content), so walk the nodes instead.
 */
function plainText(el: Node): string {
  let out = "";
  el.childNodes.forEach((n, i) => {
    if (n.nodeType === Node.TEXT_NODE) out += (n as Text).data;
    else if (n.nodeName === "BR") out += "\n";
    else {
      const para = (n as Element).hasAttribute?.("data-p");
      if (i > 0 && (para || /^(DIV|P)$/.test(n.nodeName))) out += "\n"; // paragraphs, and lines the browser wrapped in blocks
      const inner = plainText(n);
      out += para && inner === "\n" ? "" : inner; // an empty paragraph holds a <br>
    }
  });
  return out;
}

export function startTextEdit(id: string) {
  if (!isTextEditable(id)) return;
  stopTextEdit();
  const el = elementFor(id);
  if (!el) return;
  const { setEditing, select } = useEditor.getState();
  select(id);
  setEditing(id);
  const original = plainText(el);
  el.setAttribute("contenteditable", "plaintext-only");
  el.setAttribute("spellcheck", "false");
  el.focus({ preventScroll: true });
  // Select all of it. Not addRange: Safari ignores ranges inside a shadow root (the frame's).
  window.getSelection()?.selectAllChildren(el);

  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation(); // typing must not trigger canvas shortcuts
    if (e.key === " ") {
      // Buttons (and links/summaries) swallow Space as "activate"; insert it ourselves.
      e.preventDefault();
      document.execCommand("insertText", false, " ");
      return;
    }
    if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
      e.preventDefault();
      stopTextEdit();
    }
  };
  const onBlur = () => stopTextEdit();
  el.addEventListener("keydown", onKey);
  el.addEventListener("blur", onBlur);

  cleanup = () => {
    el.removeEventListener("keydown", onKey);
    el.removeEventListener("blur", onBlur);
    el.removeAttribute("contenteditable");
    el.removeAttribute("spellcheck");
    // Leave no caret, highlight or focus ring behind (buttons and links keep focus otherwise).
    window.getSelection()?.removeAllRanges();
    el.blur();
    const text = plainText(el).replace(/\n+$/, "");
    useEditor.getState().setEditing(null);
    if (text !== original) {
      setText(doc, id, text, LOCAL);
      undoManager.stopCapturing();
    }
  };
}

export function stopTextEdit() {
  const fn = cleanup;
  cleanup = null;
  fn?.();
}

// If the frame is re-rendered from scratch mid-edit, the edited element is gone.
onFullRender(() => {
  if (useEditor.getState().editing) {
    cleanup = null;
    useEditor.getState().setEditing(null);
  }
});
