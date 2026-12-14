import { before, test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { loadGeometry } from "./geometry/node";
import {
  attrsOf,
  booleanLayers,
  buildShapes,
  childrenOf,
  divideLayers,
  draw,
  exportFramePage,
  flattenLayers,
  frameShadowHTML,
  getNode,
  layerFaces,
  layerShape,
  maskLayers,
  outlineStroke,
  parsePath,
  pointInShape,
  serializePath,
  pathBounds,
  readVector,
  releaseMask,
  setAttributes,
  setStyles,
  styleOf,
  ungroupBoolean,
  watchGenerated,
  writeVector,
  deleteNodes,
  type Bounds,
} from "./index";

before(async () => {
  await loadGeometry();
});

const named = (r: { named: { name: string; id: string }[] }, name: string) => r.named.find((n) => n.name === name)!.id;
const st = (doc: Y.Doc, id: string, k: string) => styleOf(getNode(doc, id)!)!.get(k);
const at = (doc: Y.Doc, id: string, k: string) => attrsOf(getNode(doc, id)!)!.get(k);
const kids = (doc: Y.Doc, id: string) => childrenOf(getNode(doc, id)!)!.toArray();
const resultOf = (doc: Y.Doc, id: string) => {
  const svg = kids(doc, id).find((c) => attrsOf(getNode(doc, c)!)?.has("data-result"))!;
  const path = kids(doc, svg)[0];
  return { svg, path, d: at(doc, path, "d")!, viewBox: at(doc, svg, "viewBox")! };
};
const near = (a: number, b: number, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const boundsOf = (d: string) => pathBounds(parsePath(d)) as Bounds;
const layerShapeOf = (doc: Y.Doc, id: string) => layerShape(doc, id, { w: 400, h: 300 })!.path;

function setup(inner: string) {
  const doc = new Y.Doc();
  watchGenerated(doc);
  const r = draw(doc, `<div data-name="F" style="position: relative; width: 400px; height: 300px">${inner}</div>`, {}, "t");
  return { doc, r, frame: r.roots[0] };
}

const rect = (name: string, x: number, y: number, w: number, h: number, extra = "") =>
  `<div data-name="${name}" style="position: absolute; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; background: #f00${extra ? `; ${extra}` : ""}"></div>`;

test("subtract makes a live boolean group: the box hugs the result and the shapes stay inside", () => {
  const { doc, r, frame } = setup(rect("A", 40, 40, 100, 100) + rect("B", 90, 90, 100, 100, "background: #00f"));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "subtract", "t");
  assert.equal(at(doc, g, "data-shape"), "boolean");
  assert.equal(at(doc, g, "data-op"), "subtract");
  assert.equal(at(doc, g, "data-name"), "Subtract");
  // Subtract takes the bottom layer's paint.
  assert.equal(st(doc, g, "fill"), "#f00");
  // A minus the corner B covers: still A's box.
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "top"), st(doc, g, "width"), st(doc, g, "height")], ["40px", "40px", "100px", "100px"]);
  const res = resultOf(doc, g);
  assert.equal(res.viewBox, "0 0 100 100");
  const b = boundsOf(res.d);
  near(b.minX, 0);
  near(b.maxX, 100);
  // The shapes are inside, placed relative to the group.
  assert.deepEqual(kids(doc, g).slice(1), [named(r, "A"), named(r, "B")]);
  assert.equal(st(doc, named(r, "B"), "left"), "50px");
  // Exports draw the result, not the shapes it's made of.
  const page = exportFramePage(doc, frame, { tokens: "" });
  assert.match(page, /<svg[^>]*viewBox="0 0 100 100"/);
  assert.doesNotMatch(page, /background: #00f/);
  // The canvas hides the shapes.
  assert.match(frameShadowHTML(doc, frame), /\[data-shape="boolean"\] > :not\(\[data-result\]\)/);
});

test("editing a shape inside recomputes the group in the same undo step", () => {
  const { doc, r } = setup(rect("A", 0, 0, 100, 100) + rect("B", 50, 0, 100, 100));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  assert.equal(st(doc, g, "width"), "150px");
  const um = new Y.UndoManager(doc.getMap("nodes"), { trackedOrigins: new Set(["u"]) });
  setStyles(doc, [named(r, "B")], { left: "100px" }, "u");
  assert.equal(st(doc, g, "width"), "200px");
  near(boundsOf(resultOf(doc, g).d).maxX, 200);
  um.undo();
  assert.equal(st(doc, g, "width"), "150px");
  near(boundsOf(resultOf(doc, g).d).maxX, 150);
});

test("moving a shape past the group's corner moves the group, not the result", () => {
  const { doc, r } = setup(rect("A", 100, 100, 50, 50) + rect("B", 120, 120, 50, 50));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "top")], ["100px", "100px"]);
  // Drag A up-left by 30 (inside the group's coordinates).
  setStyles(doc, [named(r, "A")], { left: "-30px", top: "-30px" }, "u");
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "top")], ["70px", "70px"]);
  assert.equal(st(doc, named(r, "A"), "left"), "0px");
  assert.equal(st(doc, named(r, "B"), "left"), "50px");
});

test("a turned group stays put when its result changes size", () => {
  const { doc, r } = setup(rect("A", 100, 100, 100, 100) + rect("B", 150, 100, 100, 100));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  setStyles(doc, [g], { rotate: "90deg" }, "u");
  // Where A's top-left corner is on screen: rotated 90° about the group's center (250/2, 50).
  const screen = (gx: number, gy: number) => {
    const L = parseFloat(st(doc, g, "left")!),
      T = parseFloat(st(doc, g, "top")!),
      W = parseFloat(st(doc, g, "width")!),
      H = parseFloat(st(doc, g, "height")!);
    const cx = W / 2,
      cy = H / 2;
    return { x: L + cx - (gy - cy), y: T + cy + (gx - cx) };
  };
  const aBefore = screen(0, 0);
  // Shrink B: the result loses its right part, the box gets narrower.
  setStyles(doc, [named(r, "B")], { width: "60px" }, "u");
  assert.equal(st(doc, g, "width"), "110px");
  const aAfter = screen(parseFloat(st(doc, named(r, "A"), "left")!), parseFloat(st(doc, named(r, "A"), "top")!));
  near(aAfter.x, aBefore.x, 0.02);
  near(aAfter.y, aBefore.y, 0.02);
});

test("resizing a group scales the shapes inside", () => {
  const { doc, r } = setup(rect("A", 0, 0, 100, 100) + rect("B", 50, 50, 100, 100));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "intersect", "t");
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "width")], ["50px", "50px"]);
  setStyles(doc, [g], { width: "100px", height: "100px" }, "u");
  assert.equal(st(doc, g, "width"), "100px");
  near(boundsOf(resultOf(doc, g).d).maxX, 100);
  assert.equal(st(doc, named(r, "A"), "width"), "200px");
});

test("edits from two people to one group merge without stretching its shapes", () => {
  const { doc: a, r } = setup(rect("A", 0, 0, 100, 100) + rect("B", 90, 30, 100, 100));
  const g = booleanLayers(a, [named(r, "A"), named(r, "B")], "union", "t");
  const b = new Y.Doc();
  watchGenerated(b);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  // A moves one shape, B the other, at the same time.
  setStyles(a, [named(r, "A")], { left: "-40px" }, "u");
  setStyles(b, [named(r, "B")], { top: "60px" }, "u");
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  // The next local edit recomputes the group: the shapes keep their sizes.
  setStyles(a, [named(r, "A")], { background: "#00f" }, "u");
  assert.equal(st(a, named(r, "A"), "width"), "100px");
  assert.equal(st(a, named(r, "B"), "width"), "100px");
  assert.equal(st(a, named(r, "B"), "height"), "100px");
  const { viewBox } = resultOf(a, g);
  assert.equal(viewBox, `0 0 ${parseFloat(st(a, g, "width")!)} ${parseFloat(st(a, g, "height")!)}`);
});

test("shapes pinned right, bottom or to the center stay where they are", () => {
  const { doc, r } = setup(
    rect("A", 20, 20, 100, 100) +
      `<div data-name="B" style="position: absolute; right: 20px; bottom: 30px; width: 100px; height: 50px; background: #00f"></div>` +
      `<div data-name="C" style="position: absolute; left: calc(50% - 50px); top: calc(50% + 10px); width: 100px; height: 40px; background: #0f0"></div>`,
  );
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B"), named(r, "C")], "union", "t");
  // A at 20,20; B at 280,220 (400 - 20 - 100, 300 - 30 - 50); C at 150,160.
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "top"), st(doc, g, "width"), st(doc, g, "height")], ["20px", "20px", "360px", "250px"]);
  const b = boundsOf(resultOf(doc, g).d);
  near(b.maxX, 360);
  near(b.maxY, 250);
});

test("a group goes when its last shape does; ungrouping puts the shapes back", () => {
  const { doc, r, frame } = setup(rect("A", 10, 10, 50, 50) + rect("B", 30, 30, 50, 50));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "exclude", "t");
  const back = ungroupBoolean(doc, g, "t");
  assert.deepEqual(back, [named(r, "A"), named(r, "B")]);
  assert.equal(st(doc, named(r, "B"), "left"), "30px");
  assert.ok(!getNode(doc, g));
  const g2 = booleanLayers(doc, back, "union", "t");
  deleteNodes(doc, back, "u");
  assert.ok(!getNode(doc, g2));
  assert.deepEqual(kids(doc, frame), []);
});

test("ungrouping a turned group keeps every shape where it shows", () => {
  const { doc, r } = setup(rect("A", 20, 20, 100, 50) + rect("B", 100, 20, 50, 100));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  setStyles(doc, [g], { rotate: "90deg" }, "u");
  const before = boundsOf(serializePath(layerShapeOf(doc, g)));
  const back = ungroupBoolean(doc, g, "t");
  const after = back.map((id) => boundsOf(serializePath(layerShapeOf(doc, id))));
  const all = {
    minX: Math.min(...after.map((b) => b.minX)),
    minY: Math.min(...after.map((b) => b.minY)),
    maxX: Math.max(...after.map((b) => b.maxX)),
    maxY: Math.max(...after.map((b) => b.maxY)),
  };
  near(all.minX, before.minX, 0.1);
  near(all.minY, before.minY, 0.1);
  near(all.maxX, before.maxX, 0.1);
  near(all.maxY, before.maxY, 0.1);
  assert.equal(st(doc, named(r, "A"), "rotate"), "90deg");
});

test("ungrouping a group in a flex layout puts its shapes back in the layout", () => {
  const doc = new Y.Doc();
  watchGenerated(doc);
  const r = draw(
    doc,
    `<div data-name="F" style="display: flex; gap: 10px; width: 400px; height: 300px"><div data-name="A" style="width: 50px; height: 50px; background: #f00"></div><div data-name="B" style="width: 50px; height: 50px; background: #00f"></div></div>`,
    {},
    "t",
  );
  const rects = {
    [named(r, "A")]: { x: 0, y: 0, w: 50, h: 50 },
    [named(r, "B")]: { x: 30, y: 0, w: 50, h: 50 },
    [r.roots[0]]: { x: 0, y: 0, w: 400, h: 300 },
  };
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t", { rects });
  assert.notEqual(st(doc, g, "position"), "absolute");
  const back = ungroupBoolean(doc, g, "t");
  for (const id of back) assert.equal(st(doc, id, "position"), undefined);
});

test("vectors: rounded corners, offset and simplify are live, and the points stay editable", () => {
  const { doc, r } = setup(
    `<div data-name="V" data-shape="vector" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 100px; fill: #000"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 0L100 0L100 100L0 100Z"></path></svg></div>`,
  );
  const v = named(r, "V");
  const path = () => kids(doc, kids(doc, v)[0])[0];
  setAttributes(doc, v, { "data-radius": "20" }, "u");
  assert.equal(at(doc, path(), "data-source"), "M0 0L100 0L100 100L0 100Z");
  assert.match(at(doc, path(), "d")!, /C/);
  assert.equal(readVector(doc, v)!.d, "M0 0L100 0L100 100L0 100Z");
  // Editing the points edits the source; the drawn path follows.
  writeVector(doc, v, "M0 0L100 0L50 100Z", 100, 100, "u");
  assert.equal(at(doc, path(), "data-source"), "M0 0L100 0L50 100Z");
  assert.equal(parsePath(at(doc, path(), "d")!)[0].nodes.length, 6);
  // Offset grows the outline past the box (like a stroke would).
  setAttributes(doc, v, { "data-radius": null, "data-offset": "10" }, "u");
  const b = boundsOf(at(doc, path(), "d")!);
  near(b.minY, -10, 0.1);
  // Off again: the source is the path.
  setAttributes(doc, v, { "data-offset": null }, "u");
  assert.equal(at(doc, path(), "d"), "M0 0L100 0L50 100Z");
  assert.ok(!attrsOf(getNode(doc, path())!)!.has("data-source"));
});

test("simplify drops points from a dense path", () => {
  const pts = Array.from({ length: 60 }, (_, i) => {
    const t = (i / 59) * Math.PI;
    return `${(100 * i) / 59} ${50 - 40 * Math.sin(t) + (i % 2 ? 0.3 : -0.3)}`;
  });
  const { doc, r } = setup(
    `<div data-name="V" data-shape="vector" style="position: absolute; left: 0; top: 0; width: 100px; height: 100px; fill: none; stroke: #000; stroke-width: 2px"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M${pts.join("L")}"></path></svg></div>`,
  );
  const v = named(r, "V");
  setAttributes(doc, v, { "data-simplify": "60" }, "u");
  const d = at(doc, kids(doc, kids(doc, v)[0])[0], "d")!;
  const n = parsePath(d)[0].nodes.length;
  assert.ok(n < 12, `simplified to ${n} points`);
  const b = boundsOf(d);
  near(b.minX, 0, 0.5);
  near(b.maxX, 100, 0.5);
});

test("flatten bakes a boolean group into one vector with the same outline", () => {
  const { doc, r, frame } = setup(rect("A", 0, 0, 100, 100) + rect("B", 50, 50, 100, 100));
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  const before = boundsOf(resultOf(doc, g).d);
  const v = flattenLayers(doc, [g], "t");
  assert.equal(v, g, "one layer keeps its id");
  assert.equal(at(doc, v, "data-shape"), "vector");
  assert.equal(at(doc, v, "data-name"), "Union");
  const vec = readVector(doc, v)!;
  const b = boundsOf(vec.d);
  near(b.maxX - b.minX, before.maxX - before.minX);
  assert.deepEqual(kids(doc, frame), [v]);
  // Several layers become one vector.
  const r2 = draw(doc, rect("C", 200, 0, 20, 20) + rect("D", 240, 0, 20, 20), { parent: frame }, "t");
  const one = flattenLayers(doc, [named(r2, "C"), named(r2, "D")], "t");
  assert.equal(parsePath(readVector(doc, one)!.d).length, 2);
  assert.equal(st(doc, one, "left"), "200px");
  assert.equal(st(doc, one, "width"), "60px");
});

test("flattening overlapping shapes keeps the overlap filled", () => {
  const { doc, r } = setup(
    rect("A", 0, 0, 100, 100) +
      // A square drawn the other way round.
      `<div data-name="V" data-shape="vector" style="position: absolute; left: 50px; top: 0; width: 100px; height: 100px; fill: #000"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 0L0 100L100 100L100 0Z"></path></svg></div>`,
  );
  const v = flattenLayers(doc, [named(r, "A"), named(r, "V")], "t");
  const d = readVector(doc, v)!.d;
  const rule = (st(doc, v, "fill-rule") as "evenodd" | undefined) ?? "nonzero";
  assert.ok(pointInShape(parsePath(d), { x: 75, y: 50 }, rule), d);
  assert.equal(parsePath(d).length, 1, "one outline");
});

test("outline stroke turns a stroke into a filled shape", () => {
  const { doc, r } = setup(
    `<div data-name="Pen" data-shape="vector" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 1px; fill: none; stroke: #123456; stroke-width: 4px"><svg viewBox="0 0 100 1" preserveAspectRatio="none"><path d="M0 0L100 0"></path></svg></div>` +
      rect("Card", 10, 50, 100, 50, "border: 2px solid #00ff00"),
  );
  const [pen] = outlineStroke(doc, [named(r, "Pen")], "t");
  assert.equal(pen, named(r, "Pen"));
  assert.equal(st(doc, pen, "fill"), "#123456");
  assert.equal(st(doc, pen, "height"), "4px");
  const [ring] = outlineStroke(doc, [named(r, "Card")], "t");
  assert.notEqual(ring, named(r, "Card"));
  assert.equal(st(doc, ring, "fill"), "#00ff00");
  assert.equal(parsePath(readVector(doc, ring)!.d).length, 2, "a ring: outer and inner outline");
  assert.equal(st(doc, named(r, "Card"), "border"), undefined);
});

test("divide cuts overlapping shapes into their regions", () => {
  const { doc, r, frame } = setup(rect("A", 0, 0, 100, 100) + rect("B", 50, 0, 100, 100, "background: #00f"));
  const g = divideLayers(doc, [named(r, "A"), named(r, "B")], "t");
  assert.deepEqual(kids(doc, frame), [g]);
  const pieces = kids(doc, g);
  assert.equal(pieces.length, 3);
  // The overlap belongs to the top shape.
  const mid = pieces.find((p) => st(doc, p, "left") === "50px")!;
  assert.equal(st(doc, mid, "fill"), "#00f");
});

test("divide and the shape builder leave text, pictures and containers alone", () => {
  const { doc, r } = setup(
    rect("A", 0, 0, 100, 100) +
      `<p data-name="T" style="position: absolute; left: 50px; top: 20px; width: 80px; height: 30px; margin: 0">Hi</p>` +
      `<div data-name="Box" style="position: absolute; left: 60px; top: 60px; width: 80px; height: 80px"><div data-name="In" style="width: 10px; height: 10px"></div></div>`,
  );
  assert.throws(() => divideLayers(doc, [named(r, "A"), named(r, "T")], "t"), /text: outline it first/);
  assert.throws(() => buildShapes(doc, [named(r, "A"), named(r, "Box")], [{ x: 70, y: 70 }], "merge", "t"), /holds other layers/);
  assert.ok(getNode(doc, named(r, "In")), "nothing was deleted");
});

test("the shape builder merges and deletes regions", () => {
  const { doc, r, frame } = setup(rect("A", 0, 0, 100, 100) + rect("B", 50, 0, 100, 100, "background: #00f"));
  const ids = [named(r, "A"), named(r, "B")];
  assert.equal(layerFaces(doc, ids).faces.length, 3);
  // Drag from A's own part into the overlap: they merge, painted like where the drag started.
  const out = buildShapes(
    doc,
    ids,
    [
      { x: 25, y: 50 },
      { x: 75, y: 50 },
    ],
    "merge",
    "t",
  );
  assert.ok(out.made);
  assert.equal(st(doc, out.made!, "fill"), "#f00");
  assert.equal(st(doc, out.made!, "width"), "100px");
  // A had nothing else: gone. B keeps its own part.
  assert.ok(!getNode(doc, ids[0]));
  assert.equal(st(doc, ids[1], "left"), "100px");
  assert.equal(st(doc, ids[1], "width"), "50px");
  // Alt-drag deletes.
  const del = buildShapes(doc, out.ids, [{ x: 125, y: 50 }], "delete", "t");
  assert.deepEqual(del.ids, [out.made]);
  assert.deepEqual(kids(doc, frame), [out.made]);
});

test("masks clip what's above to the mask's outline, and release puts things back", () => {
  const { doc, r, frame } = setup(
    rect("Circle", 50, 50, 100, 100, "border-radius: 50%") +
      `<img data-name="Photo" src="https://example.com/a.png" style="position: absolute; left: 0; top: 0; width: 300px; height: 200px">`,
  );
  const g = maskLayers(doc, [named(r, "Circle")], "t");
  assert.equal(at(doc, g, "data-mask"), "alpha");
  assert.deepEqual([st(doc, g, "left"), st(doc, g, "top"), st(doc, g, "width")], ["50px", "50px", "100px"]);
  assert.match(st(doc, g, "clip-path")!, /^path\("M0 50/);
  assert.equal(st(doc, named(r, "Photo"), "left"), "-50px");
  // Exports: the clip carries the mask.
  const page = exportFramePage(doc, frame, { tokens: "" });
  assert.match(page, /clip-path: path/);
  assert.doesNotMatch(page, /border-radius: 50%/);
  // Moving the mask moves the clip.
  setStyles(doc, [named(r, "Circle")], { width: "50px", height: "50px" }, "u");
  assert.match(st(doc, g, "clip-path")!, /^path\("M0 25/);
  const back = releaseMask(doc, g, "t");
  assert.deepEqual(back, [named(r, "Circle"), named(r, "Photo")]);
  assert.equal(st(doc, named(r, "Photo"), "left"), "0px");
});

test("text with an outline combines as its glyphs", () => {
  const { doc, r } = setup(
    rect("Box", 0, 0, 40, 40) +
      `<p data-name="T" data-outline="M0 0L10 0L10 10L0 10Z" data-outline-box="20 10" style="position: absolute; left: 5px; top: 5px; width: 30px; height: 20px">Hi</p>`,
  );
  const g = booleanLayers(doc, [named(r, "Box"), named(r, "T")], "subtract", "t");
  const d = resultOf(doc, g).d;
  // The box with a hole where the glyph is (its outline stretched to the text's box): two outlines.
  assert.equal(parsePath(d).length, 2);
  const hole = boundsOf(serializePath([parsePath(d)[1]]));
  assert.deepEqual([hole.minX, hole.minY, hole.maxX, hole.maxY].map(Math.round), [5, 5, 20, 25]);
});

test("a boolean group drawn as HTML gets its result (the guide's example)", () => {
  const { doc, r, frame } =
    setup(`<div data-name="Ring" data-shape="boolean" data-op="subtract" style="position: absolute; left: 40px; top: 40px; width: 120px; height: 120px; fill: #7c3aed">
    <div data-name="Outer" style="position: absolute; left: 0; top: 0; width: 120px; height: 120px; border-radius: 50%"></div>
    <div data-name="Hole" style="position: absolute; left: 30px; top: 30px; width: 60px; height: 60px; border-radius: 50%"></div>
  </div>`);
  const g = named(r, "Ring");
  const res = resultOf(doc, g);
  assert.equal(parsePath(res.d).length, 2);
  assert.equal(st(doc, g, "width"), "120px");
  assert.equal(kids(doc, g)[0], res.svg, "the result comes first");
  assert.match(exportFramePage(doc, frame, { tokens: "" }), /<path d="M/);
});

test("a mask group drawn as HTML clips, and modifiers on a boolean round its result", () => {
  const { doc, r } = setup(
    `<div data-name="M" data-mask="vector" style="position: absolute; left: 0; top: 0; width: 100px; height: 100px">
    <div data-name="Shape" style="position: absolute; left: 10px; top: 10px; width: 50px; height: 50px"></div>
    <div data-name="Fill" style="position: absolute; left: 0; top: 0; width: 100px; height: 100px; background: red"></div>
  </div>` +
      rect("A", 200, 0, 50, 50) +
      rect("B", 225, 0, 50, 50),
  );
  const m = named(r, "M");
  // Hugs the mask.
  assert.deepEqual([st(doc, m, "left"), st(doc, m, "width")], ["10px", "50px"]);
  assert.match(st(doc, m, "clip-path")!, /^path\("M0 0/);
  assert.equal(st(doc, m, "mask-image"), undefined);
  const g = booleanLayers(doc, [named(r, "A"), named(r, "B")], "union", "t");
  setAttributes(doc, g, { "data-radius": "10" }, "u");
  assert.match(resultOf(doc, g).d, /C/);
  assert.equal(st(doc, g, "width"), "75px");
});
