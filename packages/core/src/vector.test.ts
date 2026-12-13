import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  bezierAt,
  createFrame,
  childrenOf,
  ellipsePath,
  frameShadowHTML,
  getNode,
  nearestOnPath,
  parsePath,
  pathBounds,
  polygonPath,
  readVector,
  regenerateShape,
  removeNodes,
  segmentsOf,
  serializePath,
  splitSegment,
  starPath,
  toVector,
  toggleSmooth,
  vectorHTML,
  attrsOf,
  styleOf,
} from "./index";

test("path data round-trips: lines, curves, closed paths", () => {
  const d = "M0 0L100 0C120 20 120 80 100 100L0 100Z";
  const p = parsePath(d);
  assert.equal(p.length, 1);
  assert.equal(p[0].closed, true);
  assert.equal(p[0].nodes.length, 4);
  assert.equal(serializePath(p), d);
});

test("every SVG command parses: relative, H/V, S, Q/T, arcs", () => {
  const p = parsePath("m10 10 h20 v20 h-20 z M50 50 q10 -20 20 0 t20 0 s10 10 20 0 A10 10 0 0 1 120 50");
  assert.equal(p.length, 2);
  assert.deepEqual(
    p[0].nodes.map((n) => [n.x, n.y]),
    [
      [10, 10],
      [30, 10],
      [30, 30],
      [10, 30],
    ],
  );
  const last = p[1].nodes.at(-1)!;
  assert.ok(Math.abs(last.x - 120) < 1e-6 && Math.abs(last.y - 50) < 1e-6);
  // Quadratics became cubics with handles.
  assert.ok(p[1].nodes[0].out && p[1].nodes[1].in);
});

test("bounds follow the curve, not its control points", () => {
  const p = parsePath("M0 0C0 100 100 100 100 0");
  const b = pathBounds(p)!;
  assert.equal(b.minY, 0);
  assert.ok(Math.abs(b.maxY - 75) < 1e-6, `curve peaks at 75, not 100 (${b.maxY})`);
});

test("splitting a segment keeps the shape exactly", () => {
  const p = parsePath("M0 0C0 100 100 100 100 0");
  const before = bezierAt(segmentsOf(p[0])[0], 0.3);
  const { path, index } = splitSegment(p, 0, 0, 0.5);
  assert.equal(index, 1);
  assert.equal(path[0].nodes.length, 3);
  // The point at t=0.3 of the old curve is at t=0.6 of the first half.
  const after = bezierAt(segmentsOf(path[0])[0], 0.6);
  assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6);
  assert.equal(path[0].nodes[1].mode, "smooth");
});

test("nearest point, remove nodes, toggle smooth", () => {
  const p = parsePath("M0 0L100 0L100 100Z");
  const hit = nearestOnPath(p, { x: 50, y: 4 })!;
  assert.equal(hit.ni, 0);
  assert.ok(Math.abs(hit.t - 0.5) < 0.01 && Math.abs(hit.d - 4) < 0.01);
  assert.equal(removeNodes(p, [{ si: 0, ni: 1 }])[0].nodes.length, 2);
  assert.equal(removeNodes(p, [{ si: 0, ni: 1 }])[0].closed, false, "a two-point path can't stay closed");
  const smooth = toggleSmooth(p, 0, 1);
  assert.ok(smooth[0].nodes[1].in && smooth[0].nodes[1].out);
  assert.equal(smooth[0].nodes[1].mode, "mirror");
  assert.ok(!toggleSmooth(smooth, 0, 1)[0].nodes[1].in, "and back to a corner");
});

test("polygons and stars fill their box", () => {
  const tri = pathBounds(polygonPath(100, 80, 3))!;
  assert.deepEqual([tri.minX, tri.minY, tri.maxX, tri.maxY].map(Math.round), [0, 0, 100, 80]);
  assert.equal(starPath(100, 100, 5, 0.4)[0].nodes.length, 10);
  const e = pathBounds(ellipsePath(200, 100))!;
  assert.deepEqual([e.minX, e.minY, e.maxX, e.maxY].map(Math.round), [0, 0, 200, 100]);
});

test("vector layers: generated shapes, regeneration, converting a rectangle", () => {
  const doc = new Y.Doc();
  const html = `${vectorHTML({
    kind: "star",
    d: serializePath(starPath(100, 100, 5, 0.4)),
    w: 100,
    h: 100,
    x: 10,
    y: 10,
    attrs: { "data-points": "5", "data-ratio": "0.4" },
  })}<div data-name="Rectangle" style="width: 80px; height: 40px; background: #ff0000; border-radius: 8px"></div>`;
  const { ids } = createFrame(doc, { name: "F", width: 400, html }, "t");
  const [star, rect] = childrenOf(getNode(doc, ids[0])!)!.toArray();
  attrsOf(getNode(doc, star)!)!.set("data-points", "7");
  regenerateShape(doc, star, "t");
  assert.equal(parsePath(readVector(doc, star)!.d)[0].nodes.length, 14);
  assert.match(frameShadowHTML(doc, ids[0]), /viewBox="0 0 100 100" preserveAspectRatio="none"/);
  assert.equal(toVector(doc, rect, { w: 80, h: 40 }, "t"), true);
  const style = styleOf(getNode(doc, rect)!)!;
  assert.equal(style.get("fill"), "#ff0000");
  assert.equal(style.has("background"), false);
  assert.equal(parsePath(readVector(doc, rect)!.d)[0].nodes.length, 8, "rounded corners: two points each");
});
