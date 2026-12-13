import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as Y from "yjs";
import {
  ComponentSync,
  childrenOf,
  frameInfo,
  framesOnPage,
  getNode,
  instanceMain,
  isComponent,
  listComponents,
  listPages,
  parseHTML,
  reader,
  refOf,
  serialize,
  setStyles,
  styleOf,
} from "./index";
import {
  convertFigma,
  figmaLayerId,
  figmaNeeds,
  insertFigmaImport,
  parseFigmaUrl,
  type FigmaAssets,
  type FigmaFile,
  type FigmaNode,
} from "./figma";

const file = JSON.parse(readFileSync(new URL("./fixtures/figma-file.json", import.meta.url), "utf8")) as FigmaFile;
const svg = (stroke: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">` +
  `<g clip-path="url(#clip0_1_2)"><path d="M3 8h10" stroke="${stroke}" stroke-width="1.5"/></g>` +
  `<defs><clipPath id="clip0_1_2"><rect width="16" height="16" fill="white"/></clipPath></defs></svg>`;
const assets: FigmaAssets = {
  images: { "img-hero": "../assets/hero.png", "img-texture": "../assets/texture.png" },
  svgs: { "1:12": svg("#4f46e5"), "3:3": svg("white"), "I1:7;3:3": svg("white"), "I4:4;3:3": svg("white") },
};
const result = convertFigma(file, assets);
const frame = (name: string) => result.pages.flatMap((p) => p.frames).find((f) => f.name === name)!;
/** The opening tag of the element with this layer id. */
const tag = (html: string, id: string) => new RegExp(`<\\w+ data-id="${id}"[^>]*>`).exec(html)?.[0] ?? "";

test("pages and frames", () => {
  assert.deepEqual(
    result.pages.map((p) => [p.name, p.frames.map((f) => f.name)]),
    [
      ["Home", ["Landing"]],
      ["Components", ["Button", "Mobile home"]], // the section is flattened into its frames
    ],
  );
  const landing = frame("Landing");
  assert.deepEqual([landing.x, landing.y, landing.width, landing.height, landing.background], [0, 0, 1440, 900, "#ffffff"]);
  assert.equal(frame("Mobile home").x, 400);
  assert.doesNotMatch(landing.html, /Hidden/, "invisible layers are skipped");
});

test("figmaNeeds lists image fills and vector exports", () => {
  const needs = figmaNeeds(file);
  assert.deepEqual(needs.imageRefs.sort(), ["img-hero", "img-texture"]);
  assert.deepEqual(needs.svgNodeIds.sort(), ["1:12", "3:3", "I1:7;3:3", "I4:4;3:3"]);
});

test("auto layout → flexbox with padding, gap and alignment", () => {
  const hero = tag(frame("Landing").html, "fg1-3");
  assert.match(hero, /position: absolute; left: 80px; top: 120px; width: 640px; height: 400px/);
  assert.match(hero, /display: flex; flex-direction: column; gap: 24px; justify-content: center; align-items: flex-start/);
  // 40/48 padding minus the 1px inside stroke (Figma strokes don't take layout space).
  assert.match(hero, /padding: 39px 47px/);
  assert.match(hero, /border: 1px solid rgba\(255, 255, 255, 0.4\); border-radius: 24px; overflow: hidden/);
  const title = tag(frame("Landing").html, "fg1-4");
  assert.match(title, /flex: none; align-self: stretch/, "FILL on the counter axis stretches");
  const actions = tag(frame("Landing").html, "fg1-6");
  assert.match(actions, /^<div data-id="fg1-6" data-name="Actions" style="flex: none; display: flex; gap: 12px; align-items: center"/);
  const tags = tag(frame("Landing").html, "fg1-19");
  assert.match(tags, /flex-wrap: wrap; gap: 12px 0; justify-content: space-between; align-items: flex-start; align-content: flex-start/);
  assert.match(tag(frame("Landing").html, "fg1-21"), /height: 32px; flex: 1/, "FILL on the primary axis grows");
  assert.deepEqual(frame("Mobile home").style, {
    display: "flex",
    "flex-direction": "column",
    gap: "16px",
    "align-items": "flex-start",
    padding: "24px",
    "box-shadow": "inset 0 -1px 0 0 rgba(0, 0, 0, 0.08)",
  });
});

test("absolute children, rotation and lines", () => {
  const html = frame("Landing").html;
  // layoutPositioning ABSOLUTE inside auto layout: relative to the parent, inside its border.
  assert.match(tag(html, "fg1-9"), /position: absolute; left: 559px; top: -21px; width: 60px; height: 24px/);
  assert.match(tag(html, "fg1-16"), /position: absolute; left: 16px; top: 6px; font-family/, "group children are relative to the group");
  assert.match(tag(html, "fg1-22"), /left: 1205.8px; top: 621.65px; width: 100px; height: 50px; transform: rotate\(-30deg\)/);
  assert.match(tag(html, "fg1-17"), /top: 859.5px; width: 1280px; height: 1px; border-top: 1px dashed #e5e7eb/);
});

test("text styles, mixed runs and fonts", () => {
  const html = frame("Landing").html;
  assert.match(
    tag(html, "fg1-4"),
    /font-family: 'Inter', sans-serif; font-weight: 700; font-size: 48px; line-height: 56px; letter-spacing: -1px; color: #0f172a/,
  );
  assert.match(html, />Design <span style="font-weight: 400; font-style: italic; color: #7c3aed">faster<\/span><br>with HTML<\/p>/);
  assert.match(tag(html, "fg1-5"), /line-height: 1.5; color: rgba\(15, 23, 42, 0.7\)/);
  assert.match(html, />Edit Figma designs as real HTML &amp; CSS.</);
  assert.match(
    tag(html, "fg1-16"),
    /text-align: center; text-transform: uppercase; white-space: nowrap; color: #78350f; text-shadow: 0 1px 0 rgba\(255, 255, 255, 0.5\)/,
  );
  assert.equal(
    frame("Landing").css,
    `@import url("https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,600;0,700;1,400&display=swap");`,
  );
});

test("fills: gradients, images, stacked layers; effects", () => {
  const html = frame("Landing").html;
  assert.match(tag(html, "fg1-3"), /background: linear-gradient\(180deg, #eef2ff 0%, #ffffff 100%\)/);
  assert.match(tag(html, "fg1-3"), /box-shadow: 0 8px 24px 0 rgba\(0, 0, 0, 0.12\)/);
  assert.match(tag(html, "fg1-15"), /background: radial-gradient\(60px 16px at 50% 50%, #fde68a 0%, #f59e0b 100%\)/);
  assert.match(
    tag(html, "fg1-10"),
    /^<img data-id="fg1-10" data-name="Photo" src="..\/assets\/hero.png" alt="Photo" style="[^"]*object-fit: cover; border-radius: 16px 16px 0 0"/,
  );
  assert.match(
    tag(html, "fg1-14"),
    /background: linear-gradient\(rgba\(0, 0, 0, 0.3\), rgba\(0, 0, 0, 0.3\)\), url\(&quot;..\/assets\/texture.png&quot;\) center \/ contain no-repeat/,
  );
  assert.match(tag(html, "fg1-11"), /background: #22c55e; border-radius: 50%; opacity: 0.5/);
  assert.match(tag(html, "fg1-19"), /backdrop-filter: blur\(8px\)/);
  assert.doesNotMatch(tag(html, "fg1-19"), /[ ;"]filter:/, "hidden effects are skipped");
});

test("linear gradient angle and stops follow the handles", () => {
  const rect = (handles: { x: number; y: number }[]): FigmaFile => ({
    document: {
      id: "0:0",
      name: "Doc",
      type: "DOCUMENT",
      children: [
        {
          id: "0:1",
          name: "P",
          type: "CANVAS",
          children: [
            {
              id: "1:1",
              name: "R",
              type: "RECTANGLE",
              absoluteBoundingBox: { x: 0, y: 0, width: 200, height: 100 },
              fills: [
                {
                  type: "GRADIENT_LINEAR",
                  gradientHandlePositions: handles,
                  gradientStops: [
                    { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                    { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const bg = (f: FigmaFile) => /background: ([^;"]*)/.exec(convertFigma(f, { images: {}, svgs: {} }).pages[0].frames[0].html)![1];
  assert.equal(
    bg(
      rect([
        { x: 0, y: 0.5 },
        { x: 1, y: 0.5 },
        { x: 0, y: 1 },
      ]),
    ),
    "linear-gradient(90deg, #ff0000 0%, #0000ff 100%)",
  );
  assert.equal(
    bg(
      rect([
        { x: 0.25, y: 0.5 },
        { x: 0.75, y: 0.5 },
        { x: 0.25, y: 1 },
      ]),
    ),
    "linear-gradient(90deg, #ff0000 25%, #0000ff 75%)",
  );
  assert.equal(
    bg(
      rect([
        { x: 0.5, y: 1 },
        { x: 0.5, y: 0 },
        { x: 1, y: 1 },
      ]),
    ),
    "linear-gradient(0deg, #ff0000 0%, #0000ff 100%)",
  );
});

test("vectors are inlined from the SVG export", () => {
  const logo = tag(frame("Landing").html, "fg1-12");
  assert.equal(
    logo,
    `<svg data-id="fg1-12" data-name="Logo" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="position: absolute; left: 80px; top: 40px; width: 32px; height: 32px; overflow: visible">`,
  );
  assert.match(
    frame("Landing").html,
    /clip-path="url\(#fg1-12-clip0_1_2\)".*<clipPath id="fg1-12-clip0_1_2">/,
    "svg ids are scoped per layer",
  );
  assert.doesNotMatch(frame("Landing").html, /<\?xml/);
  const missing = convertFigma(file, { images: assets.images, svgs: {} });
  assert.match(missing.warnings.join("\n"), /Missing SVG export for vector layer "Logo"/);
  assert.match(tag(missing.pages[0].frames[0].html, "fg1-12"), /^<div data-id="fg1-12" data-name="Logo"/);
});

test("components and instances link by layer id", () => {
  const main = tag(frame("Button").html, "fg3-1");
  assert.match(
    main,
    /^<div data-id="fg3-1" data-component data-name="Button" style="position: absolute; left: 0; top: 0; width: max-content; display: flex/,
  );
  const html = frame("Landing").html;
  assert.match(tag(html, "fg1-7"), /data-instance="fg3-1" data-name="Button"/);
  assert.match(html, /<p data-id="fgI1-7_3-2" data-ref="fg3-2" data-name="Label"[^>]*>Get started<\/p>/);
  assert.match(tag(html, "fgI1-7_3-3"), /data-ref="fg3-3"/);
  // Library component that isn't in the file: plain layers and a warning.
  assert.doesNotMatch(tag(html, "fg1-8"), /data-instance/);
  assert.doesNotMatch(tag(html, "fgI1-8_9-10"), /data-ref/);
  assert.deepEqual(result.warnings, [
    `Main component "Link button" is not in this file (library component?): its instances were imported as plain layers.`,
  ]);
});

test("output survives parseHTML unchanged", () => {
  for (const f of result.pages.flatMap((p) => p.frames)) {
    const parsed = parseHTML(`<style>${f.css}</style>${f.html}`);
    assert.deepEqual(parsed.warnings, [], f.name);
    assert.match(parsed.css, /^@import url\("https:\/\/fonts.googleapis.com/);
  }
});

test("insertFigmaImport: pages, frames and live component links in a Y.Doc", () => {
  const doc = new Y.Doc();
  const r = insertFigmaImport(doc, result, "figma");
  assert.deepEqual(
    listPages(doc).map((p) => p.name),
    ["Home", "Components"],
  );
  assert.equal(framesOnPage(doc, r.pages[1]).length, 2);
  const mobile = frameInfo(doc, r.ids[2]);
  assert.deepEqual([mobile.name, mobile.x, mobile.width, mobile.height], ["Mobile home", 400, 390, 844]);
  assert.equal(styleOf(getNode(doc, r.ids[2])!)!.get("display"), "flex", "root auto layout applied");
  assert.match(mobile.css, /@import url\("https:\/\/fonts.googleapis.com\/css2\?family=Inter:wght@600&display=swap"\);/);

  const button = figmaLayerId("3:1");
  assert.ok(isComponent(doc, button));
  assert.equal(instanceMain(doc, "fg1-7"), button);
  assert.equal(instanceMain(doc, "fg4-4"), button);
  assert.equal(refOf(doc, "fgI1-7_3-2"), "fg3-2");
  assert.deepEqual(
    listComponents(doc).map((c) => [c.name, c.instances]),
    [["Button", 2]],
  );

  // Main edits reach instances; the instance's text override survives.
  const sync = new ComponentSync(doc);
  const off = sync.track((fn) => fn());
  setStyles(doc, [button], { background: "#16a34a" }, "t");
  off();
  assert.equal(styleOf(getNode(doc, "fg1-7")!)!.get("background"), "#16a34a");
  const label = serialize(reader(doc), "fgI1-7_3-2", { ids: false, pretty: false });
  assert.match(label, />Get started</);
  assert.equal(childrenOf(getNode(doc, "fg1-7")!)!.length, 2);
});

test("nodeIds limits the import; idPrefix and long ids", () => {
  const only = convertFigma(file, assets, { nodeIds: ["4:2"] });
  assert.deepEqual(
    only.pages.map((p) => [p.name, p.frames.map((f) => f.name)]),
    [["Components", ["Mobile home"]]],
  );
  // Its main isn't imported, so the instance is plain.
  assert.doesNotMatch(only.pages[0].frames[0].html, /data-instance/);
  assert.throws(() => convertFigma(file, assets, { nodeIds: ["99:99"] }), /not found/);

  const again = convertFigma(file, assets, { idPrefix: "fx" });
  assert.match(tag(again.pages[0].frames[0].html, "fx1-7"), /data-instance="fx3-1"/);
  assert.equal(figmaLayerId("I1:2;3:4"), "fgI1-2_3-4");
  const long = figmaLayerId(`I${Array.from({ length: 20 }, (_, i) => `${i}:${i * 7}`).join(";")}`);
  assert.match(long, /^fgh[a-z0-9]+$/);
  assert.equal(long, figmaLayerId(`I${Array.from({ length: 20 }, (_, i) => `${i}:${i * 7}`).join(";")}`), "stable");
});

test("icon-like groups and masks export as one SVG", () => {
  const icon: FigmaNode = {
    id: "5:1",
    name: "Icon/Check",
    type: "FRAME",
    absoluteBoundingBox: { x: 0, y: 0, width: 24, height: 24 },
    children: [
      { id: "5:2", name: "Circle", type: "ELLIPSE", absoluteBoundingBox: { x: 0, y: 0, width: 24, height: 24 } },
      { id: "5:3", name: "Check", type: "VECTOR", absoluteBoundingBox: { x: 6, y: 8, width: 12, height: 8 } },
    ],
  };
  const f: FigmaFile = {
    document: {
      id: "0:0",
      name: "Doc",
      type: "DOCUMENT",
      children: [
        {
          id: "0:1",
          name: "P",
          type: "CANVAS",
          children: [
            {
              id: "1:1",
              name: "Card",
              type: "FRAME",
              absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
              children: [icon],
            },
          ],
        },
      ],
    },
  };
  assert.deepEqual(figmaNeeds(f).svgNodeIds, ["5:1"]);
});

test("parseFigmaUrl", () => {
  assert.deepEqual(parseFigmaUrl("https://www.figma.com/design/AbC123xyz456DEF/My-File?node-id=12-345&t=x"), {
    key: "AbC123xyz456DEF",
    nodeId: "12:345",
  });
  assert.deepEqual(parseFigmaUrl("figma.com/file/AbC123xyz456DEF/My-File"), { key: "AbC123xyz456DEF" });
  assert.deepEqual(parseFigmaUrl("https://www.figma.com/file/AbC123xyz456DEF/x?node-id=1%3A2"), { key: "AbC123xyz456DEF", nodeId: "1:2" });
  assert.deepEqual(parseFigmaUrl("https://www.figma.com/design/MainKey1234567/branch/BranchKey12345/x"), { key: "BranchKey12345" });
  assert.deepEqual(parseFigmaUrl("  AbC123xyz456DEF "), { key: "AbC123xyz456DEF" });
  assert.throws(() => parseFigmaUrl("https://example.com/file/abc"), /Not a Figma URL/);
  assert.throws(() => parseFigmaUrl("https://www.figma.com/files/recent"), /No file key/);
});
