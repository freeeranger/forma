/**
 * Browsers have no async clipboard over plain http, which is how your own server is reached on your own network. This
 * stands in for it there: copying works as it did before (a copy event), and reading only in the Android app, which
 * asks the phone. In a browser reading fails, as when it isn't allowed; Mod+V still pastes.
 */
import { app } from "./app";

const refused = () => new DOMException("The clipboard can't be used over plain http.", "NotAllowedError");

type Data = Record<string, string | Blob | PromiseLike<string | Blob>>;

class Item {
  readonly presentationStyle = "unspecified";
  constructor(private data: Data) {}
  get types() {
    return Object.keys(this.data);
  }
  async getType(type: string) {
    return new Blob([await this.data[type]], { type });
  }
  static supports = (type: string) => type === "text/plain" || type === "text/html";
}

/** The copy event takes any text; it needs something selected to happen at all. */
function put(data: Record<string, string>) {
  const selection = getSelection();
  const before = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const field = document.activeElement;
  const range =
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
      ? ([field.selectionStart, field.selectionEnd] as const)
      : null;
  const carrier = document.createElement("span");
  carrier.textContent = "copy";
  carrier.style.cssText = "position: fixed; top: 0; opacity: 0; user-select: text; -webkit-user-select: text";
  document.body.append(carrier);
  let done = false;
  const fill = (e: ClipboardEvent) => {
    // The editor's own copy (the selected layers) stays out of it.
    e.preventDefault();
    e.stopImmediatePropagation();
    for (const [type, text] of Object.entries(data)) e.clipboardData?.setData(type, text);
    done = true;
  };
  window.addEventListener("copy", fill, true);
  try {
    selection?.selectAllChildren(carrier);
    done = document.execCommand("copy") && done;
  } finally {
    window.removeEventListener("copy", fill, true);
    carrier.remove();
    selection?.removeAllRanges();
    if (before) selection?.addRange(before);
    if (range) (field as HTMLInputElement).setSelectionRange(...range);
  }
  if (!done) throw refused();
}

async function read(): Promise<Item[]> {
  if (!app?.can("paste")) throw refused();
  const { html, text } = await app.paste();
  const data: Data = {};
  if (html) data["text/html"] = html;
  if (text) data["text/plain"] = text;
  return html || text ? [new Item(data)] : [];
}

export function installClipboard() {
  if (navigator.clipboard) return;
  const clipboard = {
    writeText: async (text: string) => put({ "text/plain": text }),
    write: async ([item]: Item[]) => {
      if (!item.types.every(Item.supports)) throw refused();
      const data: Record<string, string> = {};
      for (const type of item.types) data[type] = await (await item.getType(type)).text();
      put(data);
    },
    read,
    readText: async () => (await (await (await read())[0]?.getType("text/plain"))?.text()) ?? "",
  };
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  Object.defineProperty(window, "ClipboardItem", { value: Item, configurable: true });
}
