/**
 * The Figma import pipeline, offline: the core fixture served as a mocked Figma API. Checks the
 * requests made, asset downloads, SVG batching, and error messages.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fetchFigmaImport } from "./figma";

const fixture = JSON.parse(readFileSync(new URL("../../core/src/fixtures/figma-file.json", import.meta.url), "utf8"));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const svg = (id: string) =>
  `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path id="p" d="M0 0h16" data-node="${id}"/></svg>`;

type Mock = { fetch: typeof fetch; calls: { url: string; token?: string }[] };

function mockFigma(file: unknown, opts: { status?: number; nullSvg?: string } = {}): Mock {
  const calls: Mock["calls"] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const token = (init?.headers as Record<string, string> | undefined)?.["X-Figma-Token"];
    calls.push({ url: url.toString(), token });
    if (url.hostname === "api.figma.com") {
      if (opts.status) return json({ status: opts.status, err: opts.status === 403 ? "Invalid token" : "Not found" }, opts.status);
      if (/^\/v1\/files\/[^/]+$/.test(url.pathname)) return json(file);
      if (/^\/v1\/files\/[^/]+\/images$/.test(url.pathname)) {
        return json({
          error: false,
          status: 200,
          meta: { images: { "img-hero": "https://s3.example/hero", "img-texture": "https://s3.example/texture" } },
        });
      }
      if (url.pathname.startsWith("/v1/images/")) {
        assert.equal(url.searchParams.get("format"), "svg");
        assert.equal(url.searchParams.get("use_absolute_bounds"), "true");
        const ids = url.searchParams.get("ids")!.split(",");
        assert.ok(ids.length <= 50, "export batches hold at most 50 ids");
        return json({
          err: null,
          images: Object.fromEntries(
            ids.map((id) => [id, id === opts.nullSvg ? null : `https://s3.example/svg/${encodeURIComponent(id)}`]),
          ),
        });
      }
    }
    if (url.hostname === "s3.example") {
      if (url.pathname.startsWith("/svg/"))
        return new Response(svg(decodeURIComponent(url.pathname.slice(5))), { headers: { "content-type": "image/svg+xml" } });
      return new Response(PNG, { headers: { "content-type": "image/png" } });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetch: fetchMock, calls };
}

/** Records the assets saved, and answers with a path like the server's asset store. */
function assetStore() {
  const saved: { type: string; size: number }[] = [];
  const saveAsset = async (data: Buffer, type: string) => {
    saved.push({ type, size: data.length });
    return `../assets/img${saved.length}.png`;
  };
  return { saved, saveAsset };
}

test("figma import: a whole file: pages, images, inline SVGs", async () => {
  const { saved, saveAsset } = assetStore();
  const m = mockFigma(fixture);
  const out = await fetchFigmaImport("https://www.figma.com/design/KEY1234567890/Landing?t=abc", "figd_secret", {
    saveAsset,
    fetch: m.fetch,
  });
  assert.deepEqual(
    out.pages.map((p) => [p.name, p.frames.map((f) => f.name)]),
    [
      ["Home", ["Landing"]],
      ["Components", ["Button", "Mobile home"]],
    ],
  );
  const api = m.calls.filter((c) => c.url.startsWith("https://api.figma.com"));
  assert.ok(
    api.every((c) => c.token === "figd_secret"),
    "token sent to the API",
  );
  assert.ok(
    m.calls.filter((c) => !c.url.startsWith("https://api.figma.com")).every((c) => !c.token),
    "token not sent to asset hosts",
  );
  assert.equal(api[0].url, "https://api.figma.com/v1/files/KEY1234567890");
  assert.equal(api.filter((c) => c.url.includes("/v1/images/")).length, 1);
  assert.deepEqual(
    saved.map((s) => s.type),
    ["image/png", "image/png"],
  );
  const landing = out.pages[0].frames[0].html;
  assert.match(landing, /<img data-id="fg1-10" data-name="Photo" src="..\/assets\/img\d.png"/);
  assert.match(landing, /url\(&quot;..\/assets\/img\d.png&quot;\) center \/ contain no-repeat/);
  assert.match(
    landing,
    /<svg data-id="fg1-12" data-name="Logo" viewBox="0 0 16 16"[^>]*><path id="fg1-12-p" d="M0 0h16" data-node="1:12"\/><\/svg>/,
  );
  assert.match(landing, /data-instance="fg3-1"/);
  assert.deepEqual(out.warnings, [
    `Main component "Link button" is not in this file (library component?): its instances were imported as plain layers.`,
  ]);
});

test("figma import: node-id in the URL imports only that node", async () => {
  const { saveAsset } = assetStore();
  const m = mockFigma(fixture);
  const out = await fetchFigmaImport("https://www.figma.com/file/KEY1234567890/x?node-id=4-2", "figd_secret", {
    saveAsset,
    fetch: m.fetch,
  });
  assert.equal(m.calls[0].url, "https://api.figma.com/v1/files/KEY1234567890?ids=4%3A2");
  assert.deepEqual(
    out.pages.map((p) => [p.name, p.frames.map((f) => f.name)]),
    [["Components", ["Mobile home"]]],
  );
  const exports = m.calls.filter((c) => c.url.includes("/v1/images/")).map((c) => new URL(c.url).searchParams.get("ids"));
  assert.deepEqual(exports, ["I4:4;3:3"], "only that node's vectors are exported");
  assert.ok(!m.calls.some((c) => c.url.endsWith("/images")), "no image fills to fetch");
});

test("figma import: SVG exports are batched (≤ 50 ids per request)", async () => {
  const { saveAsset } = assetStore();
  const vectors = Array.from({ length: 120 }, (_, i) => ({
    id: `7:${i}`,
    name: `V${i}`,
    type: "VECTOR",
    absoluteBoundingBox: { x: i * 10, y: 0, width: 8, height: 8 },
    fills: [],
  }));
  const file = {
    name: "Icons",
    document: {
      id: "0:0",
      name: "Doc",
      type: "DOCUMENT",
      children: [
        {
          id: "0:1",
          name: "Icons",
          type: "CANVAS",
          children: [
            {
              id: "6:1",
              name: "Sheet",
              type: "FRAME",
              absoluteBoundingBox: { x: 0, y: 0, width: 1200, height: 10 },
              children: vectors,
            },
          ],
        },
      ],
    },
  };
  const m = mockFigma(file, { nullSvg: "7:5" });
  const out = await fetchFigmaImport("KEY1234567890", "figd_secret", { saveAsset, fetch: m.fetch });
  const batches = m.calls
    .filter((c) => c.url.includes("/v1/images/"))
    .map((c) => new URL(c.url).searchParams.get("ids")!.split(",").length);
  assert.deepEqual(batches, [50, 50, 20]);
  assert.equal(out.pages[0].frames[0].html.match(/<svg /g)?.length, 119);
  assert.match(out.warnings.join("\n"), /Missing SVG export for vector layer "V5"/);
});

test("figma import: 403 explains the token problem", async () => {
  const { saveAsset } = assetStore();
  const m = mockFigma(fixture, { status: 403 });
  await assert.rejects(
    fetchFigmaImport("KEY1234567890", "bad", { saveAsset, fetch: m.fetch }),
    /refused the access token \(403\).*Invalid token/,
  );
});

test("figma import: 404 explains file access", async () => {
  const { saveAsset } = assetStore();
  const m = mockFigma(fixture, { status: 404 });
  await assert.rejects(fetchFigmaImport("KEY1234567890", "figd_x", { saveAsset, fetch: m.fetch }), /file not found \(404\)/);
});

test("figma import: bad URLs fail before any request", async () => {
  const { saveAsset } = assetStore();
  const m = mockFigma(fixture);
  await assert.rejects(fetchFigmaImport("https://example.com/design/abc", "figd_x", { saveAsset, fetch: m.fetch }), /Not a Figma URL/);
  assert.equal(m.calls.length, 0);
});
