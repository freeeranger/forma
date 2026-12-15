import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as Y from "yjs";
import { createFrame, DEFAULT_TOKENS, exportCode, exportTailwind, loadTailwind, setOverrides, childrenOf, getNode } from "./index";
import { TAILWIND_THEME } from "./tailwind-theme";

const O = "test";

function frame(html: string, width = 1200) {
  const doc = new Y.Doc();
  const { ids } = createFrame(doc, { name: "Page", width, html }, O);
  const kids = childrenOf(getNode(doc, ids[0])!)!;
  return { doc, frame: ids[0], first: kids.get(0) as string };
}

/** The class attribute of the element whose data-name was `name` (in document order). */
const classesOf = (html: string, tag: string, n = 0) =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*class="([^"]*)"`, "g"))][n]?.[1].split(" ") ?? [];

test("the Tailwind theme copy matches the installed tailwindcss (npm run gen:tailwind-theme -w @design/core)", () => {
  const pkg = dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json"));
  assert.equal(TAILWIND_THEME, readFileSync(join(pkg, "theme.css"), "utf8"));
});

test("tailwind: the classes a person would write, sorted, with tokens as theme names", async () => {
  const { doc, frame: f } = frame(
    `<div data-name="Card" style="display: flex; flex-direction: column; gap: var(--space-4); padding: 24px 32px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-md)">` +
      `<p style="font-size: 14px; line-height: 20px; color: #64748b; max-width: 480px">Simple plans.</p>` +
      `<a style="display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; background: var(--color-primary); color: var(--color-on-primary); border-radius: 9999px; opacity: 0.9">Buy</a>` +
      `<button style="padding: 8px 12px 10px; border: 2px dashed #e11d48; font-weight: bold">Go</button>` +
      `<span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'Inter Tight', sans-serif; letter-spacing: -0.02em">Long</span>` +
      `</div>`,
  );
  const tw = await loadTailwind(DEFAULT_TOKENS);
  const { html, css } = exportTailwind(doc, f, DEFAULT_TOKENS, tw);
  assert.doesNotMatch(html, /style=|data-name|data-id/);
  assert.deepEqual(classesOf(html, "div", 1), [
    "flex",
    "flex-col",
    "gap-(--space-4)",
    "rounded-md",
    "border",
    "border-border",
    "bg-surface",
    "px-8",
    "py-6",
  ]);
  assert.deepEqual(classesOf(html, "p"), ["max-w-120", "text-sm/5", "text-[#64748b]"]);
  assert.deepEqual(classesOf(html, "a"), [
    "inline-flex",
    "size-12",
    "items-center",
    "justify-center",
    "rounded-full",
    "bg-primary",
    "text-on-primary",
    "opacity-90",
  ]);
  // Preflight makes buttons default-cursor and borders solid; the design had pointer, dashed is said.
  assert.deepEqual(classesOf(html, "button"), [
    "cursor-pointer",
    "border-2",
    "border-dashed",
    "border-[#e11d48]",
    "px-3",
    "pt-2",
    "pb-2.5",
    "font-bold",
  ]);
  assert.deepEqual(classesOf(html, "span"), ["truncate", "font-['Inter_Tight',sans-serif]", "tracking-[-0.02em]"]);
  // Theme tokens become @theme (the ones used); the rest stay variables.
  assert.match(css, /@theme \{\n {2}--color-surface: #f8fafc;[\s\S]*--radius-md: 12px;\n\}/);
  assert.doesNotMatch(css, /--color-muted|--radius-lg/);
  assert.match(css, /:root \{\n {2}--space-4: 16px;\n\}/);
});

test("tailwind: breakpoints and states as variants", async () => {
  const {
    doc,
    frame: f,
    first,
  } = frame(`<div style="display: flex; gap: 24px; padding: 32px"><a style="background: #2563eb">Buy</a></div>`);
  const row = first;
  const buy = childrenOf(getNode(doc, row)!)!.get(0) as string;
  setOverrides(doc, [row], "phone", { "flex-direction": "column", gap: "12px" }, O);
  setOverrides(doc, [row], "tablet", { padding: "16px" }, O);
  setOverrides(doc, [buy], "hover", { background: "#1d4ed8" }, O);
  setOverrides(doc, [buy], "focus", { outline: "2px solid #1d4ed8" }, O);
  setOverrides(doc, [buy], "phone-hover", { background: "#1e40af" }, O);
  const { html } = exportTailwind(doc, f, "", await loadTailwind(""));
  assert.doesNotMatch(html, /data-style-/);
  assert.deepEqual(classesOf(html, "div", 1), ["flex", "gap-6", "p-8", "max-lg:p-4", "max-md:flex-col", "max-md:gap-3"]);
  assert.deepEqual(classesOf(html, "a"), [
    "bg-[#2563eb]",
    "hover:bg-[#1d4ed8]",
    "focus-visible:outline-2",
    "focus-visible:outline-[#1d4ed8]",
    "max-md:hover:bg-[#1e40af]",
  ]);
});

test("tailwind: a literal that matches a design token's theme name brings the token along", async () => {
  // --radius-lg is 20px in this design, so a 20px corner is rounded-lg, which needs the design's value.
  const { doc, frame: f } = frame(`<div style="border-radius: 20px; padding: 13px; margin: 0 auto">x</div>`);
  const { html, css } = exportTailwind(doc, f, DEFAULT_TOKENS, await loadTailwind(DEFAULT_TOKENS));
  assert.deepEqual(classesOf(html, "div", 1), ["mx-auto", "my-0", "rounded-lg", "p-[13px]"]);
  assert.match(css, /@theme \{\n {2}--radius-lg: 20px;\n\}/);
});

test("tailwind: what has no class stays exact: bracket values, arbitrary properties, inline when unparseable", async () => {
  const { doc, frame: f } = frame(
    `<div style="mask-type: alpha; width: calc(100% - 32px); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); background: linear-gradient(90deg, #fff 0%, #000 100%); --paragraph-spacing: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); transform: rotate(4deg)">x</div>`,
  );
  const { html } = exportTailwind(doc, f, "", await loadTailwind(""));
  const cls = classesOf(html, "div", 1);
  for (const c of [
    "[mask-type:alpha]",
    "w-[calc(100%-32px)]",
    "shadow-[0_1px_2px_rgba(0,0,0,0.08)]",
    "bg-[linear-gradient(90deg,#fff_0%,#000_100%)]",
    "[--paragraph-spacing:12px]",
    "grid-cols-3",
    "[transform:rotate(4deg)]",
  ])
    assert.ok(cls.includes(c), `${c} in ${cls.join(" ")}`);
});

test("code exports carry the token file's web fonts and the modes the frame uses", async () => {
  const tokens = `@import url("https://fonts.googleapis.com/css2?family=Fraunces&display=swap");
:root { --color-bg: #fff; --color-text: #111; --unused: 1px; }
[data-theme="dark"] { --color-bg: #000; --color-text: #eee; }`;
  const { doc, frame: f } = frame(
    `<div data-theme="dark" style="background: var(--color-bg); color: var(--color-text); font-family: Fraunces">x</div>`,
  );
  for (const mode of ["classes", "inline"] as const) {
    const { css } = exportCode(doc, f, mode, tokens);
    assert.match(css, /^@import url\("https:\/\/fonts\.googleapis\.com/, `${mode}: fonts first`);
    assert.match(css, /\[data-theme="dark"\] \{\n {2}--color-bg: #000;\n {2}--color-text: #eee;\n\}/, mode);
    assert.doesNotMatch(css, /--unused/);
  }
  const { html, css } = exportTailwind(doc, f, tokens, await loadTailwind(tokens));
  assert.deepEqual(classesOf(html, "div", 1), ["bg-bg", "font-[Fraunces]", "text-text"]);
  assert.match(css, /^@import url\("https:\/\/fonts\.googleapis\.com/);
  assert.match(css, /@theme \{\n {2}--color-bg: #fff;\n {2}--color-text: #111;\n\}/);
  assert.match(css, /\[data-theme="dark"\] \{\n {2}--color-bg: #000;\n {2}--color-text: #eee;\n\}/);
});

test("tailwind: shorthands and longhands keep CSS's order: the later one wins", async () => {
  const { doc, frame: f } = frame(
    `<button style="font: 600 14px system-ui; font-size: 18px; padding-top: 2px; padding: 8px 12px; border: 1px solid #ccc; border-top-width: 3px">a</button>` +
      `<i style="background: url(a.png) no-repeat; background-color: red">b</i>`,
  );
  const { html } = exportTailwind(doc, f, "", await loadTailwind(""));
  assert.deepEqual(classesOf(html, "button"), [
    "cursor-pointer",
    "border",
    "border-t-3",
    "border-[#ccc]",
    "px-3",
    "py-2",
    "font-[system-ui]",
    "text-lg/[normal]",
    "font-semibold",
  ]);
  // A shorthand kept whole with a longhand after it stays inline, in order.
  assert.match(html, /<i style="background: url\('?a\.png'?\) no-repeat; background-color: red">/);
});

test("tailwind: one side set again after its shorthand", async () => {
  const { doc, frame: f } = frame(
    `<div style="padding: 16px; padding-top: 8px; gap: 24px; row-gap: 8px; overflow: hidden auto; text-decoration: none; font: 600 var(--font-size-md) system-ui">x</div>`,
  );
  const { html } = exportTailwind(doc, f, "", await loadTailwind(""));
  assert.doesNotMatch(html, /style=/);
  const cls = classesOf(html, "div", 1);
  for (const c of [
    "gap-x-6",
    "gap-y-2",
    "px-4",
    "pt-2",
    "pb-4",
    "overflow-x-hidden",
    "overflow-y-auto",
    "no-underline",
    "text-(length:--font-size-md)",
    "font-semibold",
  ])
    assert.ok(cls.includes(c), `${c} in ${cls.join(" ")}`);
});
