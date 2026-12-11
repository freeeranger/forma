import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  addComment, commentsToJSON, createFrame, createPage, deletePage, deleteToken, ensurePage, exportCode,
  exportFramePage, framesOnPage, listComments, listPages, loadComments, mediaToContainer, moveFramesToPage,
  needsAI, nodesOf, outline, parseTokens, pasteHTML, renamePage, renameToken, replyToComment, resolveComment,
  setStyles, setToken, setTokensCss, tokenKind, tokensCss, tokenUsage, usedTokensCss, childrenOf, getNode,
  frameStyleText,
} from "./index";

test("pages: frames belong to pages, outline groups them, delete removes frames", () => {
  const doc = new Y.Doc();
  const { ids: [a] } = createFrame(doc, { name: "A", html: "<p>a</p>" }, "t");
  const [p1] = listPages(doc);
  assert.equal(p1.name, "Page 1");
  const { ids: [p2] } = createPage(doc, "Mobile", "t");
  const { ids: [b] } = createFrame(doc, { name: "B", html: "<p>b</p>", page: p2 }, "t");
  assert.deepEqual(framesOnPage(doc, p1.id), [a]);
  assert.deepEqual(framesOnPage(doc, p2), [b]);
  // New frames are placed relative to frames on their own page.
  assert.equal(Number(getNode(doc, b)!.get("x")), 0);
  assert.match(outline(doc), /page "Page 1" #\w+\n {2}frame "A"[\s\S]*page "Mobile" #\w+\n {2}frame "B"/);
  renamePage(doc, p2, "Phone", "t");
  assert.equal(listPages(doc)[1].name, "Phone");
  moveFramesToPage(doc, [a], p2, "t");
  assert.deepEqual(framesOnPage(doc, p2), [a, b]);
  deletePage(doc, p2, "t");
  assert.equal(nodesOf(doc).size, 0);
  assert.throws(() => deletePage(doc, p1.id, "t"), /at least one page/);
  assert.throws(() => createFrame(doc, { name: "X", html: "", page: "nope" }, "t"), /Unknown page/);
  assert.equal(ensurePage(doc, "t"), p1.id);
});

test("pasted frames land on the requested page", () => {
  const doc = new Y.Doc();
  createFrame(doc, { name: "A", html: "" }, "t");
  const { ids: [p2] } = createPage(doc, "Two", "t");
  const { ids: [f] } = pasteHTML(doc, `<div data-frame data-name="Copy"></div>`, null, "t", { page: p2 });
  assert.deepEqual(framesOnPage(doc, p2), [f]);
});

test("tokens: parse, classify, edit in place, add, rename, delete", () => {
  const doc = new Y.Doc();
  setTokensCss(doc, `/* brand */\n:root {\n  --color-primary: #4f46e5; /* main */\n  --space-2: 8px;\n  --radius-md: 12px;\n  --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.1);\n}\n@media (prefers-color-scheme: dark) { :root { --color-primary: #818cf8; } }\n`, "t");
  const tokens = parseTokens(tokensCss(doc));
  assert.deepEqual(tokens.map((t) => [t.name, t.kind]), [
    ["--color-primary", "color"], ["--space-2", "spacing"], ["--radius-md", "radius"], ["--shadow-sm", "shadow"],
  ]);
  assert.equal(tokenKind("--font-size-lg", "20px"), "typography");

  setToken(doc, "--color-primary", "#e11d48", "t");
  assert.match(tokensCss(doc), /--color-primary: #e11d48; \/\* main \*\//);
  assert.match(tokensCss(doc), /--color-primary: #818cf8/, "dark override untouched");
  setToken(doc, "--space-4", "16px", "t");
  assert.match(tokensCss(doc), / {2}--shadow-sm: 0 1px 2px rgb\(0 0 0 \/ 0.1\);\n {2}--space-4: 16px;\n\}/);
  assert.throws(() => setToken(doc, "space", "1px", "t"), /valid variable name/);

  const { ids: [f] } = createFrame(doc, { name: "A", html: `<div style="padding: var(--space-2); gap: var(--space-2)"></div>` }, "t");
  const div = childrenOf(getNode(doc, f)!)!.get(0);
  assert.equal(tokenUsage(doc).get("--space-2"), 1);
  renameToken(doc, "--space-2", "--gap-sm", "t");
  assert.match(tokensCss(doc), /--gap-sm: 8px/);
  assert.equal(String((getNode(doc, div)!.get("style") as Y.Map<string>).get("padding")), "var(--gap-sm)");
  deleteToken(doc, "--gap-sm", "t");
  assert.doesNotMatch(tokensCss(doc), /gap-sm/);
  assert.equal(parseTokens(tokensCss(doc)).length, 4);
});

test("tokens: setToken creates a :root block when there is none", () => {
  const doc = new Y.Doc();
  setToken(doc, "--brand", "red", "t");
  assert.equal(tokensCss(doc), ":root {\n  --brand: red;\n}\n");
});

test("comments: threads, @ai detection, resolve, json round-trip", () => {
  const doc = new Y.Doc();
  const { ids: [f] } = createFrame(doc, { name: "A", html: "<p>x</p>" }, "t");
  const c1 = addComment(doc, { frame: f, x: 10, y: 20, author: "Sam", text: "Looks good" }, "t");
  const c2 = addComment(doc, { frame: f, x: 50, y: 60, author: "Sam", text: "@ai tighten the spacing" }, "t");
  assert.equal(listComments(doc).length, 2);
  assert.deepEqual(listComments(doc, { aiOnly: true }).map((c) => c.id), [c2]);
  replyToComment(doc, c2, { author: "Claude", text: "Done: gap 24px → 16px", ai: true }, "t");
  assert.equal(needsAI(listComments(doc).find((c) => c.id === c2)!), false, "answered");
  replyToComment(doc, c2, { author: "Sam", text: "@AI a bit more please" }, "t");
  assert.equal(listComments(doc, { aiOnly: true }).length, 1);
  assert.equal(needsAI({ ...listComments(doc)[0], text: "email me@ai.com" }), false);
  resolveComment(doc, c1, true, "t");
  assert.equal(listComments(doc).length, 1);

  const doc2 = new Y.Doc();
  loadComments(doc2, JSON.parse(JSON.stringify(commentsToJSON(doc))), "t");
  assert.deepEqual(commentsToJSON(doc2), commentsToJSON(doc));
});

test("media queries become container queries on the canvas", () => {
  assert.equal(mediaToContainer("@media (max-width: 600px) { a{} }"), "@container design-frame (max-width: 600px) { a{} }");
  assert.equal(
    mediaToContainer("@media screen and (min-width: 600px) and (max-width: 900px) {"),
    "@container design-frame (min-width: 600px) and (max-width: 900px) {",
  );
  assert.equal(mediaToContainer("@media (width >= 40rem), (max-width: 200px) {"), "@container design-frame (width >= 40rem) or (max-width: 200px) {");
  assert.equal(mediaToContainer("@media (prefers-color-scheme: dark) {"), "@media (prefers-color-scheme: dark) {");
  assert.equal(mediaToContainer("@media print {"), "@media print {");

  const doc = new Y.Doc();
  const { ids: [f] } = createFrame(doc, { name: "M", width: 390, html: "<style>@media (max-width: 500px) { p { color: red } }</style><p>x</p>" }, "t");
  const css = frameStyleText(doc, f);
  assert.match(css, /:host \{ container: design-frame \/ inline-size; width: 390px; \}/);
  assert.match(css, /@container design-frame \(max-width: 500px\)/);
});

test("export: standalone page keeps @media; code export inline and as classes", () => {
  const doc = new Y.Doc();
  setTokensCss(doc, ":root { --brand: #e11d48; --unused: 1px; --accent: var(--brand); }", "t");
  const { ids: [f] } = createFrame(doc, {
    name: "Home",
    width: 800,
    html: `<style>@media (max-width: 500px) { h1 { font-size: 20px } }</style>
      <section data-name="Hero" style="padding: 24px; color: var(--accent)"><h1 data-name="Title" style="font-size: 40px">Hi</h1><p data-name="Body" style="padding: 24px; color: var(--accent)">x</p></section>`,
  }, "t");
  const page = exportFramePage(doc, f, { tokens: tokensCss(doc), fluid: true });
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /@media \(max-width: 500px\)/);
  assert.match(page, /\[data-frame\] \{ width: 100% !important/);
  assert.doesNotMatch(page, /data-id=|data-name=/);

  const hero = childrenOf(getNode(doc, f)!)!.get(0);
  const inline = exportCode(doc, hero, "inline", tokensCss(doc));
  assert.match(inline.html, /^<section style="padding: 24px; color: var\(--accent\)">/);
  assert.equal(inline.css, ":root {\n  --brand: #e11d48;\n  --accent: var(--brand);\n}");

  const classes = exportCode(doc, hero, "classes", tokensCss(doc));
  assert.match(classes.html, /<section class="hero">/);
  assert.match(classes.html, /<h1 class="title">Hi<\/h1>/);
  assert.match(classes.html, /<p class="hero">x<\/p>/, "identical styles share a class");
  assert.match(classes.css, /\.title \{\n {2}font-size: 40px;\n\}/);
  assert.equal(usedTokensCss(tokensCss(doc), "color: red"), "");
  setStyles(doc, [hero], { color: null }, "t");
});

test("tokens: new variables go in the top-level :root, quoted values keep their semicolons", () => {
  const doc = new Y.Doc();
  setTokensCss(doc, `@media (prefers-color-scheme: dark) { :root { --bg: black; } }\n:root {\n  --font: "A;B", serif;\n}\n`, "t");
  assert.deepEqual(parseTokens(tokensCss(doc)).map((t) => [t.name, t.value]), [["--font", `"A;B", serif`]]);
  setToken(doc, "--brand", "red", "t");
  assert.match(tokensCss(doc), /:root \{\n {2}--font: "A;B", serif;\n {2}--brand: red;\n\}/);
  setToken(doc, "--font", `"C;D", sans-serif`, "t");
  assert.match(tokensCss(doc), /--font: "C;D", sans-serif;/);
  assert.match(tokensCss(doc), /\{ :root \{ --bg: black; \} \}/, "dark block untouched");
});

test("comments follow their frame's page and go away with their page", () => {
  const doc = new Y.Doc();
  const { ids: [f] } = createFrame(doc, { name: "A", html: "" }, "t");
  const { ids: [p2] } = createPage(doc, "Two", "t");
  const c = addComment(doc, { frame: f, x: 1, y: 1, author: "S", text: "hi" }, "t");
  moveFramesToPage(doc, [f], p2, "t");
  assert.equal(listComments(doc)[0].page, p2);
  deletePage(doc, p2, "t");
  assert.equal(listComments(doc, { includeResolved: true }).some((x) => x.id === c), false);
});
