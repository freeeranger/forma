/**
 * Vector editing and the pen: draw with the pen (corner and smooth points, closing, finishing),
 * edit points (drag, snap, handles that stay smooth, Alt to break them, add a point on a segment,
 * bend a segment, corner ↔ smooth, delete, nudge, marquee, select all), polygons and stars,
 * converting a rectangle, undo, and leaving edit mode.
 */
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { bezierAt, parsePath, pathBounds, segmentsOf } from "@design/core";
import { check, eventually, settle, test, titled } from "./support/fixtures";

type Info = {
  id: string;
  style: string;
  shape: string | null;
  d: string;
  viewBox: string;
  x: number;
  y: number;
  w: number;
  h: number;
} | null;

/** A layer in a frame's shadow root, with its path data and viewBox. */
const info = (page: Page, sel: string): Promise<Info> =>
  page.evaluate((sel) => {
    for (const h of document.querySelectorAll(".frame-host")) {
      const el = h.shadowRoot?.querySelector(sel) as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute("data-id")!,
        style: el.getAttribute("style") ?? "",
        shape: el.getAttribute("data-shape"),
        d: el.querySelector("path")?.getAttribute("d") ?? "",
        viewBox: el.querySelector("svg")?.getAttribute("viewBox") ?? "",
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
      };
    }
    return null;
  }, sel);

test("vector editing and the pen @browsers", async ({ call, editor: page, out }) => {
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Art" style="width: 1000px; height: 640px; background: #ffffff; position: relative">
  <div data-name="Box" style="position: absolute; left: 700px; top: 420px; width: 160px; height: 100px; background: #f97316; border-radius: 16px"></div>
</div>`,
  });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);

  const art = (await info(page, '[data-name="Art"]'))!;
  const zoom = art.w / 1000;
  const at = (x: number, y: number) => ({ x: art.x + x * zoom, y: art.y + y * zoom });
  const click = async (p: { x: number; y: number }) => {
    await page.mouse.click(p.x, p.y);
    await settle(page);
  };
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }, mods: string[] = []) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    for (const m of [...mods].reverse()) await page.keyboard.up(m);
    await settle(page);
  };
  const nodes = () => page.locator(".vector-node");
  const nodeAt = async (i: number) => {
    const b = (await nodes().nth(i).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const vec = () => info(page, '[data-shape="vector"]');
  /** The path in the frame's coordinates (box position + path units scaled to the box). */
  const absPath = async () => {
    const v = (await vec())!;
    const left = parseFloat(/left: (-?[\d.]+)px/.exec(v.style)?.[1] ?? "0"),
      top = parseFloat(/top: (-?[\d.]+)px/.exec(v.style)?.[1] ?? "0");
    return { path: parsePath(v.d), left, top, v };
  };
  const panel = page.locator(".props-panel");

  let p!: Awaited<ReturnType<typeof absPath>>;

  await test.step("the pen", async () => {
    await page.keyboard.press("p");
    check((await page.getByRole("button", { name: "Pen", exact: true }).getAttribute("aria-pressed")) === "true", "P picks the pen");
    await click(at(100, 100));
    check((await vec()) !== null, "the first click starts a vector in the frame under the pointer");
    check((await page.locator(".vector-edit").count()) === 1, "…in edit mode, with its points showing");
    await click(at(300, 100));
    // A smooth point: press and drag.
    await drag(at(300, 300), at(380, 300));
    await page.mouse.move(at(150, 320).x, at(150, 320).y, { steps: 3 });
    await eventually(async () => (await page.locator(".pen-preview").count()) === 1, "moving the pen previews the next segment");
    await page.screenshot({ path: join(out, "vector-pen.png") });
    // Close on the first point.
    await click(at(100, 100));
    p = await absPath();
    check(p.path.length === 1 && p.path[0].closed && p.path[0].nodes.length === 3, `clicking the first point closes the path (${p.v.d})`);
    check(
      !!p.path[0].nodes[2].in && !!p.path[0].nodes[2].out && p.path[0].nodes[2].mode === "mirror",
      "a dragged point is smooth, with mirrored handles",
    );
    check(/fill: #d9d9d9/.test(p.v.style), "a closed pen path gets a fill");
    check(
      (await page.getByRole("button", { name: "Move", exact: true }).getAttribute("aria-pressed")) === "true",
      "closing goes back to the move tool",
    );
    check((await page.locator(".vector-edit").count()) === 1, "…still editing the points");
    const b0 = pathBounds(p.path)!;
    check(Math.abs(b0.minX) < 0.01 && Math.abs(b0.minY) < 0.01, "the box hugs the path (the path starts at 0,0)");
    check(
      p.v.viewBox === `0 0 ${/width: ([\d.]+)px/.exec(p.v.style)?.[1]} ${/height: ([\d.]+)px/.exec(p.v.style)?.[1]}`,
      `the viewBox is the box (${p.v.viewBox}; ${p.v.style})`,
    );
    // The drawn point at frame (300, 300): the box moved so the path's local point plus left/top is there.
    const n2 = p.path[0].nodes[2];
    check(
      Math.abs(n2.x + p.left - 300) < 1.5 && Math.abs(n2.y + p.top - 300) < 1.5,
      `points stay where they were drawn (${n2.x + p.left}, ${n2.y + p.top})`,
    );
  });

  await test.step("edit points", async () => {
    // Drag the second point (300,100) down to (300, 160).
    await click(await nodeAt(1));
    check((await nodes().nth(1).getAttribute("data-selected")) !== null, "clicking a point selects it");
    await drag(await nodeAt(1), at(320, 160));
    p = await absPath();
    check(
      Math.abs(p.path[0].nodes[1].x + p.left - 320) < 1.5 && Math.abs(p.path[0].nodes[1].y + p.top - 160) < 1.5,
      "dragging a point moves it",
    );
    // Snapping: drag the point near x=100 (the first point's x): it snaps.
    await drag(await nodeAt(1), at(103, 160));
    p = await absPath();
    check(Math.abs(p.path[0].nodes[1].x + p.left - 100) < 0.6, `a point snaps to another point's x (${p.path[0].nodes[1].x + p.left})`);
    await page.keyboard.press("Control+z");
    await settle(page);
  });

  await test.step("handles", async () => {
    // Drag the smooth point's out handle; the in handle mirrors.
    await click(await nodeAt(2));
    const handles = page.locator(".vector-handle");
    check((await handles.count()) >= 2, "a selected smooth point shows its handles");
    const hOut = page.locator('[data-vhandle="0:2:out"]');
    const hb = (await hOut.boundingBox())!;
    await drag({ x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, at(380, 360));
    p = await absPath();
    let n = p.path[0].nodes[2];
    const mirrored = Math.abs(n.in!.x - n.x + (n.out!.x - n.x)) < 0.6 && Math.abs(n.in!.y - n.y + (n.out!.y - n.y)) < 0.6;
    check(mirrored, "dragging a handle mirrors the other one");
    // Alt breaks the pair.
    const hb2 = (await hOut.boundingBox())!;
    await drag({ x: hb2.x + hb2.width / 2, y: hb2.y + hb2.height / 2 }, at(300, 380), ["Alt"]);
    p = await absPath();
    n = p.path[0].nodes[2];
    check(n.mode === "corner" && Math.abs(n.in!.x - n.x + (n.out!.x - n.x)) > 5, "Alt+drag moves one handle on its own");
    await page.screenshot({ path: join(out, "vector-handles.png") });
  });

  await test.step("segments: add a point, bend, corner ↔ smooth", async () => {
    // Add a point on the straight segment from (100,100) to (300,100): click its middle.
    const before = (await absPath()).path[0].nodes.length;
    const segMid = { x: (await nodeAt(0)).x / 2 + (await nodeAt(1)).x / 2, y: (await nodeAt(0)).y / 2 + (await nodeAt(1)).y / 2 };
    await page.mouse.move(segMid.x, segMid.y);
    await eventually(
      async () => (await page.locator(".vector-hover").count()) === 1,
      "hovering a segment highlights it, with where a point would go",
    );
    await click(segMid);
    p = await absPath();
    check(p.path[0].nodes.length === before + 1, "clicking a segment adds a point on it");
    check((await nodes().nth(1).getAttribute("data-selected")) !== null, "…and selects it");
    // Delete it again.
    await page.keyboard.press("Delete");
    await settle(page);
    check((await absPath()).path[0].nodes.length === before, "Delete removes the selected point");
    // Bend the straight segment: drag its middle.
    const segMid2 = { x: (await nodeAt(0)).x / 2 + (await nodeAt(1)).x / 2, y: (await nodeAt(0)).y / 2 + (await nodeAt(1)).y / 2 };
    await drag(segMid2, { x: segMid2.x, y: segMid2.y - 60 * zoom });
    p = await absPath();
    check(!!p.path[0].nodes[0].out && !!p.path[0].nodes[1].in, "dragging a segment bends it (handles appear)");
    // The grabbed spot (the segment's middle, (210, 130)) followed the pointer up 60px.
    const bent = segmentsOf(p.path[0])[0];
    const near = [0.45, 0.5, 0.55].map((t) => bezierAt(bent, t)).map((q) => Math.hypot(q.x + p.left - 210, q.y + p.top - 70));
    check(Math.min(...near) < 3, `…through the pointer (${Math.min(...near).toFixed(1)}px off)`);
    // Double-click a point with handles: a corner; again: smooth, with mirrored handles.
    await page.mouse.dblclick((await nodeAt(1)).x, (await nodeAt(1)).y);
    await settle(page);
    check(
      !(await absPath()).path[0].nodes[1].in && !(await absPath()).path[0].nodes[1].out,
      "double-clicking a point with handles makes it a corner",
    );
    await page.mouse.dblclick((await nodeAt(1)).x, (await nodeAt(1)).y);
    await settle(page);
    const sm = (await absPath()).path[0].nodes[1];
    check(!!sm.in && !!sm.out && sm.mode === "mirror", "…and again makes it smooth");
  });

  await test.step("select all, nudge, marquee, leaving edit mode", async () => {
    await page.keyboard.press("Control+a");
    await settle(page);
    check((await page.locator(".vector-node[data-selected]").count()) === 3, "Mod+A selects every point");
    const l0 = (await absPath()).left;
    await page.keyboard.press("Shift+ArrowRight");
    await settle(page);
    check(Math.abs((await absPath()).left - l0 - 10) < 0.6, "Shift+arrow nudges the points 10px");
    // Marquee: drag across empty space inside the vector selects the points inside.
    await click(await nodeAt(0));
    const v = (await vec())!;
    await drag({ x: v.x + v.w * 0.5, y: v.y - 10 }, { x: v.x + v.w + 20, y: v.y + v.h + 20 });
    const marked = await page.locator(".vector-node[data-selected]").count();
    check(marked >= 1 && marked <= 2, `a marquee selects the points inside it (${marked})`);
    // Escape leaves edit mode; the vector stays selected.
    await page.keyboard.press("Escape");
    await settle(page);
    check((await page.locator(".vector-edit").count()) === 0, "Escape leaves edit mode");
    check((await page.locator(".layer-header input").first().inputValue()) === "Vector", "…with the vector still selected");
    check(await panel.getByRole("heading", { name: "Vector" }).isVisible(), "the Design tab has a Vector section");
    await page.keyboard.press("Enter");
    await settle(page);
    check((await page.locator(".vector-edit").count()) === 1, "Enter edits the points again");
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("a turned vector", async () => {
    // Points still land under the pointer.
    const rot = panel.locator(`label${titled("Rotation")} input`);
    await rot.fill("30");
    await rot.press("Enter");
    await settle(page);
    await page.keyboard.press("Enter");
    await settle(page);
    const targetPt = at(260, 120);
    await drag(await nodeAt(0), targetPt);
    const landed = await nodeAt(0);
    check(
      Math.hypot(landed.x - targetPt.x, landed.y - targetPt.y) < 2,
      `on a rotated vector, a dragged point lands under the pointer (${Math.hypot(landed.x - targetPt.x, landed.y - targetPt.y).toFixed(2)}px off)`,
    );
    await page.screenshot({ path: join(out, "vector-rotated.png") });
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("pen: continue an open path, finish with Escape", async () => {
    await page.keyboard.press("p");
    await click(at(500, 150));
    await click(at(600, 200));
    await page.keyboard.press("Escape");
    await settle(page);
    const open = await info(page, `[data-shape="vector"]:not([data-id="${p.v.id}"])`);
    check(!!open && parsePath(open.d)[0].nodes.length === 2 && !parsePath(open.d)[0].closed, "Escape finishes an open path");
    check(!!open && /fill: none/.test(open.style), "…an open path has no fill");
    // Continue it from its end point.
    const end = page.locator('[data-vnode="0:1"]');
    const eb = (await end.boundingBox())!;
    await click({ x: eb.x + 4, y: eb.y + 4 });
    await page.keyboard.press("p");
    await click(at(700, 150));
    await page.keyboard.press("Enter");
    await settle(page);
    const cont = await info(page, `[data-id="${open!.id}"]`);
    check(parsePath(cont!.d)[0].nodes.length === 3, "with an end point selected, the pen continues the path");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("pen on the empty canvas", async () => {
    await page.keyboard.press("p");
    await click({ x: art.x + 100 * zoom, y: art.y + art.h + 20 * zoom });
    await click({ x: art.x + 200 * zoom, y: art.y + art.h + 120 * zoom });
    await page.keyboard.press("Enter");
    await settle(page);
    const frames = await page.locator(".frame-label").allTextContents();
    const drawn = await info(page, '[data-frame][data-free][data-shape="vector"]');
    check(!!drawn && !frames.includes("Vector"), "the pen on the empty canvas draws on the canvas itself, in no frame");
    check(
      !!drawn && Math.abs(drawn.w / zoom - 100) < 2 && Math.abs(drawn.h / zoom - 100) < 2,
      `…the size of the drawing (${drawn && [drawn.w / zoom, drawn.h / zoom]})`,
    );
    check(!!drawn && /left: 0px; top: 0px/.test(drawn.style), "…placed from its corner");
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("polygons, stars, converting boxes", async () => {
    await page.getByRole("button", { name: "Shape tools" }).click();
    await page.getByRole("menuitemcheckbox", { name: /Star/ }).click();
    await drag(at(100, 420), at(260, 580), ["Shift"]);
    const star = await info(page, '[data-shape="star"]');
    check(!!star && parsePath(star.d)[0].nodes.length === 10, "the star tool draws a five-point star");
    const pointsField = panel.locator(`label${titled("Points")} input`);
    await pointsField.fill("8");
    await pointsField.press("Enter");
    await settle(page);
    check(parsePath((await info(page, '[data-shape="star"]'))!.d)[0].nodes.length === 16, "the Points field redraws it");
    await page.screenshot({ path: join(out, "vector-star.png") });
    await page.keyboard.press("Enter");
    await settle(page);
    check(
      (await info(page, `[data-id="${star!.id}"]`))!.shape === "vector" && (await nodes().count()) === 16,
      "editing a star's points turns it into a vector",
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator(".layer-row", { hasText: "Box" }).first().click();
    await settle(page);
    await page.mouse.click(at(780, 470).x, at(780, 470).y, { button: "right" });
    await page.getByRole("menuitem", { name: "Edit points" }).click();
    await settle(page);
    const converted = await page.evaluate(() => {
      for (const h of document.querySelectorAll(".frame-host")) {
        const el = h.shadowRoot?.querySelector('[data-shape="vector"][style*="fill: #f97316"]');
        if (el) return { style: el.getAttribute("style"), d: el.querySelector("path")?.getAttribute("d") };
      }
      return null;
    });
    check(
      !!converted && parsePath(converted.d!)[0].nodes.length === 8,
      "Edit points on a rounded rectangle makes a vector with its corners",
    );
    check((await nodes().count()) === 8, "…and edits it");
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("undo", async () => {
    // Undo goes back step by step.
    await page.keyboard.press("Control+z");
    await settle(page);
    check(
      await page.evaluate(() =>
        [...document.querySelectorAll(".frame-host")].some((h) => h.shadowRoot?.querySelector('[data-name="Box"]:not([data-shape])')),
      ),
      "undo turns it back into a rectangle",
    );
  });
});
