import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  type ParsedElement,
  createFrame,
  deleteNodes,
  frameOf,
  framesOf,
  insertHTML,
  loadFrame,
  moveNode,
  nodesOf,
  outline,
  parseHTML,
  parseStyle,
  reader,
  replaceNode,
  serialize,
  serializeStyle,
  setStyles,
  setText,
  splitFrameCss,
  updateFrame,
  setAttributes,
  frameShadowHTML,
  serializeForClipboard,
} from "./index";

test("parseStyle handles semicolons inside url() and quotes", () => {
  const s = parseStyle(`background: url("data:image/png;base64,AAA"); font-family: "A;B", sans-serif; color:red`);
  assert.deepEqual(
    s.map(([p]) => p),
    ["background", "font-family", "color"],
  );
  assert.equal(s[0][1], `url("data:image/png;base64,AAA")`);
});

test("serializeStyle puts shorthands before longhands", () => {
  assert.equal(
    serializeStyle([
      ["padding-top", "0"],
      ["padding", "8px"],
    ]),
    "padding: 8px; padding-top: 0",
  );
  assert.equal(
    serializeStyle([
      ["border-radius", "4px"],
      ["border", "1px solid"],
    ]),
    "border-radius: 4px; border: 1px solid",
  );
});

test("parseHTML strips active content and keeps css", () => {
  const r = parseHTML(`
    <html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Example+Sans"><title>x</title></head>
    <body><style>.a:hover{color:red}</style>
      <div onclick="evil()" data-id="keep1" style="display:flex">Hi <b>there</b></div>
      <script>alert(1)</script><a href="javascript:alert(1)">x</a>
      <svg viewBox="0 0 24 24"><path d="M0 0"/></svg>
    </body></html>`);
  const [div, a, svg] = r.nodes as ParsedElement[];
  assert.equal(div.id, "keep1");
  assert.deepEqual(div.attrs, []);
  assert.equal(a.attrs.length, 0);
  assert.equal(svg.attrs[0][0], "viewBox");
  assert.match(r.css, /@import url\("https:\/\/fonts/);
  assert.match(r.css, /\.a:hover/);
  assert.ok(r.warnings.length >= 2);
});

test("frame round-trips through HTML", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(
    doc,
    {
      name: "Home",
      width: 390,
      html: `<style>@import url('https://fonts.googleapis.com/css2?family=Inter');</style><main data-name="Main" style="display:flex; gap: 8px"><h1 style="font-size:32px">Hello &amp; welcome</h1><img src="a.png" alt=""></main>`,
    },
    "test",
  );
  const html = serialize(reader(doc), f);
  assert.match(html, /data-frame/);
  assert.match(html, /<h1 data-id="\w+" style="font-size: 32px">Hello &amp; welcome<\/h1>/);
  assert.match(html, /<img data-id="\w+" src="a.png" alt>/);

  const doc2 = new Y.Doc();
  loadFrame(doc2, html, { x: 10, y: 20 }, "disk");
  assert.equal(serialize(reader(doc2), f), html, "same ids and output after reload");
  assert.equal(
    splitFrameCss(String(nodesOf(doc).get(f)!.get("css"))).global,
    "@import url('https://fonts.googleapis.com/css2?family=Inter');",
  );
  // Only font stylesheets go to page level; anything else could style the editor itself.
  assert.deepEqual(splitFrameCss("@import url('https://evil.example/x.css'); p{}"), {
    global: "",
    scoped: "@import url('https://evil.example/x.css'); p{}",
  });
});

test("ops: insert, style, text, move, replace, delete", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: `<div data-name="Box" style="padding:4px"></div>` }, "t");
  const box = (nodesOf(doc).get(f)!.get("children") as Y.Array<string>).get(0);
  const {
    ids: [btn],
  } = insertHTML(doc, box, `<button style="padding-top: 2px">Go</button>`, undefined, "t");
  setStyles(doc, [btn], { padding: "8px 12px", color: "white" }, "t");
  assert.match(serialize(reader(doc), btn), /style="padding: 8px 12px; color: white"/);
  setText(doc, btn, "Continue", "t");
  assert.match(serialize(reader(doc), btn), />Continue</);
  moveNode(doc, btn, f, 0, "t");
  assert.equal(frameOf(doc, btn), f);
  replaceNode(doc, btn, `<a href="#" style="color:red">Link</a>`, "t");
  assert.match(serialize(reader(doc), btn), new RegExp(`^<a data-id="${btn}"`));
  deleteNodes(doc, [box], "t");
  assert.match(outline(doc), /frame "A"/);
  updateFrame(doc, f, { x: 500, width: 800, name: "B" }, "t");
  assert.match(outline(doc), /frame "B" #\w+ 800×auto at \(500, 0\)/);
  deleteNodes(doc, [f], "t");
  assert.equal(framesOf(doc).length, 0);
  assert.equal(nodesOf(doc).size, 0);
});

test("ops: paste, group, ungroup, insertion-point moves, tags", async () => {
  const { pasteHTML, serializeForClipboard, groupNodes, ungroupNode, moveNodes, setTag, childrenOf, getNode } = await import("./index");
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: `<p>a</p><p>b</p><p>c</p>` }, "t");
  const kids = () => childrenOf(getNode(doc, f)!)!.toArray();
  const [a, b, c] = kids();

  // drag "a" into the gap after "b" (insertion point 2) → b, a, c
  moveNodes(doc, [a], f, 2, "t", { insertionPoint: true });
  assert.deepEqual(kids(), [b, a, c]);

  // copy + paste creates fresh ids after the original
  const html = serializeForClipboard(doc, [c]);
  const {
    ids: [c2],
  } = pasteHTML(doc, html, { parentId: f, index: 3 }, "t");
  assert.notEqual(c2, c);
  assert.equal(kids().length, 4);

  // copying a frame pastes a new frame with its css
  const {
    ids: [f2],
  } = pasteHTML(doc, serializeForClipboard(doc, [f]), null, "t");
  assert.equal(framesOf(doc).length, 2);
  assert.notEqual(f2, f);

  const {
    ids: [g],
  } = groupNodes(doc, [a, b], { name: "Group", style: { display: "flex" } }, {}, "t");
  assert.deepEqual(kids()[0], g);
  assert.deepEqual(childrenOf(getNode(doc, g)!)!.toArray(), [b, a]);
  ungroupNode(doc, g, {}, "t");
  assert.deepEqual(kids().slice(0, 2), [b, a]);
  assert.equal(getNode(doc, g), undefined);

  setTag(doc, b, "h2", "t");
  assert.match(serialize(reader(doc), b), /^<h2 /);
  assert.throws(() => setTag(doc, b, "script", "t"));
});

test("output never carries script: odd attribute names, handlers, blocked tags, </style> in CSS", () => {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: `<div data-name="Box">x</div>` }, "t");
  const box = (nodesOf(doc).get(f)!.get("children") as Y.Array<string>).get(0);
  const r = setAttributesFor(doc, box);
  assert.ok(r.warnings.length >= 2, "unsafe names are refused by the operation");
  // Someone with edit access can bypass operations with raw sync updates: serialize must still refuse.
  const attrs = nodesOf(doc).get(box)!.get("attrs") as Y.Map<string>;
  doc.transact(() => {
    attrs.set("x onerror", "alert(1)");
    attrs.set("onclick", "alert(1)");
    attrs.set("href", "javascript:alert(1)");
    nodesOf(doc).get(box)!.set("tag", "script");
    nodesOf(doc).get(f)!.set("css", "p{} </style><img src=x onerror=alert(1)>");
  });
  const html = frameShadowHTML(doc, f);
  assert.doesNotMatch(html, /onerror="|onclick|javascript:|<script|<\/style><img/);
  assert.doesNotMatch(serializeForClipboard(doc, [f]), /<\/style><img/);
});

function setAttributesFor(doc: Y.Doc, id: string) {
  return setAttributes(doc, id, { "x onerror": "alert(1)", onclick: "alert(1)", "data-ok": "yes" }, "t");
}
