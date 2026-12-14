/** The start window's page: recent designs, new, open (through the app's bridge, preload.ts). */
export {};

type Recent = { dir: string; name: string; openedAt: number; path: string; exists: boolean };
type Bridge = {
  platform: string;
  newDesign(): void;
  openDesign(): void;
  openRecent(dir: string): void;
  forgetRecent(dir: string): void;
  recent(): Promise<Recent[]>;
  version(): Promise<string>;
  onRecentChanged(fn: () => void): () => void;
};

const app = (window as unknown as { designDesktop: Bridge }).designDesktop;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const mac = app.platform === "darwin";
document.documentElement.dataset.platform = app.platform;

for (const kbd of document.querySelectorAll<HTMLElement>("kbd[data-keys]")) {
  kbd.textContent = mac ? `⌘${kbd.dataset.keys}` : `Ctrl+${kbd.dataset.keys}`;
}
$("new").addEventListener("click", () => app.newDesign());
$("open").addEventListener("click", () => app.openDesign());
void app.version().then((v) => ($("version").textContent = `Version ${v}`));

const ago = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function when(at: number): string {
  const s = (at - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of steps) if (Math.abs(s) >= size) return ago.format(Math.round(s / size), unit);
  return ago.format(0, "minute");
}

/** The folder a design is in (its own name is shown above). */
const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || path;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const REMOVE_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>';

async function render() {
  const items = await app.recent();
  const list = $("list");
  list.replaceChildren(
    ...items.map((r) => {
      const li = el("li", r.exists ? "" : "missing");
      const row = el("button", "row");
      row.type = "button";
      row.title = r.dir;
      row.append(
        el("span", "name", r.name),
        el("span", "when", when(r.openedAt)),
        el("span", "path", r.exists ? folderOf(r.path) : "Moved or deleted"),
      );
      row.addEventListener("click", () => app.openRecent(r.dir));
      const remove = el("button", "remove");
      remove.type = "button";
      remove.title = "Remove from recent";
      remove.setAttribute("aria-label", `Remove ${r.name} from recent`);
      remove.innerHTML = REMOVE_ICON;
      remove.addEventListener("click", () => app.forgetRecent(r.dir));
      li.append(row, remove);
      return li;
    }),
  );
  $("empty").hidden = items.length > 0;
}

// Up and down move between recent designs; Delete takes one off the list.
document.addEventListener("keydown", (e) => {
  const rows = [...document.querySelectorAll<HTMLButtonElement>(".row")];
  const i = rows.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const next = i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)));
    rows[next]?.focus();
  } else if ((e.key === "Delete" || e.key === "Backspace") && i >= 0) {
    const remove = rows[i].nextElementSibling;
    if (remove instanceof HTMLButtonElement) remove.click();
  }
});

app.onRecentChanged(() => void render());
void render();
