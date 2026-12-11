import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  ComponentSync, childrenOf, createComponent, createFrame, createInstance, deleteNodes, detachInstance, getNode,
  insertHTML, instanceMain, isDirectInstance, listComponents, reader, refOf, resetInstance, serialize, setAttributes,
  setStyles, setText, styleOf, groupNodes,
} from "./index";

const kids = (doc: Y.Doc, id: string) => childrenOf(getNode(doc, id)!)!.toArray();
const style = (doc: Y.Doc, id: string, p: string) => styleOf(getNode(doc, id)!)!.get(p);
const html = (doc: Y.Doc, id: string) => serialize(reader(doc), id, { ids: false, pretty: false });

function setup() {
  const doc = new Y.Doc();
  const { ids: [f] } = createFrame(doc, {
    name: "Page",
    html: `<button data-name="Button" style="padding: 8px; background: blue"><span data-name="Label" style="color: white">Buy</span></button><div data-name="Row" style="display: flex"></div>`,
  }, "t");
  const [button, row] = kids(doc, f);
  createComponent(doc, button, "t");
  const sync = new ComponentSync(doc);
  const { ids: [a] } = createInstance(doc, button, row, undefined, "t");
  const { ids: [b] } = createInstance(doc, button, row, undefined, "t");
  return { doc, f, button, row, a, b, sync, label: kids(doc, button)[0] };
}

test("instances copy the main and point back at it", () => {
  const { doc, button, a, label } = setup();
  assert.equal(instanceMain(doc, a), button);
  assert.ok(isDirectInstance(doc, a));
  assert.equal(refOf(doc, kids(doc, a)[0]), label);
  assert.equal(html(doc, a).replace(/data-ref="\w+"/, 'data-ref="L"'),
    `<button data-instance="${button}" data-name="Button" style="padding: 8px; background: blue"><span data-ref="L" data-name="Label" style="color: white">Buy</span></button>`);
  assert.deepEqual(listComponents(doc).map((c) => [c.name, c.instances]), [["Button", 2]]);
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
  const { ids: [icon] } = insertHTML(doc, button, `<svg data-name="Icon" viewBox="0 0 24 24"></svg>`, 0, "t");
  assert.equal(kids(doc, a).length, 2);
  assert.equal(refOf(doc, kids(doc, a)[0]), icon);
  deleteNodes(doc, [label], "t");
  assert.deepEqual(kids(doc, a).map((k) => refOf(doc, k)), [icon]);
  setAttributes(doc, icon, { "aria-hidden": "true" }, "t");
  assert.match(html(doc, a), /aria-hidden="true"/);
  off();
});

test("nested instances update through the outer component", () => {
  const { doc, f, button, sync } = setup();
  const off = sync.track((fn) => fn());
  const { ids: [card] } = insertHTML(doc, f, `<div data-name="Card" style="padding: 16px"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  const { ids: [inner] } = createInstance(doc, button, card, undefined, "t");
  const { ids: [cardCopy] } = createInstance(doc, card, f, undefined, "t");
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
  const { ids: [card] } = insertHTML(doc, f, `<div data-name="Card"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  createInstance(doc, button, card, undefined, "t");
  assert.throws(() => createInstance(doc, card, button, undefined, "t"), /contain an instance of itself/);
  // Force the cycle with a raw move (like a raw sync update could), then edit: no growth.
  const { ids: [cardCopy] } = createInstance(doc, card, f, undefined, "t");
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
  const { ids: [card] } = insertHTML(doc, f, `<div data-name="Card"></div>`, undefined, "t");
  createComponent(doc, card, "t");
  createInstance(doc, button, card, undefined, "t");
  const { ids: [cardCopy] } = createInstance(doc, card, f, undefined, "t");
  const nested = kids(doc, cardCopy)[0];
  assert.throws(() => resetInstance(doc, nested, "t"), /part of another instance/);
  assert.throws(() => createInstance(doc, button, cardCopy, undefined, "t"), /inside another instance/);
  detachInstance(doc, cardCopy, "t");
  assert.ok(isDirectInstance(doc, nested), "the nested button is now a direct instance");
  setStyles(doc, [kids(doc, button)[0]], { color: "red" }, "t");
  assert.equal(style(doc, kids(doc, nested)[0], "color"), "red", "and it still follows its main");
  off();
});
