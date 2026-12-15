import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  canvasOverrideCss,
  clearOverrides,
  createFrame,
  editLayers,
  exportCode,
  exportFramePage,
  frameShadowHTML,
  frameStyleText,
  lineEnds,
  lineGeometry,
  lineHTML,
  overrideKeys,
  overrideOf,
  reader,
  setOverrides,
  updateLine,
  getNode,
  attrsOf,
  isOverrideAttr,
  joinOverrideKey,
  overrideLabel,
  splitOverrideKey,
  styleOf,
  childrenOf,
} from "./index";

const O = "test";
function setup() {
  const doc = new Y.Doc();
  const { ids } = createFrame(
    doc,
    {
      name: "Page",
      width: 1200,
      html: `<div data-name="Row" style="display: flex; gap: 24px" data-style-phone="flex-direction: column"><a data-name="Buy" style="background: #2563eb">Buy</a></div>`,
    },
    O,
  );
  const frame = ids[0];
  const row = childrenOf(getNode(doc, frame)!)!.get(0);
  const buy = childrenOf(getNode(doc, row)!)!.get(0);
  return { doc, frame, row, buy };
}

test("overrides are data-style-* attributes, merged like styles", () => {
  const { doc, row, buy } = setup();
  assert.deepEqual([...overrideOf(doc, row, "phone")], [["flex-direction", "column"]]);
  setOverrides(doc, [row], "phone", { gap: "12px" }, O);
  assert.equal(attrsOf(getNode(doc, row)!)!.get("data-style-phone"), "flex-direction: column; gap: 12px");
  setOverrides(doc, [buy], "hover", { background: "#1d4ed8" }, O);
  assert.deepEqual(overrideKeys(doc, buy), ["hover"]);
  // Removing the last property removes the attribute.
  setOverrides(doc, [buy], "hover", { background: null }, O);
  assert.equal(attrsOf(getNode(doc, buy)!)!.has("data-style-hover"), false);
  clearOverrides(doc, [row], "phone", O);
  assert.deepEqual(overrideKeys(doc, row), []);
});

test("on the canvas: !important rules by data-id, breakpoints as container queries, states only when shown", () => {
  const { doc, frame, row, buy } = setup();
  setOverrides(doc, [row], "tablet", { gap: "16px" }, O);
  setOverrides(doc, [buy], "hover", { background: "#1d4ed8" }, O);
  const css = canvasOverrideCss(reader(doc), frame);
  assert.ok(css.indexOf("max-width: 1023px") < css.indexOf("max-width: 767px"), "tablet before phone, so phone wins");
  assert.match(css, new RegExp(`\\[data-id="${row}"\\] \\{\\s*flex-direction: column !important;`));
  assert.match(css, new RegExp(`\\[data-id="${buy}"\\]\\[data-show-state="hover"\\] \\{\\s*background: #1d4ed8 !important;`));
  // A fixed-width frame runs width media queries as container queries.
  assert.match(frameStyleText(doc, frame), /@container design-frame \(max-width: 767px\)/);
  // Drawn at a breakpoint's width: the container and the frame take that width.
  const narrow = frameStyleText(doc, frame, { width: 390 });
  assert.match(narrow, /:host \{ container: design-frame \/ inline-size; width: 390px; \}/);
  assert.match(narrow, /\[data-frame\] \{ width: 390px !important;/);
  assert.match(frameShadowHTML(doc, frame), /data-style-phone="flex-direction: column"/);
});

test("exports: a class per layer, real @media and :hover, no data-style attributes", () => {
  const { doc, frame, buy } = setup();
  setOverrides(doc, [buy], "hover", { background: "#1d4ed8" }, O);
  setOverrides(doc, [buy], "focus", { outline: "2px solid #1d4ed8" }, O);
  const classes = exportCode(doc, frame, "classes", "");
  assert.doesNotMatch(classes.html, /data-style-/);
  assert.match(classes.html, /<div class="row">/);
  assert.match(classes.css, /\.row \{\s*display: flex;\s*gap: 24px;\s*\}/);
  assert.match(classes.css, /@media \(max-width: 767px\) \{\s*\.row \{\s*flex-direction: column;\s*\}\s*\}/);
  assert.match(classes.css, /\.buy:hover \{\s*background: #1d4ed8;\s*\}/);
  assert.match(classes.css, /\.buy:focus-visible \{\s*outline: 2px solid #1d4ed8;\s*\}/);
  // Inline code keeps the inline styles; the overrides beat them with !important.
  const inline = exportCode(doc, frame, "inline", "");
  assert.match(inline.html, /<a class="buy" style="background: #2563eb">/);
  assert.match(inline.css, /\.buy:hover \{\s*background: #1d4ed8 !important;/);
  // Pages (preview, hosted, download).
  const page = exportFramePage(doc, frame, { tokens: "" });
  assert.match(page, /@media \(max-width: 767px\)/);
  assert.match(page, /\.buy:hover/);
  assert.doesNotMatch(page, /data-style-/);
});

test("edit's at sets breakpoint and state styles", () => {
  const { doc, buy } = setup();
  editLayers(doc, [{ id: buy, at: { phone: { width: "100%" }, active: { background: "#1e40af" }, "phone-hover": { color: "#fff" } } }], O);
  assert.equal(attrsOf(getNode(doc, buy)!)!.get("data-style-phone"), "width: 100%");
  assert.equal(attrsOf(getNode(doc, buy)!)!.get("data-style-active"), "background: #1e40af");
  assert.equal(attrsOf(getNode(doc, buy)!)!.get("data-style-phone-hover"), "color: #fff");
});

test("a state at a size: keys, labels, and rules inside the size's @media after the plain state", () => {
  assert.deepEqual(splitOverrideKey("phone-hover"), { breakpoint: "phone", state: "hover" });
  assert.deepEqual(splitOverrideKey("hover"), { breakpoint: null, state: "hover" });
  assert.deepEqual(splitOverrideKey("tablet"), { breakpoint: "tablet", state: null });
  assert.equal(joinOverrideKey("tablet", "focus"), "tablet-focus");
  assert.equal(joinOverrideKey(null, null), null);
  assert.equal(overrideLabel("phone-active"), "Phone · Pressed");
  assert.ok(isOverrideAttr("data-style-phone-hover") && !isOverrideAttr("data-style-hover-phone"));

  const { doc, frame, buy } = setup();
  setOverrides(doc, [buy], "hover", { background: "#1d4ed8" }, O);
  setOverrides(doc, [buy], "phone-hover", { background: "#1e40af" }, O);
  assert.deepEqual(overrideKeys(doc, buy), ["hover", "phone-hover"]);
  const canvas = canvasOverrideCss(reader(doc), frame);
  const combo = new RegExp(
    `@media \\(max-width: 767px\\) \\{\\s*\\[data-id="${buy}"\\]\\[data-show-state="hover"\\] \\{\\s*background: #1e40af !important;`,
  );
  assert.match(canvas, combo);
  assert.ok(canvas.indexOf("#1d4ed8") < canvas.indexOf("#1e40af"), "the phone hover comes after the plain hover, so it wins on phones");
  const classes = exportCode(doc, frame, "classes", "");
  assert.match(classes.css, /@media \(max-width: 767px\) \{\s*\.buy:hover \{\s*background: #1e40af;\s*\}\s*\}/);
  assert.ok(classes.css.indexOf("#1d4ed8") < classes.css.indexOf("#1e40af"));
});

test("lines: geometry round-trips, arrowheads follow the weight", () => {
  const g = lineGeometry({ x: 10, y: 20 }, { x: 110, y: 120 }, 2);
  assert.deepEqual(g, { left: "10px", top: "19px", width: "141.42px", height: "2px", rotate: "45deg" });
  const ends = lineEnds(10, 19, 141.42, 2, 45);
  assert.ok(Math.abs(ends.b.x - 110) < 0.01 && Math.abs(ends.b.y - 120) < 0.01);

  const doc = new Y.Doc();
  const { ids } = createFrame(
    doc,
    { name: "F", width: 400, html: lineHTML({ heads: "end", a: { x: 0, y: 50 }, b: { x: 200, y: 50 } }) },
    O,
  );
  const line = childrenOf(getNode(doc, ids[0])!)!.get(0);
  assert.equal(attrsOf(getNode(doc, line)!)!.get("data-shape"), "line");
  updateLine(doc, line, { strokeWidth: 4, heads: "both" }, O);
  const style = styleOf(getNode(doc, line)!)!;
  assert.equal(style.get("stroke-width"), "4px");
  assert.equal(style.get("height"), "4px");
  assert.equal(style.get("top"), "48px", "the box grows around the line's middle");
  const html = frameShadowHTML(doc, ids[0]);
  assert.equal((html.match(/<polyline/g) ?? []).length, 2);
  assert.match(html, /points="-16,-10 0,0 -16,10"/);
  // Lines' editor attributes don't reach exported code.
  assert.doesNotMatch(exportCode(doc, ids[0], "inline", "").html, /data-shape|data-heads/);
});
