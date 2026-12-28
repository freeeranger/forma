/** The chat's plain-words steps, image checks, Claude Code's image input and steering. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { chatTitle, commentAsked, commentRequest, draw, messageLine } from "@forma/core";
import { describeStep, topLevelNames } from "./chat/steps";
import { parseImages, Steering, steerText } from "./chat/shared";
import { userMessage } from "./chat/claudeCode";

test("top-level names in drawn HTML", () => {
  assert.deepEqual(topLevelNames(`<div data-name="A"><img src="x"><p data-name="Inner">t</p></div><section data-name='B'/><br>`), {
    count: 3,
    names: ["A", "B"],
  });
  assert.deepEqual(topLevelNames(`<!-- <div data-name="No"> --><div title="a > b" data-name="Yes"></div>`), { count: 1, names: ["Yes"] });
});

test("steps read in plain words, with layer names from the design", () => {
  const doc = new Y.Doc();
  const r = draw(
    doc,
    `<div data-name="Landing" style="width: 800px"><a data-name="CTA">Start free</a><p>Some words here</p><div data-name="Card"></div></div>`,
    {},
    "t",
  );
  const id = (name: string) => r.named.find((n) => n.name === name)!.id;
  const landing = r.roots[0];
  const p = [...(doc.getMap("nodes") as Y.Map<Y.Map<unknown>>).entries()].find(([, n]) => n.get("tag") === "p")![0];

  assert.deepEqual(describeStep("draw", { html: `<div data-name="Landing"></div>` }), {
    title: "Drew Landing",
    doing: "Drawing Landing",
    failed: "Couldn't draw Landing",
    look: false,
  });
  assert.equal(describeStep("draw", { html: `<div data-name="A"></div><div data-name="B"></div><div></div>` }).title, "Drew 3 frames");
  assert.equal(describeStep("draw", { html: `<div data-name="Pricing"></div>`, parent: landing }, doc).title, "Added Pricing to Landing");
  assert.equal(describeStep("edit", { changes: [{ id: id("CTA"), style: { color: "red" } }] }, doc).title, "Changed CTA");
  assert.equal(
    describeStep(
      "edit",
      {
        changes: [
          { id: id("CTA"), style: {} },
          { id: p, text: "x" },
        ],
      },
      doc,
    ).title,
    "Changed CTA and “Some words here”",
  );
  assert.equal(describeStep("edit", { changes: [{ id: id("CTA"), x: 4 }] }, doc).title, "Moved CTA");
  assert.equal(describeStep("edit", { swap: { colors: { "#000": "#111" }, within: landing } }, doc).title, "Re-branded colors in Landing");
  assert.equal(describeStep("duplicate", { ids: [id("Card")], count: 2 }, doc).title, "Duplicated Card ×2");
  assert.equal(describeStep("remove", { ids: [id("Card"), id("CTA"), p] }, doc).title, "Deleted 3 layers");
  assert.equal(describeStep("remove", { ids: ["gone"] }, doc).title, "Deleted 1 layer");

  const look = describeStep("search", { query: "Start free" });
  assert.deepEqual([look.title, look.look], ["Searched for “Start free”", true]);
  assert.equal(describeStep("outline", {}).title, "Looked at the page");
  assert.equal(describeStep("inspect", { id: landing }, doc).title, "Reviewed Landing");
  assert.equal(describeStep("brief", {}).title, "Read the brief");
  assert.equal(describeStep("tokens", {}).look, true);
  assert.equal(describeStep("set_tokens", { set: [{ name: "--brand", value: "red" }] }).title, "Changed the variable brand");
  assert.equal(describeStep("variations", { id: landing }, doc).title, "Made 3 options of Landing");
  // A tool this list doesn't know: its own title, still a step.
  assert.equal(describeStep("frobnicate", { name: "X" }).title, "Frobnicate: X");
});

test("attached images are checked", () => {
  assert.deepEqual(parseImages(undefined), []);
  assert.deepEqual(parseImages([{ mediaType: "image/png", data: "iVBORw0K" }]), [{ mediaType: "image/png", data: "iVBORw0K" }]);
  assert.throws(() => parseImages([{ mediaType: "image/gif", data: "R0lG" }]), /PNG, JPEG or WebP/);
  assert.throws(() => parseImages(Array(5).fill({ mediaType: "image/png", data: "AA" })), /at most 4/);
  assert.throws(() => parseImages([{ mediaType: "image/png", data: "not base64!" }]), /unreadable/);
});

test("Claude Code gets images as one stream-json user message", () => {
  const line = userMessage("Match this", [{ mediaType: "image/jpeg", data: "AAAA" }]);
  assert.ok(line.endsWith("\n"));
  const msg = JSON.parse(line) as { type: string; message: { role: string; content: { type: string }[] } };
  assert.equal(msg.type, "user");
  assert.deepEqual(
    msg.message.content.map((c) => c.type),
    ["image", "text"],
  );
});

test("steering: messages wait for the model, are passed on as they come, and can be read once", () => {
  const s = new Steering();
  s.add({ id: "a", text: "Keep the borders" });
  const heard: string[] = [];
  const stop = s.listen((m) => heard.push(m.id));
  s.add({ id: "b", text: "Only the Pro card" });
  assert.deepEqual(heard, ["b"], "listeners hear new ones only");
  assert.deepEqual(
    s.pending.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(s.read("a"), true);
  assert.equal(s.read("a"), false, "read once");
  stop();
  s.add({ id: "c", text: "Then a mobile version" });
  assert.deepEqual(heard, ["b"], "unsubscribed");
  const taken = s.take();
  assert.deepEqual(
    taken.map((m) => m.id),
    ["b", "c"],
  );
  assert.equal(s.pending.length, 0, "taking empties it");
  assert.match(steerText(taken), /while you were working[\s\S]*Only the Pro card\n\nThen a mobile version$/);
});

test("Claude Code gets a steering message as a priority user message", () => {
  const line = JSON.parse(userMessage("Keep the borders", [], { uuid: "u1" }));
  assert.equal(line.priority, "next");
  assert.equal(line.uuid, "u1");
  assert.equal(line.message.content.at(-1).text, "Keep the borders");
});

test("a comment handed to the AI is shown as the comment", () => {
  const text = `@AI can this be "warmer"?\nLike the photos.`;
  const message = commentRequest("a1b2", text);
  assert.match(message, /reply to the comment and resolve it/);
  assert.deepEqual(commentAsked(message), { id: "a1b2", text });
  assert.equal(commentAsked("Handle comment #a1b2 please"), null);
  assert.equal(messageLine(message), `can this be "warmer"? Like the photos.`);
  assert.equal(messageLine(commentRequest("a1b2", "@ai")), "@ai");
  assert.equal(messageLine("Make it\n  bigger"), "Make it bigger");
  assert.equal(chatTitle([{ id: "1", role: "user", text: message }]), `can this be "warmer"? Like the photos.`);
  assert.equal(chatTitle([]), "New chat");
});
