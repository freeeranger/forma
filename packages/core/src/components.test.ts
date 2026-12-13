import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  ComponentSync,
  childrenOf,
  createComponent,
  createFrame,
  createInstance,
  deleteNodes,
  detachInstance,
  getNode,
  insertHTML,
  instanceMain,
  isDirectInstance,
  listComponents,
  reader,
  refOf,
  resetInstance,
  serialize,
  setAttributes,
  setStyles,
  setText,
  styleOf,
  groupNodes,
  addVariant,
  attrsOf,
  bindProperty,
  componentProps,
  componentSummary,
  createComponentSet,
  framesOf,
  isFrame,
  listComponentSets,
  parentOf,
  setInstanceProps,
  setVariantValues,
  variantOf,
  variantProps,
  variantsOf,
} from "./index";

const kids = (doc: Y.Doc, id: string) => childrenOf(getNode(doc, id)!)!.toArray();
const style = (doc: Y.Doc, id: string, p: string) => styleOf(getNode(doc, id)!)!.get(p);
const html = (doc: Y.Doc, id: string) => serialize(reader(doc), id, { ids: false, pretty: false });

function setup() {
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(
    doc,
    {
      name: "Page",
      html: `<button data-name="Button" style="padding: 8px; background: blue"><span data-name="Label" style="color: white">Buy</span></button><div data-name="Row" style="display: flex"></div>`,
    },
    "t",
  );
  const [button, row] = kids(doc, f);
  createComponent(doc, button, "t");
  const sync = new ComponentSync(doc);
  const {
    ids: [a],
  } = createInstance(doc, button, row, undefined, "t");
  const {
    ids: [b],
  } = createInstance(doc, button, row, undefined, "t");
  return { doc, f, button, row, a, b, sync, label: kids(doc, button)[0] };
}

test("instances copy the main and point back at it", () => {
  const { doc, button, a, label } = setup();
  assert.equal(instanceMain(doc, a), button);
  assert.ok(isDirectInstance(doc, a));
  assert.equal(refOf(doc, kids(doc, a)[0]), label);
  assert.equal(
    html(doc, a).replace(/data-ref="\w+"/, 'data-ref="L"'),
    `<button data-instance="${button}" data-name="Button" style="padding: 8px; background: blue"><span data-ref="L" data-name="Label" style="color: white">Buy</span></button>`,
  );
  assert.deepEqual(
    listComponents(doc).map((c) => [c.name, c.instances]),
    [["Button", 2]],
  );
});

test("main changes reach instances; overrides survive", () => {
  const { doc, button, a, b, sync, label } = setup();
  const off = sync.track((fn) => fn());
  const aLabel = kids(doc, a)[0];
  const bLabel = kids(doc, b)[0];
  // Override instance a's background and text.
  setStyles(doc, [a], { background: "red" }, "t");
  setText(doc, aLabel, "Sold out", "t");

  setStyles(doc, [button], { background: "green", "border-radius": "99px" }, "t");
  setText(doc, label, "Buy now", "t");
  setStyles(doc, [label], { "font-weight": "600" }, "t");
  off();

  assert.equal(style(doc, a, "background"), "red", "override kept");
  assert.equal(style(doc, b, "background"), "green");
  assert.equal(style(doc, a, "border-radius"), "99px", "non-overridden props still follow");
  assert.equal(style(doc, kids(doc, b)[0], "font-weight"), "600");
  assert.match(html(doc, aLabel), />Sold out</, "text override kept");
  assert.match(html(doc, bLabel), />Buy now</);
});

test("structure changes: added and removed layers propagate", () => {
  const { doc, button, a, sync, label } = setup();
  const off = sync.track((fn) => fn());
  const {
    ids: [icon],
  } = insertHTML(doc, button, `<svg data-name="Icon" viewBox="0 0 24 24"></svg>`, 0, "t");
  assert.equal(kids(doc, a).length, 2);
  assert.equal(refOf(doc, kids(doc, a)[0]), icon);
  deleteNodes(doc, [label], "t");
  assert.deepEqual(
    kids(doc, a).map((k) => refOf(doc, k)),
    [icon],
  );
  setAttributes(doc, icon, { "aria-hidden": "true" }, "t");
  assert.match(html(doc, a), /aria-hidden="true"/);
  off();
});

test("nested instances update through the outer component", () => {
  const { doc, f, button, sync } = setup();
  const off = sync.track((fn) => fn());
  const {
    ids: [card],
  } = insertHTML(doc, f, `<div data-name="Card" style="padding: 16px"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  const {
    ids: [inner],
  } = createInstance(doc, button, card, undefined, "t");
  const {
    ids: [cardCopy],
  } = createInstance(doc, card, f, undefined, "t");
  const nested = kids(doc, cardCopy)[0];
  assert.equal(refOf(doc, nested), inner);
  assert.equal(isDirectInstance(doc, nested), false);
  // Change the button main: inner (in Card main) updates, then the Card instance follows.
  setStyles(doc, [button], { background: "black" }, "t");
  assert.equal(style(doc, inner, "background"), "black");
  assert.equal(style(doc, nested, "background"), "black");
  assert.throws(() => createInstance(doc, card, card, undefined, "t"), /itself/);
  off();
});

test("reset, detach and guard rails", () => {
  const { doc, button, a, row, label } = setup();
  setStyles(doc, [a], { background: "red", position: "absolute", left: "4px" }, "t");
  setText(doc, kids(doc, a)[0], "Other", "t");
  resetInstance(doc, a, "t");
  assert.equal(style(doc, a, "background"), "blue");
  assert.equal(style(doc, a, "left"), "4px", "placement kept");
  assert.match(html(doc, a), />Buy</);
  detachInstance(doc, a, "t");
  assert.equal(instanceMain(doc, a), undefined);
  assert.doesNotMatch(html(doc, a), /data-ref/);
  assert.throws(() => createComponent(doc, label, "t"), /nested/);
  assert.throws(() => createComponent(doc, kids(doc, kids(doc, row)[1])[0], "t"), /inside an instance/);
  assert.throws(() => createInstance(doc, row, row, undefined, "t"), /not a component/);
  void button;
});

test("cycles: can't nest a component in itself through others, and sync never grows the doc", () => {
  const { doc, f, button, sync } = setup();
  const off = sync.track((fn) => fn());
  const {
    ids: [card],
  } = insertHTML(doc, f, `<div data-name="Card"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  createInstance(doc, button, card, undefined, "t");
  assert.throws(() => createInstance(doc, card, button, undefined, "t"), /contain an instance of itself/);
  // Force the cycle with a raw move (like a raw sync update could), then edit: no growth.
  const {
    ids: [cardCopy],
  } = createInstance(doc, card, f, undefined, "t");
  doc.transact(() => {
    const kids = childrenOf(getNode(doc, f)!)!;
    kids.delete(kids.toArray().indexOf(cardCopy), 1);
    childrenOf(getNode(doc, button)!)!.push([cardCopy]);
    getNode(doc, cardCopy)!.set("parent", button);
  }, "t");
  const size = () => [...doc.getMap("nodes").keys()].length;
  setStyles(doc, [button], { color: "red" }, "t");
  const before = size();
  setStyles(doc, [button], { color: "blue" }, "t");
  setStyles(doc, [card], { padding: "2px" }, "t");
  assert.ok(size() <= before + 1, `doc stays the same size (${before} → ${size()})`);
  off();
});

test("regrouping layers in the main keeps instance overrides", () => {
  const { doc, button, a, b, sync, label } = setup();
  const off = sync.track((fn) => fn());
  const aLabel = kids(doc, a)[0];
  setText(doc, aLabel, "Sold out", "t");
  setStyles(doc, [aLabel], { color: "red" }, "t");
  // Wrap the main's label in a group (what Cmd+G does).
  groupNodes(doc, [label], { name: "Group", style: { display: "flex" } }, {}, "t");
  const aGroup = kids(doc, a)[0];
  assert.equal(refOf(doc, aGroup), kids(doc, button)[0]);
  const moved = kids(doc, aGroup)[0];
  assert.equal(moved, aLabel, "the same layer moved into the group");
  assert.match(html(doc, moved), /Sold out/);
  assert.equal(style(doc, moved, "color"), "red");
  assert.match(html(doc, kids(doc, kids(doc, b)[0])[0]), />Buy</, "the other instance follows the main");
  off();
});

test("nested instances: detach keeps them linked, reset is refused, no instances inside instances", () => {
  const { doc, f, button, sync } = setup();
  const off = sync.track((fn) => fn());
  const {
    ids: [card],
  } = insertHTML(doc, f, `<div data-name="Card"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  createInstance(doc, button, card, undefined, "t");
  const {
    ids: [cardCopy],
  } = createInstance(doc, card, f, undefined, "t");
  const nested = kids(doc, cardCopy)[0];
  assert.throws(() => resetInstance(doc, nested, "t"), /part of another instance/);
  assert.throws(() => createInstance(doc, button, cardCopy, undefined, "t"), /inside another instance/);
  detachInstance(doc, cardCopy, "t");
  assert.ok(isDirectInstance(doc, nested), "the nested button is now a direct instance");
  setStyles(doc, [kids(doc, button)[0]], { color: "red" }, "t");
  assert.equal(style(doc, kids(doc, nested)[0], "color"), "red", "and it still follows its main");
  off();
});

// ---------- variants and component properties ----------

function setupSet() {
  const t = setup();
  const { doc, button, label } = t;
  const off = t.sync.track((fn) => fn());
  const {
    ids: [icon],
  } = insertHTML(doc, button, `<svg data-name="Icon" viewBox="0 0 24 24"></svg>`, 0, "t");
  bindProperty(doc, label, "text", "Label", "t");
  bindProperty(doc, icon, "boolean", "Show icon", "t");
  const r = createComponentSet(doc, [button], "t", { name: "Button" });
  setVariantValues(doc, button, { Size: "Small", "Property 1": null }, "t");
  const {
    ids: [large],
  } = addVariant(doc, button, "t", { Size: "Large" });
  setStyles(doc, [large], { padding: "16px" }, "t");
  setStyles(doc, [kids(doc, large)[1]], { "font-size": "20px" }, "t");
  off();
  return { ...t, set: r.set, icon, large };
}

test("variants: a set is a container of mains with data-variant; instances are named after the set", () => {
  const { doc, set, button, large, f, row } = setupSet();
  assert.equal(parentOf(getNode(doc, button)!), set);
  assert.equal(parentOf(getNode(doc, set)!), f);
  assert.match(html(doc, set), /^<div data-name="Button" data-component-set style="[^"]*border: 1px dashed/);
  assert.match(html(doc, button), /^<button data-name="Size=Small" data-component data-variant="Size=Small"/);
  assert.deepEqual(variantOf(doc, large), [["Size", "Large"]]);
  assert.deepEqual(variantProps(doc, set), [{ name: "Size", values: ["Small", "Large"] }]);
  assert.deepEqual(variantsOf(doc, set), [button, large]);
  const {
    ids: [inst],
  } = createInstance(doc, set, row, undefined, "t");
  assert.equal(instanceMain(doc, inst), button, "a set places its default (first) variant");
  assert.equal(attrsOf(getNode(doc, inst)!)!.get("data-name"), "Button");
  assert.equal(attrsOf(getNode(doc, inst)!)!.get("data-variant"), undefined, "variant values stay on the main");
  const [info] = listComponentSets(doc);
  assert.equal(info.variants.length, 2);
  assert.equal(info.instances, 3);
  assert.match(componentSummary(doc, set), /component set \(Size: Small\|Large\)/);
  assert.throws(() => createComponentSet(doc, [large], "t"), /already a variant/);
});

test("variants: switching keeps overrides where layers correspond, and property values", () => {
  const { doc, a, b, large, sync } = setupSet();
  const off = sync.track((fn) => fn());
  const aLabel = kids(doc, a)[1];
  setText(doc, aLabel, "Sold out", "t");
  setStyles(doc, [aLabel], { color: "red" }, "t");
  setStyles(doc, [a], { background: "red", "margin-left": "4px" }, "t");
  setInstanceProps(doc, a, { "Show icon": false }, "t");
  const r = setInstanceProps(doc, a, { Size: "Large" }, "t");
  assert.deepEqual(r.warnings, []);
  assert.equal(instanceMain(doc, a), large);
  assert.equal(style(doc, a, "padding"), "16px", "takes the new variant's styles");
  assert.equal(style(doc, a, "background"), "red", "root override kept");
  assert.equal(style(doc, a, "margin-left"), "4px", "placement kept");
  const label = kids(doc, a)[1];
  assert.equal(refOf(doc, label), kids(doc, large)[1]);
  assert.equal(style(doc, label, "font-size"), "20px");
  assert.equal(style(doc, label, "color"), "red", "label override kept");
  assert.match(html(doc, label), />Sold out</, "text kept");
  assert.equal(componentProps(doc, a).find((p) => p.name === "Show icon")?.value, false, "boolean kept");
  assert.equal(attrsOf(getNode(doc, a)!)!.get("data-name"), "Button");
  // The other instance is untouched, and a main edit after the switch reaches the switched one.
  assert.match(html(doc, kids(doc, b)[1]), />Buy</);
  setStyles(doc, [large], { "border-radius": "12px" }, "t");
  assert.equal(style(doc, a, "border-radius"), "12px");
  assert.equal(style(doc, b, "border-radius"), undefined);
  // And back: still the same overrides.
  setInstanceProps(doc, a, { Size: "Small" }, "t");
  assert.equal(style(doc, kids(doc, a)[1], "color"), "red");
  assert.equal(style(doc, kids(doc, a)[1], "font-size"), undefined);
  const bad = setInstanceProps(doc, a, { Size: "Huge", Nope: "x" }, "t");
  assert.match(bad.warnings.join("\n"), /No variant has Size=Huge\. Values: Size \(Small, Large\)/);
  assert.match(bad.warnings.join("\n"), /No property "Nope"; it has: Size, Show icon, Label/);
  off();
});

test("component properties: values are overrides that survive main edits", () => {
  const { doc, a, b, button, label, icon, sync } = setupSet();
  const off = sync.track((fn) => fn());
  assert.deepEqual(
    componentProps(doc, button).map((p) => [p.name, p.type, p.value]),
    [
      ["Show icon", "boolean", true],
      ["Label", "text", "Buy"],
    ],
  );
  setInstanceProps(doc, a, { Label: "Go", "Show icon": "off" }, "t");
  assert.deepEqual(
    componentProps(doc, a).map((p) => p.value),
    [false, "Go"],
  );
  // Main edits: new default text, a new layer, styles on bound layers, renaming the property.
  setText(doc, label, "Buy now", "t");
  insertHTML(doc, button, `<span data-name="Badge">New</span>`, undefined, "t");
  setStyles(doc, [icon], { width: "16px" }, "t");
  bindProperty(doc, label, "text", "Title", "t");
  assert.deepEqual(
    componentProps(doc, a).map((p) => [p.name, p.value]),
    [
      ["Show icon", false],
      ["Title", "Go"],
    ],
  );
  assert.deepEqual(
    componentProps(doc, b).map((p) => [p.name, p.value]),
    [
      ["Show icon", true],
      ["Title", "Buy now"],
    ],
  );
  assert.equal(style(doc, kids(doc, a)[0], "width"), "16px");
  assert.equal(kids(doc, a).length, 3);
  // Hiding the icon in the main is the new default; a's explicit "off" stays off.
  setAttributes(doc, icon, { hidden: "" }, "t");
  assert.equal(componentProps(doc, b)[0].value, false);
  setAttributes(doc, icon, { hidden: null }, "t");
  assert.equal(componentProps(doc, b)[0].value, true);
  assert.equal(componentProps(doc, a)[0].value, true, "a's hidden matched the main's at that moment, so it follows (three-way)");
  off();
});

test("component properties: bindings apply across a set's variants; guard rails", () => {
  const { doc, button, large, label, f } = setupSet();
  // Bound before the duplicate: the Large variant has them too.
  assert.deepEqual(
    componentProps(doc, large).map((p) => p.name),
    ["Show icon", "Label"],
  );
  bindProperty(doc, label, "text", "Caption", "t");
  assert.equal(componentProps(doc, large)[1].name, "Caption", "rebinding reaches the matching layer in other variants");
  assert.throws(() => bindProperty(doc, button, "boolean", "X", "t"), /not the main itself/);
  assert.throws(() => bindProperty(doc, f, "boolean", "X", "t"), /inside a main component/);
  assert.throws(() => bindProperty(doc, kids(doc, button)[0], "text", "X", "t"), /text layer/);
});

test("variants: frames combine into one set frame; nested variant switches reach outer instances", () => {
  const doc = new Y.Doc();
  const {
    ids: [s],
  } = createFrame(doc, { name: "Small", html: `<span data-name="Label">S</span>`, width: 100 }, "t");
  const {
    ids: [l],
  } = createFrame(doc, { name: "Large", html: `<span data-name="Label">L</span>`, width: 200 }, "t");
  const {
    ids: [page],
  } = createFrame(doc, { name: "Page", html: "" }, "t");
  const sync = new ComponentSync(doc);
  const off = sync.track((fn) => fn());
  const { set } = createComponentSet(doc, [s, l], "t", { name: "Chip", values: { [s]: "Size=S", [l]: "Size=L" } });
  assert.ok(isFrame(getNode(doc, set)));
  assert.ok(!isFrame(getNode(doc, s)) && parentOf(getNode(doc, s)!) === set);
  assert.deepEqual(framesOf(doc).toArray(), [page, set]);
  assert.deepEqual(variantProps(doc, set), [{ name: "Size", values: ["S", "L"] }]);
  // A card main holding a chip instance; an instance of the card.
  const {
    ids: [card],
  } = insertHTML(doc, page, `<div data-name="Card"></div>`, undefined, "t");
  const {
    ids: [chip],
  } = createInstance(doc, set, card, undefined, "t");
  createComponent(doc, card, "t");
  const {
    ids: [cardCopy],
  } = createInstance(doc, card, page, undefined, "t");
  setInstanceProps(doc, chip, { Size: "L" }, "t");
  const nested = kids(doc, cardCopy)[0];
  assert.equal(instanceMain(doc, nested), l, "the copy in the card instance switched too");
  assert.match(html(doc, nested), />L</);
  assert.match(setInstanceProps(doc, nested, { Size: "S" }, "t").warnings[0], /part of another instance/);
  off();
});
