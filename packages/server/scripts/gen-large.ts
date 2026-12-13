/**
 * Writes a large design folder for performance work (perf-large.ts):
 *   npx tsx packages/server/scripts/gen-large.ts <out.design> [--frames 200] [--layers 10000] [--pages 1]
 * Realistic content: screens in nested auto layout with text, images as colored boxes, tokens,
 * a Button and a Card component with instances in every screen. Frames are spread over the pages.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type LargeOptions = { frames?: number; layers?: number; pages?: number };
export type LargeDesign = { frames: number; layers: number; pages: number; firstFrame: string; textIds: string[]; cardIds: string[] };

const TOKENS = `/* Design tokens: CSS variables available in every frame. Edit freely. */
:root {
  --color-bg: #ffffff;
  --color-surface: #f8fafc;
  --color-text: #0f172a;
  --color-muted: #64748b;
  --color-border: #e2e8f0;
  --color-primary: #4f46e5;
  --color-on-primary: #ffffff;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-6: 24px;
  --radius-sm: 6px;
  --radius-md: 12px;
  --font-size-sm: 14px;
  --font-size-md: 16px;
  --font-size-xl: 28px;
}
`;
const HUES = [210, 340, 28, 160, 265, 45, 190, 0];
const WORDS = [
  "Lorem",
  "ipsum",
  "dolor",
  "sit",
  "amet",
  "studio",
  "orbit",
  "maple",
  "harbor",
  "signal",
  "pixel",
  "canvas",
  "meadow",
  "ember",
];
const words = (seed: number, n: number) => Array.from({ length: n }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(" ");

export function generateLarge(dir: string, opts: LargeOptions = {}): LargeDesign {
  const frameCount = opts.frames ?? 200;
  const pageCount = Math.max(1, opts.pages ?? 1);
  const perFrame = Math.max(20, Math.round((opts.layers ?? 10_000) / frameCount));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "frames"), { recursive: true });
  writeFileSync(join(dir, "tokens.css"), TOKENS);

  let seq = 0;
  const id = (p = "n") => `${p}${(seq++).toString(36).padStart(7, "0")}`;
  let layers = 0;
  const textIds: string[] = [];
  const cardIds: string[] = [];
  const el = (tag: string, attrs: string, style: string, inner = "", nid = id()) => {
    layers++;
    return `<${tag} data-id="${nid}" ${attrs} style="${style}">${inner}</${tag}>`;
  };

  // Mains, in the first frame.
  const btn = { id: id(), label: id(), icon: id() };
  const card = { id: id(), img: id(), title: id(), body: id(), row: id(), tag: id(), price: id() };
  const BTN_STYLE =
    "display: flex; gap: 8px; align-items: center; padding: 8px 14px; border: 0; border-radius: var(--radius-sm); background: var(--color-primary); color: var(--color-on-primary); font: 600 14px system-ui";
  const CARD_STYLE =
    "display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); width: 200px";
  const buttonHTML = (inst: boolean, label: string) => {
    const r = (main: string) => (inst ? `data-ref="${main}" ` : "");
    return el(
      "button",
      `${inst ? `data-instance="${btn.id}"` : "data-component"} data-name="Button"`,
      BTN_STYLE,
      el(
        "span",
        `${r(btn.icon)}data-name="Icon"`,
        "width: 12px; height: 12px; border-radius: 50%; background: currentColor",
        "",
        inst ? id() : btn.icon,
      ) + el("span", `${r(btn.label)}data-name="Label"`, "", label, inst ? id() : btn.label),
      inst ? id() : btn.id,
    );
  };
  const cardHTML = (inst: boolean, seed: number) => {
    const r = (main: string) => (inst ? `data-ref="${main}" ` : "");
    const ids = inst ? { id: id(), img: id(), title: id(), body: id(), row: id(), tag: id(), price: id() } : card;
    if (seed >= 0) {
      cardIds.push(ids.id);
      textIds.push(ids.title);
    }
    const hue = HUES[Math.abs(seed) % HUES.length];
    return el(
      "div",
      `${inst ? `data-instance="${card.id}"` : "data-component"} data-name="Card"`,
      CARD_STYLE,
      el(
        "div",
        `${r(card.img)}data-name="Image"`,
        `height: 96px; border-radius: var(--radius-sm); background: hsl(${hue} 70% 80%)`,
        "",
        ids.img,
      ) +
        el(
          "h3",
          `${r(card.title)}data-name="Title"`,
          "margin: 0; font: 600 var(--font-size-md) system-ui; color: var(--color-text)",
          inst ? words(seed, 2) : "Card title",
          ids.title,
        ) +
        el(
          "p",
          `${r(card.body)}data-name="Body"`,
          "margin: 0; font: 400 var(--font-size-sm) system-ui; color: var(--color-muted)",
          inst ? words(seed + 1, 8) : "Card body text",
          ids.body,
        ) +
        el(
          "div",
          `${r(card.row)}data-name="Meta"`,
          "display: flex; justify-content: space-between; align-items: center",
          el(
            "span",
            `${r(card.tag)}data-name="Tag"`,
            "padding: 2px 8px; border-radius: 99px; background: var(--color-surface); font: 500 12px system-ui",
            inst ? WORDS[seed % WORDS.length] : "Tag",
            ids.tag,
          ) + el("strong", `${r(card.price)}data-name="Price"`, "font: 700 14px system-ui", `$${(seed * 13) % 200}`, ids.price),
          ids.row,
        ),
      ids.id,
    );
  };

  const pages = Array.from({ length: pageCount }, (_, i) => ({ id: `pg${i}`, name: `Page ${i + 1}` }));
  const entries: { id: string; file: string; x: number; y: number; page: string }[] = [];
  const COLS = 20;
  let firstFrame = "";
  for (let f = 0; f < frameCount; f++) {
    const fid = id("f");
    if (!f) firstFrame = fid;
    const startLayers = layers;
    const parts: string[] = [];
    if (f === 0)
      parts.push(
        el(
          "div",
          `data-name="Components"`,
          "display: flex; gap: var(--space-4); padding: var(--space-4); border: 1px dashed #9747ff",
          buttonHTML(false, "Button") + cardHTML(false, -1),
        ),
      );
    const title = id();
    textIds.push(title);
    parts.push(
      el(
        "header",
        `data-name="Header"`,
        "display: flex; align-items: center; justify-content: space-between; padding: var(--space-4) var(--space-6); border-bottom: 1px solid var(--color-border)",
        el("div", `data-name="Logo"`, `width: 32px; height: 32px; border-radius: 8px; background: hsl(${HUES[f % HUES.length]} 70% 50%)`) +
          el(
            "nav",
            `data-name="Nav"`,
            "display: flex; gap: var(--space-4); font: 500 14px system-ui",
            ["Home", "Work", "About"]
              .map((t) => el("a", `data-name="${t}" href="#"`, "color: var(--color-text); text-decoration: none", t))
              .join(""),
          ) +
          buttonHTML(true, "Sign up"),
      ),
    );
    parts.push(
      el(
        "h1",
        `data-name="Title"`,
        "margin: 0; padding: 0 var(--space-6); font: 700 var(--font-size-xl) system-ui; color: var(--color-text)",
        `Screen ${f + 1} ${words(f, 3)}`,
        title,
      ),
    );
    // Cards fill the rest of the budget (7 layers each); every other one is an instance.
    const cards: string[] = [];
    let c = 0;
    const budget = perFrame - (layers - startLayers) - 4;
    while (c * 7 < budget) {
      cards.push(
        c % 2
          ? cardHTML(true, f * 31 + c)
          : (() => {
              const ids = { id: id(), img: id(), title: id(), body: id(), row: id(), tag: id(), price: id() };
              const hue = HUES[(f + c) % HUES.length];
              cardIds.push(ids.id);
              textIds.push(ids.title);
              return el(
                "article",
                `data-name="Card"`,
                CARD_STYLE,
                el(
                  "img",
                  `data-name="Image" alt=""`,
                  `display: block; height: 96px; border-radius: var(--radius-sm); background: hsl(${hue} 60% 75%)`,
                  "",
                  ids.img,
                ) +
                  el("h3", `data-name="Title"`, "margin: 0; font: 600 var(--font-size-md) system-ui", words(f + c, 2), ids.title) +
                  el(
                    "p",
                    `data-name="Body"`,
                    "margin: 0; font: 400 var(--font-size-sm) system-ui; color: var(--color-muted)",
                    words(f * 3 + c, 9),
                    ids.body,
                  ) +
                  el(
                    "div",
                    `data-name="Meta"`,
                    "display: flex; justify-content: space-between",
                    el("span", `data-name="Tag"`, "font: 500 12px system-ui", WORDS[c % WORDS.length], ids.tag) +
                      el("span", `data-name="Price"`, "font: 700 14px system-ui", `$${c * 9}`, ids.price),
                    ids.row,
                  ),
                ids.id,
              );
            })(),
      );
      c++;
    }
    parts.push(
      el("section", `data-name="Grid"`, "display: flex; flex-wrap: wrap; gap: var(--space-4); padding: 0 var(--space-6)", cards.join("")),
    );
    parts.push(
      el(
        "footer",
        `data-name="Footer"`,
        "display: flex; justify-content: space-between; padding: var(--space-4) var(--space-6); font: 400 12px system-ui; color: var(--color-muted)",
        el("span", `data-name="Copyright"`, "", "© 2026 Studio") + el("span", `data-name="Links"`, "", "Privacy · Terms"),
      ),
    );
    const html = el(
      "div",
      `data-frame data-name="Screen ${f + 1}"`,
      "position: relative; width: 900px; display: flex; flex-direction: column; gap: var(--space-6); padding-bottom: var(--space-6); background: var(--color-bg); overflow: hidden",
      `\n${parts.join("\n")}\n`,
      fid,
    );
    const file = `frames/screen-${f + 1}.html`;
    writeFileSync(join(dir, file), `${html}\n`);
    const pageIndex = Math.floor((f * pageCount) / frameCount);
    const onPage = f - Math.ceil((pageIndex * frameCount) / pageCount);
    entries.push({ id: fid, file, x: (onPage % COLS) * 1000, y: Math.floor(onPage / COLS) * 1400, page: pages[pageIndex].id });
  }
  writeFileSync(join(dir, "design.json"), `${JSON.stringify({ version: 2, pages, frames: entries }, null, 2)}\n`);
  return { frames: frameCount, layers, pages: pageCount, firstFrame, textIds, cardIds };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [out, ...rest] = process.argv.slice(2);
  if (!out) throw new Error("usage: gen-large.ts <out.design> [--frames N] [--layers N] [--pages N]");
  const arg = (name: string) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? Number(rest[i + 1]) : undefined;
  };
  const r = generateLarge(out, { frames: arg("frames"), layers: arg("layers"), pages: arg("pages") });
  console.log(`${out}: ${r.frames} frames, ${r.layers} layers, ${r.pages} page${r.pages === 1 ? "" : "s"}`);
}
