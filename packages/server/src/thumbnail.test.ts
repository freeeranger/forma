import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFrame } from "@forma/core";
import { DesignStore } from "./store";
import { type Fit, firstFrames, fitOf, readFirstFrames, type Shown, thumbnailPage } from "./thumbnail";

type Frame = { name: string; width?: number; height?: number };

/** A design with these frames, open (what's shown of it) and closed (its folder). */
async function design(frames: Frame[], fit: Fit) {
  const dir = mkdtempSync(join(tmpdir(), "forma-thumbnail-"));
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  for (const f of frames) createFrame(store.doc, { ...f, html: `<p>${f.name}</p>` }, "t");
  const open = firstFrames(store.doc, fit);
  await store.save();
  await store.close();
  return { open, closed: await readFirstFrames(dir, fit) };
}

const page = (shown: Shown[], fit: Fit, width: number, height: number) =>
  thumbnailPage(shown, { width, height, fit, base: "/d/x/frames/" });
/** The frames side by side in it. */
const row = (html: string) =>
  [...html.matchAll(/<iframe srcdoc="[^"]*" width="(\d+)" height="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
const phone = (name: string, height?: number): Frame => ({ name, width: 390, height });

test("a wide thumbnail shows as many first frames as fit, each whole or from its top", async () => {
  const frames = [phone("One", 844), phone("Two", 1900), phone("Three"), phone("Four", 844), phone("Five", 844)];
  const { open, closed } = await design(frames, "several");
  assert.equal(open.length, 4, "it never needs more");
  assert.equal(closed.length, 4);
  for (const shown of [open, closed]) {
    const html = page(shown, "several", 320, 200);
    const boxes = row(html);
    assert.equal(boxes.length, 3);
    for (const [w, h] of boxes) assert.ok(h === 168 && w >= 77 && w <= 78, `${w} × ${h}: a phone's screen`);
    assert.ok(boxes.reduce((sum, [w]) => sum + w, 0) + 2 * 12 <= 320 - 32, "they fit");
    assert.match(html, /One/);
    assert.doesNotMatch(html, /Four/);
  }
  assert.equal(row(page(open, "several", 700, 200)).length, 4, "a wider one has room for more");
  assert.equal(row(page(open, "several", 120, 200)).length, 0, "a narrow one shows the first, as ever");
});

test("one wide frame, or one that hugs its content, has the thumbnail for itself", async () => {
  const desktop = await design([{ name: "Home", width: 1440, height: 900 }, phone("Phone", 844)], "several");
  assert.deepEqual(row(page(desktop.open, "several", 320, 200)), []);
  const hugs = await design([{ name: "Poster" }, phone("Phone", 844)], "several");
  assert.deepEqual(row(page(hugs.closed, "several", 320, 200)), []);
});

test("a small tile is filled, from the top", async () => {
  const { closed } = await design([phone("One", 844), phone("Two", 844)], "fill");
  assert.equal(closed.length, 1);
  assert.match(page(closed, "fill", 78, 78), /scale\(0\.2\)/);
  assert.match(page(closed, "one", 78, 78), /scale\(0\.0687\d\)/, "a card shows it whole");
});

test("any other way asked for is the usual one", () => {
  assert.deepEqual(["several", "fill", "one", "", undefined, ["fill"]].map(fitOf), ["several", "fill", "one", "one", "one", "one"]);
});
