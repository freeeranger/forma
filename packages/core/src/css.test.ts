import assert from "node:assert/strict";
import { test } from "node:test";
import { leadingUrl, parseDeclarations, parseFunction, rewriteMedia, splitTop } from "./css";

test("splitTop keeps each part as written", () => {
  assert.deepEqual(splitTop('a, rgb(0 0 0 / .5), url("x,y.png")', ","), ["a", "rgb(0 0 0 / .5)", 'url("x,y.png")']);
  assert.deepEqual(splitTop("1px solid rgba(0, 0, 0, 0.5)", " "), ["1px", "solid", "rgba(0, 0, 0, 0.5)"]);
  assert.deepEqual(splitTop("repeat(3, 1fr) 200px", " "), ["repeat(3, 1fr)", "200px"]);
  assert.deepEqual(splitTop("linear-gradient(90deg, #fff 0%, #000 100%), url(a.png) center / cover no-repeat", ","), [
    "linear-gradient(90deg, #fff 0%, #000 100%)",
    "url(a.png) center / cover no-repeat",
  ]);
  assert.deepEqual(splitTop("", ","), []);
});

test("parseFunction: name and top-level arguments", () => {
  assert.deepEqual(parseFunction("linear-gradient(180deg, rgb(1, 2, 3) 0%, var(--x) 100%)"), {
    name: "linear-gradient",
    args: ["180deg", "rgb(1, 2, 3) 0%", "var(--x) 100%"],
  });
  assert.deepEqual(parseFunction("Radial-Gradient(circle, red, blue)")?.name, "radial-gradient");
  assert.equal(parseFunction("red"), null);
  assert.equal(parseFunction("linear-gradient(red, blue), url(a.png)"), null, "two layers aren't one function");
});

test("leadingUrl", () => {
  assert.deepEqual(leadingUrl('url("/assets/a b.png") center / cover no-repeat'), {
    url: "/assets/a b.png",
    rest: "center / cover no-repeat",
  });
  assert.deepEqual(leadingUrl("url(x.png)"), { url: "x.png", rest: "" });
  assert.equal(leadingUrl("red"), null);
});

test("parseDeclarations: url() with semicolons, quotes, !important, comments, later ones win", () => {
  const d = parseDeclarations(
    `background: url("data:image/png;base64,AAA"); font-family: "A;B", sans-serif; color: red !important; /* note */ color:blue; --x: { a: b }`,
  );
  assert.deepEqual(
    d.map(([p]) => p),
    ["background", "font-family", "color", "--x"],
  );
  assert.equal(d[0][1], `url("data:image/png;base64,AAA")`);
  assert.equal(d[1][1], `"A;B", sans-serif`);
  assert.equal(d[2][1], "blue");
  assert.deepEqual(parseDeclarations("COLOR: Red"), [["color", "Red"]]);
});

test("rewriteMedia changes only @media heads", () => {
  const css = `.a { color: red }\n@media (max-width: 600px) {\n  .a { color: blue }\n}\n@media print { .b { x: y } }`;
  const out = rewriteMedia(css, (q) => (/width/.test(q) ? `@container frame ${q}` : null));
  assert.equal(out, `.a { color: red }\n@container frame (max-width: 600px) {\n  .a { color: blue }\n}\n@media print { .b { x: y } }`);
});
