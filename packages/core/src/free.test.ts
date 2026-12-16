/** Free layers: a text, shape or line on the canvas itself, outside any frame. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  attrsOf,
  createFrame,
  createFree,
  draw,
  frameInfo,
  frameShadowHTML,
  framesOf,
  freeLayers,
  getNode,
  isBoard,
  isFree,
  moveNodes,
  outline,
  parentOf,
  pasteHTML,
  serialize,
  reader,
  styleOf,
} from "./index";

const O = "test";

test("a free layer is a root, not a frame", () => {
  const doc = new Y.Doc();
  const [id] = createFree(doc, { html: `<p data-name="Note" style="font-size: 16px">Hello</p>`, x: 10, y: 20 }, O).ids;
  const n = getNode(doc, id)!;
  assert.ok(isFree(n) && !isBoard(n));
  assert.deepEqual(framesOf(doc).toArray(), [id]);
  assert.equal(parentOf(n), null);
  const info = frameInfo(doc, id);
  assert.equal(info.x, 10);
  assert.equal(info.y, 20);
  // No frame defaults: no name "Frame", no white background, no clipping, no fixed width.
  assert.equal(attrsOf(n)?.get("data-name"), "Note");
  assert.equal(styleOf(n)?.get("background"), undefined);
  assert.equal(styleOf(n)?.get("overflow"), undefined);
  // Saved with its marker, so it loads back as one.
  assert.match(serialize(reader(doc), id), /^<p data-id="\w+" data-frame data-name="Note" data-free style="font-size: 16px">Hello<\/p>/);
  // On the canvas it's as wide as it is, and no breakpoint container.
  const css = frameShadowHTML(doc, id);
  assert.match(css, /:host \{ width: max-content; \}/);
  assert.doesNotMatch(css, /container:/);
  assert.match(outline(doc), /p "Note" #\w+.*on the canvas at \(10, 20\)/);
});

test("free layers go into a frame and back out", () => {
  const doc = new Y.Doc();
  const [frame] = createFrame(doc, { name: "Card", html: "", width: 400, height: 300, x: 0, y: 0 }, O).ids;
  appendFrameCss(doc, frame, ".x { color: red; }");
  const [note] = createFree(doc, { html: `<style>.n { color: blue; }</style><p class="n">Hi</p>`, x: 500, y: 0 }, O).ids;

  moveNodes(doc, [note], frame, undefined, O);
  const n = getNode(doc, note)!;
  assert.ok(!isFree(n) && !attrsOf(n)?.has("data-free"));
  assert.equal(parentOf(n), frame);
  assert.deepEqual(framesOf(doc).toArray(), [frame]);
  assert.match(frameInfo(doc, frame).css, /\.n \{ color: blue; \}/, "its CSS comes along");

  setPlaced(doc, note);
  freeLayers(doc, [{ id: note, x: 700, y: 40 }], undefined, O);
  assert.ok(isFree(getNode(doc, note)));
  assert.equal(parentOf(getNode(doc, note)!), null);
  assert.deepEqual(framesOf(doc).toArray(), [frame, note]);
  assert.equal(frameInfo(doc, note).x, 700);
  assert.equal(styleOf(getNode(doc, note)!)?.get("position"), undefined, "its old placement goes");
  assert.equal(styleOf(getNode(doc, note)!)?.get("left"), undefined);
  assert.match(frameInfo(doc, note).css, /\.x \{ color: red; \}/, "its frame's CSS comes along");

  // A frame still can't go inside a layer.
  const [other] = createFrame(doc, { name: "Other", html: "", x: 0, y: 400 }, O).ids;
  assert.throws(() => moveNodes(doc, [other], frame, undefined, O), /Frames can't be moved/);
});

test("pasting layers with nothing selected puts them on the canvas by themselves", () => {
  const doc = new Y.Doc();
  const one = pasteHTML(doc, `<p>Note</p>`, null, O, { framePosition: { x: 5, y: 6 } }).ids;
  assert.equal(one.length, 1);
  assert.ok(isFree(getNode(doc, one[0])));
  assert.equal(frameInfo(doc, one[0]).x, 5);
  // Several placed freely keep their places relative to each other.
  const two = pasteHTML(
    doc,
    `<div style="position: absolute; left: 100px; top: 50px; width: 10px"></div><div style="position: absolute; left: 130px; top: 90px"></div>`,
    null,
    O,
    { framePosition: { x: 0, y: 0 } },
  ).ids;
  assert.deepEqual(
    two.map((id) => [frameInfo(doc, id).x, frameInfo(doc, id).y]),
    [
      [0, 0],
      [30, 40],
    ],
  );
  assert.equal(styleOf(getNode(doc, two[0])!)?.get("position"), undefined);
  assert.equal(styleOf(getNode(doc, two[0])!)?.get("width"), "10px");
  // Content in flow stays together, in a frame.
  const flow = pasteHTML(doc, `<h1>A</h1><p>B</p>`, null, O).ids;
  assert.equal(flow.length, 1);
  assert.ok(isBoard(getNode(doc, flow[0])));
});

test("the AI draws a free layer with data-free", () => {
  const doc = new Y.Doc();
  const { roots } = draw(
    doc,
    `<p data-free data-name="Note" style="position: absolute; left: 4px; color: #333">Look here</p>`,
    { x: 40, y: 50 },
    O,
  );
  const n = getNode(doc, roots[0])!;
  assert.ok(isFree(n));
  assert.equal(frameInfo(doc, roots[0]).x, 40);
  assert.equal(styleOf(n)?.get("width"), undefined, "no 1440px frame width");
  assert.equal(styleOf(n)?.get("background"), undefined);
  assert.equal(styleOf(n)?.get("position"), undefined);
  assert.equal(styleOf(n)?.get("color"), "#333");
});

function appendFrameCss(doc: Y.Doc, id: string, css: string) {
  getNode(doc, id)!.set("css", css);
}

function setPlaced(doc: Y.Doc, id: string) {
  const s = styleOf(getNode(doc, id)!)!;
  doc.transact(() => {
    s.set("position", "absolute");
    s.set("left", "12px");
  });
}
