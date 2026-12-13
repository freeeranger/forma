/** A chat turn about a selection keeps to it (chat/scope.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { draw, getNode, moveNodes, pasteHTML, deleteNodes, serializeForClipboard, setStyles, setText } from "@design/core";
import { AgentOrigin } from "./agent";
import { inScope, scopeContext, scopeOf, watchScope } from "./chat/scope";

function landing() {
  const doc = new Y.Doc();
  const r = draw(
    doc,
    `<div data-name="Landing" style="width: 800px">
      <header data-name="Header"><a data-name="Logo">Acme</a></header>
      <div data-name="Card" style="padding: 16px"><h3 data-name="Title">Pro</h3><p data-name="Price">$9</p></div>
      <div data-name="Other card"><h3>Team</h3></div>
    </div>`,
    {},
    "t",
  );
  const id = (name: string) => r.named.find((n) => n.name === name)!.id;
  return { doc, id, frame: r.roots[0] };
}

const agent = new AgentOrigin("Chat", "Improve the card");

test("the scope is the selection's top layers", () => {
  const { doc, id } = landing();
  assert.deepEqual(scopeOf(doc, [id("Card"), id("Title"), "gone"]), [id("Card")]);
  assert.ok(inScope(doc, [id("Card")], id("Price")));
  assert.ok(!inScope(doc, [id("Card")], id("Header")));
});

test("the message carries the rule and the selected layer's HTML", () => {
  const { doc, id } = landing();
  const text = scopeContext(doc, [id("Card")]);
  assert.match(text, /\[Scope: the person selected "Card", so this message is about it\. Change only the selected layer and what's inside/);
  assert.match(text, /in frame "Landing"/);
  assert.match(text, /<p data-id="\w+" data-name="Price">\$9<\/p>/);
  assert.equal(scopeContext(doc, []), "");
});

test("changes inside the selection pass; changes to existing layers outside it are named", () => {
  const { doc, id, frame } = landing();
  const scope = [id("Card")];
  const made = new Set<string>();

  let w = watchScope(doc, scope, made);
  setStyles(doc, [id("Card")], { background: "#fff" }, agent);
  setText(doc, id("Price"), "$12", agent);
  draw(doc, `<span data-name="Badge">Popular</span>`, { parent: id("Card") }, agent);
  assert.equal(w.stop(), "", "the card, its text and a new layer inside it are in scope");

  w = watchScope(doc, scope, made);
  draw(doc, `<div data-name="Card" style="padding: 24px"><h3>Pro</h3></div>`, { replace: id("Card") }, agent);
  moveNodes(doc, [id("Card")], frame, 0, agent);
  assert.equal(w.stop(), "", "redrawing the selected layer and reordering it among its siblings are fine");
  assert.deepEqual(scope, [id("Card")]);

  w = watchScope(doc, scope, made);
  setStyles(doc, [id("Header"), id("Card")], { color: "red" }, agent);
  setText(doc, id("Logo"), "Acme Inc", agent);
  const note = w.stop();
  assert.match(note, /^Outside the selection: this also changed "Header" #\w+, "Logo" #\w+\./);
  assert.match(note, /The person selected "Card" #\w+/);

  // What the turn makes is its own: new frames, copies next to the selection, layers added anywhere,
  // and later changes to any of them.
  w = watchScope(doc, scope, made);
  const extra = draw(doc, `<div data-name="Illustration" style="width: 200px"><svg data-name="Art"></svg></div>`, {}, agent);
  pasteHTML(doc, serializeForClipboard(doc, [id("Card")]), { parentId: frame, index: 1 }, agent);
  draw(doc, `<footer data-name="Footer">Bye</footer>`, { parent: frame }, agent);
  assert.equal(w.stop(), "", "adding frames, copies and layers isn't touching the person's work");
  w = watchScope(doc, scope, made);
  setStyles(doc, [extra.roots[0], extra.named.find((n) => n.name === "Art")!.id], { opacity: "0.9" }, agent);
  assert.equal(w.stop(), "", "…and neither is changing them in a later call");

  w = watchScope(doc, scope, made);
  deleteNodes(doc, [id("Other card")], agent);
  assert.match(w.stop(), /"Landing" #\w+/, "deleting an existing sibling changes the frame");

  w = watchScope(doc, scope, made);
  setStyles(doc, [id("Header")], { color: "blue" }, "person");
  assert.equal(w.stop(), "", "the person's own edits meanwhile don't count");
  assert.ok(getNode(doc, id("Card")));
});
