import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  addComment,
  commentsToJSON,
  createFrame,
  createPage,
  deletePage,
  deleteToken,
  ensurePage,
  exportCode,
  exportFramePage,
  framesOnPage,
  listComments,
  listPages,
  loadComments,
  mediaToContainer,
  moveFramesToPage,
  needsAI,
  nodesOf,
  outline,
  parseTokens,
  pasteHTML,
  renamePage,
  renameToken,
  replyToComment,
  resolveComment,
  setStyles,
  setToken,
  setTokensCss,
  tokenKind,
  tokensCss,
  tokenUsage,
  usedTokensCss,
  childrenOf,
  getNode,
  frameStyleText,
  reloadFrame,
  reader,
  serialize,
  setText,
  draw,
  frameInfo,
  createComponent,
  instanceMain,
  layerName,
  editLayers,
  swapStyles,
  searchLayers,
  parseTokenModes,
  setBrief,
  briefOf,
  briefText,
} from "./index";

test("pages: frames belong to pages, outline groups them, delete removes frames", () => {
  const doc = new Y.Doc();
  const {
    ids: [a],
  } = createFrame(doc, { name: "A", html: "<p>a</p>" }, "t");
  const [p1] = listPages(doc);
  assert.equal(p1.name, "Page 1");
  const {
    ids: [p2],
  } = createPage(doc, "Mobile", "t");
  const {
    ids: [b],
  } = createFrame(doc, { name: "B", html: "<p>b</p>", page: p2 }, "t");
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
  const {
    ids: [p2],
  } = createPage(doc, "Two", "t");
  const {
    ids: [f],
  } = pasteHTML(doc, `<div data-frame data-name="Copy"></div>`, null, "t", { page: p2 });
  assert.deepEqual(framesOnPage(doc, p2), [f]);
});

test("tokens: parse, classify, edit in place, add, rename, delete", () => {
  const doc = new Y.Doc();
  setTokensCss(
    doc,
    `/* brand */\n:root {\n  --color-primary: #4f46e5; /* main */\n  --space-2: 8px;\n  --radius-md: 12px;\n  --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.1);\n}\n@media (prefers-color-scheme: dark) { :root { --color-primary: #818cf8; } }\n`,
    "t",
  );
  const tokens = parseTokens(tokensCss(doc));
  assert.deepEqual(
    tokens.map((t) => [t.name, t.kind]),
    [
      ["--color-primary", "color"],
      ["--space-2", "spacing"],
      ["--radius-md", "radius"],
      ["--shadow-sm", "shadow"],
    ],
  );
  assert.equal(tokenKind("--font-size-lg", "20px"), "typography");

  setToken(doc, "--color-primary", "#e11d48", "t");
  assert.match(tokensCss(doc), /--color-primary: #e11d48; \/\* main \*\//);
  assert.match(tokensCss(doc), /--color-primary: #818cf8/, "dark override untouched");
  setToken(doc, "--space-4", "16px", "t");
  assert.match(tokensCss(doc), / {2}--shadow-sm: 0 1px 2px rgb\(0 0 0 \/ 0.1\);\n {2}--space-4: 16px;\n\}/);
  assert.throws(() => setToken(doc, "space", "1px", "t"), /valid variable name/);

  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: `<div style="padding: var(--space-2); gap: var(--space-2)"></div>` }, "t");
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
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: "<p>x</p>" }, "t");
  const c1 = addComment(doc, { frame: f, x: 10, y: 20, author: "Sam", text: "Looks good" }, "t");
  const c2 = addComment(doc, { frame: f, x: 50, y: 60, author: "Sam", text: "@ai tighten the spacing" }, "t");
  assert.equal(listComments(doc).length, 2);
  assert.deepEqual(
    listComments(doc, { aiOnly: true }).map((c) => c.id),
    [c2],
  );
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
  assert.equal(
    mediaToContainer("@media (width >= 40rem), (max-width: 200px) {"),
    "@container design-frame (width >= 40rem) or (max-width: 200px) {",
  );
  assert.equal(mediaToContainer("@media (prefers-color-scheme: dark) {"), "@media (prefers-color-scheme: dark) {");
  assert.equal(mediaToContainer("@media print {"), "@media print {");

  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "M", width: 390, html: "<style>@media (max-width: 500px) { p { color: red } }</style><p>x</p>" }, "t");
  const css = frameStyleText(doc, f);
  assert.match(css, /:host \{ container: design-frame \/ inline-size; width: 390px; \}/);
  assert.match(css, /@container design-frame \(max-width: 500px\)/);
});

test("export: standalone page keeps @media; code export inline and as classes", () => {
  const doc = new Y.Doc();
  setTokensCss(doc, ":root { --brand: #e11d48; --unused: 1px; --accent: var(--brand); }", "t");
  const {
    ids: [f],
  } = createFrame(
    doc,
    {
      name: "Home",
      width: 800,
      html: `<style>@media (max-width: 500px) { h1 { font-size: 20px } }</style>
      <section data-name="Hero" style="padding: 24px; color: var(--accent)"><h1 data-name="Title" style="font-size: 40px">Hi</h1><p data-name="Body" style="padding: 24px; color: var(--accent)">x</p></section>`,
    },
    "t",
  );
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
  assert.deepEqual(
    parseTokens(tokensCss(doc)).map((t) => [t.name, t.value]),
    [["--font", `"A;B", serif`]],
  );
  setToken(doc, "--brand", "red", "t");
  assert.match(tokensCss(doc), /:root \{\n {2}--font: "A;B", serif;\n {2}--brand: red;\n\}/);
  setToken(doc, "--font", `"C;D", sans-serif`, "t");
  assert.match(tokensCss(doc), /--font: "C;D", sans-serif;/);
  assert.match(tokensCss(doc), /\{ :root \{ --bg: black; \} \}/, "dark block untouched");
});

test("comments follow their frame's page and go away with their page", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: "" }, "t");
  const {
    ids: [p2],
  } = createPage(doc, "Two", "t");
  const c = addComment(doc, { frame: f, x: 1, y: 1, author: "S", text: "hi" }, "t");
  moveFramesToPage(doc, [f], p2, "t");
  assert.equal(listComments(doc)[0].page, p2);
  deletePage(doc, p2, "t");
  assert.equal(
    listComments(doc, { includeResolved: true }).some((x) => x.id === c),
    false,
  );
});

test("reloadFrame changes only what differs in a frame edited outside the app", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(
    doc,
    { name: "Docs", html: `<h1 data-name="Title">Docs</h1><p data-name="Body" style="color: red">Body</p><ul><li>a</li></ul>` },
    "t",
  );
  const [h1, p, ul] = childrenOf(getNode(doc, f)!)!.toArray();
  // The frame's file as the store writes it, edited by hand.
  const file = serialize(reader(doc), f);
  const titleNode = getNode(doc, h1);
  const bodyNode = getNode(doc, p);

  const edited = file.replace("color: red", "color: blue").replace(">Body<", ">New body<");
  let r = reloadFrame(doc, f, edited, "disk")!;
  assert.ok(r.changes > 0);
  assert.equal(getNode(doc, h1), titleNode, "untouched layers keep their identity (concurrent edits to them survive)");
  assert.equal(getNode(doc, p), bodyNode);
  assert.equal(String((getNode(doc, p)!.get("style") as Y.Map<string>).get("color")), "blue");
  assert.match(outline(doc), /p "Body" #\w+ “New body”/);

  // The same file again: nothing touched.
  const before = Y.encodeStateVector(doc);
  r = reloadFrame(doc, f, edited, "disk")!;
  assert.equal(r.changes, 0);
  assert.deepEqual(Y.encodeStateVector(doc), before);

  // A layer removed, one retagged (keeps its id), one added, and a new order.
  const h1Html = /<h1[\s\S]*?<\/h1>/.exec(edited)![0];
  const pHtml = /<p [\s\S]*?<\/p>/.exec(edited)![0];
  const ulOpen = /<ul[^>]*>/.exec(edited)![0];
  const restructured = edited
    .replace(h1Html, "")
    .replace(pHtml, "")
    .replace(/<ul[\s\S]*?<\/ul>/, `${ulOpen.replace("<ul", "<section")}<b>x</b></section>${pHtml}<span>added</span>`);
  reloadFrame(doc, f, restructured, "disk");
  const kids = childrenOf(getNode(doc, f)!)!.toArray();
  assert.equal(kids.length, 3);
  assert.equal(kids[0], ul);
  assert.equal(getNode(doc, ul)!.get("tag"), "section");
  assert.equal(kids[1], p);
  assert.equal(getNode(doc, h1), undefined, "a layer gone from the file is deleted");

  // Not this frame's markup: the caller loads it whole instead.
  assert.equal(reloadFrame(doc, f, `<div data-id="other" data-frame>x</div>`, "disk"), null);
});

test("reloadFrame with a base merges three ways: edits made meanwhile survive, even on the same layer", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "Docs", html: `<h1 style="color: red">Docs</h1><p>Body</p>` }, "t");
  const [h1, p] = childrenOf(getNode(doc, f)!)!.toArray();
  const base = serialize(reader(doc), f); // what the store last wrote
  // Meanwhile in the editor: new title text, and a font size on the paragraph.
  setStyles(doc, [p], { "font-size": "20px" }, "editor");
  setText(doc, h1, "Arrival Documents", "editor");
  // On disk: the paragraph's text and the title's color.
  const disk = base.replace(">Body<", ">Edited on disk<").replace("color: red", "color: blue");
  reloadFrame(doc, f, disk, "disk", base);
  assert.match(outline(doc), /h1 #\w+ “Arrival Documents”/, "the editor's text survives");
  assert.equal(String((getNode(doc, h1)!.get("style") as Y.Map<string>).get("color")), "blue", "the outside color change applies");
  assert.match(outline(doc), /p #\w+ “Edited on disk”/, "the outside text change applies");
  assert.equal(String((getNode(doc, p)!.get("style") as Y.Map<string>).get("font-size")), "20px", "the editor's style survives");
});

test("draw: frames from top-level elements, inside a layer, replacing one; placeholders resolve", () => {
  const doc = new Y.Doc();
  const r = draw(
    doc,
    `<section data-name="Home" style="width: 800px; display: flex"><h1 data-name="Title">Hi</h1><button data-name="CTA">Go</button></section>
    <section data-name="Phone" style="width: 390px; height: 844px; background: #000"></section>`,
    {},
    "t",
  );
  assert.equal(r.roots.length, 2);
  const [home, phone] = r.roots;
  assert.equal(frameInfo(doc, home).width, 800);
  assert.equal(frameInfo(doc, phone).height, 844);
  assert.equal(
    String((getNode(doc, home)!.get("style") as Y.Map<string>).get("background")),
    "#ffffff",
    "frames get a white background unless they set one",
  );
  assert.equal(String((getNode(doc, phone)!.get("style") as Y.Map<string>).get("background")), "#000");
  assert.ok(frameInfo(doc, phone).x > frameInfo(doc, home).x);
  assert.deepEqual(
    r.named.map((n) => n.name),
    ["Home", "Title", "CTA", "Phone"],
  );
  const cta = r.named.find((n) => n.name === "CTA")!.id;
  createComponent(doc, cta, "t");

  // Inside a layer, with placeholders: an instance, a copy, and a move (wrapping the title).
  const title = r.named.find((n) => n.name === "Title")!.id;
  const inner = draw(
    doc,
    `<div data-name="Row" style="display: flex; gap: 8px"><div data-move="${title}"></div><div data-instance="${cta}" style="flex: 1"></div><div data-copy="${title}" data-name="Title copy"></div></div>`,
    { parent: phone },
    "t",
  );
  const row = inner.roots[0];
  const kids = childrenOf(getNode(doc, row)!)!.toArray();
  assert.equal(kids.length, 3);
  assert.equal(kids[0], title, "data-move moves the layer itself");
  assert.equal(instanceMain(doc, kids[1]), cta, "data-instance makes an instance");
  assert.equal(String((getNode(doc, kids[1])!.get("style") as Y.Map<string>).get("flex")), "1", "…placed by the placeholder's style");
  assert.equal(layerName(doc, kids[2]), "Title copy", "data-copy copies, with the placeholder's name");
  assert.notEqual(kids[2], title);
  assert.equal(childrenOf(getNode(doc, home)!)!.toArray().includes(title), false);

  // Replace keeps the id.
  draw(doc, `<nav data-name="Nav"><a href="#">A</a></nav>`, { replace: row }, "t");
  assert.equal(getNode(doc, row)!.get("tag"), "nav");
  assert.equal(layerName(doc, row), "Nav");
  assert.throws(() => draw(doc, "<p>a</p><p>b</p>", { replace: row }, "t"), /exactly one root/);
  assert.match(draw(doc, `<div data-copy="nope"></div>`, { parent: phone }, "t").warnings.join(), /no layer with that id/);
});

test("editLayers: many changes in one step, checked first; swapStyles re-brands; searchLayers finds", () => {
  const doc = new Y.Doc();
  const {
    roots: [f],
    named,
  } = draw(
    doc,
    `<div data-name="F" style="width: 600px; font-family: Inter, sans-serif">
    <h1 data-name="H" style="color: #2563EB; border-radius: 8px">Title</h1>
    <p data-name="P" style="color: rgb(37, 99, 235); background: #fff">Body text</p>
    <svg data-name="Icon" fill="#2563eb" viewBox="0 0 1 1"></svg></div>`,
    {},
    "t",
  );
  const id = (n: string) => named.find((x) => x.name === n)!.id;
  assert.throws(() => editLayers(doc, [{ id: id("H"), text: "x" }, { id: "missing" }], "t"), /Unknown ids: #missing. Nothing was changed/);
  assert.match(outline(doc), /“Title”/, "nothing changed after a failed check");
  const r = editLayers(
    doc,
    [
      { id: id("H"), text: "New title", style: { "font-size": "40px" }, name: "Heading" },
      { id: id("P"), visible: false, attrs: { title: "hint" } },
      { id: f, width: 390, x: 100 },
      { id: id("P"), parent: f, index: 0 },
    ],
    "t",
  );
  assert.equal(r.changed.length, 4);
  assert.equal(layerName(doc, id("H")), "Heading");
  assert.equal(frameInfo(doc, f).width, 390);
  assert.equal(frameInfo(doc, f).x, 100);
  assert.equal(childrenOf(getNode(doc, f)!)!.get(0), id("P"));
  assert.match(outline(doc), /p "P" #\w+ hidden/);

  const n = swapStyles(doc, { colors: { "#2563eb": "var(--brand)" }, fonts: { Inter: "Fraunces" }, radii: { "*": "999px" } }, "t");
  assert.equal(n, 5); // two text colors, the icon fill, the radius, the font
  assert.equal(String((getNode(doc, id("P"))!.get("style") as Y.Map<string>).get("color")), "var(--brand)", "rgb() spelling matches too");
  assert.equal(String((getNode(doc, id("Icon"))!.get("attrs") as Y.Map<string>).get("fill")), "var(--brand)", "SVG paint attributes too");
  assert.equal(String((getNode(doc, f)!.get("style") as Y.Map<string>).get("font-family")), "Fraunces, sans-serif");

  assert.deepEqual(
    searchLayers(doc, { query: "body" }).hits.map((h) => h.id),
    [id("P")],
  );
  assert.equal(searchLayers(doc, { kind: "icon" }).hits[0].id, id("Icon"));
  assert.equal(searchLayers(doc, { style: { property: "border-radius", value: "999px" } }).total, 1);
  assert.equal(searchLayers(doc, { style: { property: "color", value: "var(--brand)" } }).total, 2); // the two text colors (the icon's fill is an attribute)
});

test("tokens: modes are [data-theme] blocks; brief keeps unchanged text", () => {
  const doc = new Y.Doc();
  setTokensCss(doc, ":root {\n  --bg: #fff;\n  --fg: #111;\n}\n", "t");
  setToken(doc, "--bg", "#000", "t", "dark");
  setToken(doc, "--fg", "#eee", "t", "dark");
  setToken(doc, "--bg", "#0a0a0a", "t", "dark");
  assert.match(tokensCss(doc), /\[data-theme="dark"\] \{\n {2}--bg: #0a0a0a;\n {2}--fg: #eee;\n\}/);
  const m = parseTokenModes(tokensCss(doc));
  assert.deepEqual(m.modes, ["dark"]);
  assert.deepEqual(
    m.tokens.find((t) => t.name === "--bg"),
    { name: "--bg", kind: "color", value: "#fff", modes: { dark: "#0a0a0a" } },
  );
  deleteToken(doc, "--fg", "t", "dark");
  assert.doesNotMatch(tokensCss(doc), /--fg: #eee/);
  assert.match(tokensCss(doc), /--fg: #111/, "the default value stays");
  assert.throws(() => setToken(doc, "--bg", "red", "t", "dark mode"), /valid mode name/);

  setBrief(doc, "# Brief\nWarm and calm.", "t");
  const text = briefOf(doc);
  let deletes = 0;
  text.observe((e) => (deletes += e.changes.delta.filter((d) => d.delete).reduce((a, d) => a + (d.delete ?? 0), 0)));
  setBrief(doc, "# Brief\nWarm, calm and bold.", "t");
  assert.equal(briefText(doc), "# Brief\nWarm, calm and bold.");
  assert.ok(deletes <= 10, "only the changed part is rewritten, not the whole brief");
});
