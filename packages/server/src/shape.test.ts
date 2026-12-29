import { after, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addFrameCss, attrsOf, childrenOf, createFrame, getNode, parsePath, readVector, setText, styleOf } from "@forma/core";
import { AgentOrigin } from "./agent";
import { closeRenderer, getBrowser } from "./render";
import { callTool } from "./tools";
import { Workspace } from "./workspace";

after(() => closeRenderer());

const text = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;
const kids = (ws: Workspace, id: string) => childrenOf(getNode(ws.doc, id)!)!.toArray();

async function open() {
  const dir = join(mkdtempSync(join(tmpdir(), "forma-shape-")), "d.forma");
  const ws = new Workspace(dir, { mcpUrl: "http://localhost:7999/mcp", features: { chat: false, hosted: false, figma: false } });
  await ws.open();
  return ws;
}

test("shape tool: booleans are live on the server, and agents can flatten and mask", async () => {
  const ws = await open();
  try {
    const {
      ids: [f],
    } = createFrame(
      ws.doc,
      {
        name: "F",
        width: 400,
        height: 300,
        html: `<div data-name="A" style="position: absolute; left: 20px; top: 20px; width: 100px; height: 100px; background: #f00"></div><div data-name="B" style="position: absolute; left: 70px; top: 20px; width: 100px; height: 100px; background: #00f"></div>`,
      },
      "t",
    );
    const [a, b] = kids(ws, f);
    const ctx = { ws, agent: "t", allowPrivateUrls: false };
    const r = await callTool("shape", { action: "intersect", ids: [a, b], look: false }, ctx);
    assert.equal(r.isError, undefined, text(r));
    const g = kids(ws, f)[0];
    assert.match(text(r), /Made boolean group "Intersect"/);
    assert.equal(styleOf(getNode(ws.doc, g)!)!.get("width"), "50px");
    // An agent's edit inside the group recomputes it right away.
    const e = await callTool("edit", { changes: [{ id: b, style: { left: "-20px" } }], look: false }, ctx);
    assert.equal(e.isError, undefined, text(e));
    assert.equal(styleOf(getNode(ws.doc, g)!)!.get("width"), "70px");
    const fl = await callTool("shape", { action: "flatten", ids: [g], look: false }, ctx);
    assert.equal(fl.isError, undefined, text(fl));
    assert.equal(attrsOf(getNode(ws.doc, g)!)!.get("data-shape"), "vector");
    // Errors say what to do.
    const bad = await callTool("shape", { action: "union", ids: [f], look: false }, ctx);
    assert.match(text(bad), /frame/);
  } finally {
    await ws.close();
  }
});

const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";

test("shape tool: text outlines from the design's own font, kept current when the text changes", {
  skip: !existsSync(FONT) && "no DejaVu font here",
}, async () => {
  const ws = await open();
  try {
    mkdirSync(join(ws.dir, "assets", "fonts"), { recursive: true });
    copyFileSync(FONT, join(ws.dir, "assets", "fonts", "dv.ttf"));
    const {
      ids: [f],
    } = createFrame(
      ws.doc,
      {
        name: "F",
        width: 400,
        height: 200,
        html: `<div data-name="Box" style="position: absolute; left: 0; top: 0; width: 300px; height: 100px; background: #000"></div><p data-name="T" style="position: absolute; left: 10px; top: 10px; font: 700 48px TestSans; margin: 0">HI</p>`,
      },
      "t",
    );
    addFrameCss(ws.doc, f, `@font-face { font-family: TestSans; src: url(../assets/fonts/dv.ttf); font-weight: 700; }`, "t");
    const [box, t] = kids(ws, f);
    const ctx = { ws, agent: "t", allowPrivateUrls: false };
    const r = await callTool("shape", { action: "subtract", ids: [box, t], look: false }, ctx);
    assert.equal(r.isError, undefined, text(r));
    const outline = attrsOf(getNode(ws.doc, t)!)!.get("data-outline")!;
    // H and I: three outlines (H has one, I has one... and the box hole count follows).
    assert.ok(parsePath(outline).length >= 2, outline.slice(0, 80));
    const before = outline;
    // Changing the text (as an agent) measures it again.
    const node = kids(ws, t)[0];
    setText(ws.doc, t, "HIII", new AgentOrigin("t", "edit"));
    for (let i = 0; i < 60 && attrsOf(getNode(ws.doc, t)!)!.get("data-outline") === before; i++)
      await new Promise((res) => setTimeout(res, 100));
    const after = attrsOf(getNode(ws.doc, t)!)!.get("data-outline") ?? "";
    assert.notEqual(after, before, "outline refreshed");
    // Measured while hidden inside the group: still the glyphs (H, I, I, I), not nothing.
    assert.ok(parsePath(after).length > parsePath(before).length, after.slice(0, 80));
    assert.ok(node);
    // Outline text turns it into a vector.
    const ot = await callTool("shape", { action: "ungroup", ids: [kids(ws, f)[0]], look: false }, ctx);
    assert.equal(ot.isError, undefined, text(ot));
    const o = await callTool("shape", { action: "outline_text", ids: [t], look: false }, ctx);
    assert.equal(o.isError, undefined, text(o));
    assert.equal(attrsOf(getNode(ws.doc, t)!)!.get("data-shape"), "vector");
    assert.ok(readVector(ws.doc, t)!.d.length > 50);
  } finally {
    await ws.close();
  }
});

test("the browser that draws is started again when it's gone", async () => {
  const first = await getBrowser();
  await first.close();
  const [a, b] = await Promise.all([getBrowser(), getBrowser()]);
  assert.ok(a.isConnected() && a !== first);
  assert.equal(a, b, "one for everybody");
});
