import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  attrsOf,
  draw,
  frameShadowHTML,
  getNode,
  outline,
  pasteHTML,
  referencesTo,
  searchLayers,
  serializeForClipboard,
  styleOf,
} from "./index";

const mango = (id: string) => `<svg data-name="Mango" viewBox="0 0 10 10" width="40" height="40">
  <defs>
    <clipPath id="${id}"><rect width="10" height="5"/></clipPath>
    <linearGradient id="${id}-g"><stop offset="0" stop-color="#fb923c"/></linearGradient>
  </defs>
  <style>.peel { fill: url('#${id}-g') }</style>
  <g clip-path="url(#${id})"><path data-name="Skin" fill="url(#${id}-g)" style="stroke: url(&quot;#${id}-g&quot;)" d="M0 0h10v10z"/></g>
  <use href="#${id}" />
</svg>`;

const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);

test("duplicating an SVG gives the copy its own ids, and its references follow", () => {
  const doc = new Y.Doc();
  const r = draw(doc, `<div data-name="F" style="width: 200px">${mango("m1")}</div>`, {}, "t");
  const frame = r.roots[0];
  const svg = r.named.find((n) => n.name === "Mango")!.id;
  const copy = pasteHTML(doc, serializeForClipboard(doc, [svg]), { parentId: frame }, "t");
  assert.match(copy.warnings.join(" "), /#m1 → #m1-2, #m1-g → #m1-g-2/);

  const html = frameShadowHTML(doc, frame);
  assert.deepEqual(ids(html).sort(), ["m1", "m1-2", "m1-g", "m1-g-2"]);
  // The copy points at its own defs, everywhere: attributes, inline styles, <style>, href.
  const second = html.slice(html.lastIndexOf("<svg"));
  assert.match(second, /clip-path="url\(#m1-2\)"/);
  assert.match(second, /fill="url\(#m1-g-2\)"/);
  assert.match(second, /url\('#m1-g-2'\)/);
  assert.match(second, /href="#m1-2"/);
  assert.doesNotMatch(second, /#m1\)|#m1-g\)|#m1"/);
  // The original is untouched.
  const skin = r.named.find((n) => n.name === "Skin")!.id;
  assert.equal(attrsOf(getNode(doc, skin)!)!.get("fill"), "url(#m1-g)");
  assert.match(styleOf(getNode(doc, skin)!)!.get("stroke")!, /#m1-g"/);
});

test("draw and data-copy don't reuse ids either, and two SVGs drawn together get apart", () => {
  const doc = new Y.Doc();
  const a = draw(doc, `<div data-name="A" style="width: 200px">${mango("m1")}</div>`, {}, "t");
  const b = draw(doc, `<div data-name="B" style="width: 200px">${mango("m1")}${mango("m1")}</div>`, {}, "t");
  assert.deepEqual(ids(frameShadowHTML(doc, b.roots[0])).sort(), ["m1-2", "m1-3", "m1-g-2", "m1-g-3"]);
  const svg = a.named.find((n) => n.name === "Mango")!.id;
  const c = draw(doc, `<div data-name="C" style="width: 200px"><div data-copy="${svg}"></div></div>`, {}, "t");
  assert.deepEqual(ids(frameShadowHTML(doc, c.roots[0])).sort(), ["m1-4", "m1-g-4"]);
  assert.match(c.warnings.join(" "), /#m1 → #m1-4/);
  // Drawing ids nobody uses leaves them (and says nothing).
  const d = draw(doc, `<div data-name="D" style="width: 200px">${mango("fresh")}</div>`, {}, "t");
  assert.deepEqual(ids(frameShadowHTML(doc, d.roots[0])).sort(), ["fresh", "fresh-g"]);
  assert.equal(d.warnings.length, 0);
});

test("what references an id", () => {
  const doc = new Y.Doc();
  const r = draw(doc, `<div data-name="F" style="width: 200px">${mango("m1")}</div>`, {}, "t");
  const refs = referencesTo(doc, "m1").map((id) => String(getNode(doc, id)!.get("tag")));
  assert.deepEqual(refs.sort(), ["g", "use"]);
  assert.equal(referencesTo(doc, "m1-g").length, 1, "the path (fill and stroke); <style> text isn't a layer reference");
  assert.ok(r.roots.length);
});

test("search finds SVG parts by attribute and by what they point at; outline pairs them", () => {
  const doc = new Y.Doc();
  const r = draw(doc, `<div data-name="F" style="width: 200px">${mango("cue-m1")}<a href="#top">Top</a></div>`, {}, "t");
  const clip = searchLayers(doc, { attr: { name: "id", value: "cue-m1" } });
  assert.deepEqual(
    clip.hits.map((h) => [h.tag.toLowerCase(), h.match]),
    [
      ["clippath", 'id="cue-m1"'],
      ["lineargradient", 'id="cue-m1-g"'],
    ],
  );
  const users = searchLayers(doc, { references: "#cue-m1" });
  assert.deepEqual(
    users.hits.map((h) => [h.tag, h.match]),
    [
      ["g", 'clip-path="url(#cue-m1)"'],
      ["use", 'href="#cue-m1"'],
    ],
  );
  assert.ok(
    searchLayers(doc, { query: "cue-m1-g" }).hits.some((h) => h.tag.toLowerCase() === "lineargradient"),
    "words match an element's id attribute too",
  );
  const o = outline(doc, r.roots[0]);
  assert.match(o, /clipPath #\w+ id="cue-m1"/i);
  assert.match(o, /g #\w+ uses #cue-m1\b/);
  assert.match(o, /path "Skin" #\w+ uses #cue-m1-g/);
  assert.doesNotMatch(o, /uses #top/, "a page link isn't an SVG reference");
});

test("a symbol drawn in one SVG and used from another follows its rename", () => {
  const doc = new Y.Doc();
  draw(doc, `<div data-name="Old" style="width: 100px"><svg><symbol id="fruit"></symbol></svg></div>`, {}, "t");
  const r = draw(
    doc,
    `<div data-name="New" style="width: 100px"><svg><defs><symbol id="fruit"><circle r="4"/></symbol></defs></svg><svg><use href="#fruit"/></svg></div>`,
    {},
    "t",
  );
  const html = frameShadowHTML(doc, r.roots[0]);
  assert.match(html, /<symbol[^>]* id="fruit-2"/);
  assert.match(html, /<use[^>]* href="#fruit-2"/);
});
