/**
 * Smoke test of the MCP loop: draws a frame, edits it, renders and inspects it, and checks the
 * outline and the selection.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, test } from "./support/fixtures";
import { seedSmokeCard, textOf } from "./support/seed";

test("the MCP loop: draw, edit, render, inspect", async ({ mcp, out }) => {
  const { client, raw } = mcp;
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    check(!r.isError, `${name} succeeds${r.isError ? `: ${r.content[0]?.text}` : ""}`);
    return r.content;
  };

  let frameId = "";
  let cta = "";
  await test.step("tools and instructions", async () => {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    check(
      ["draw", "edit", "outline", "render", "inspect", "selection"].every((t) => tools.includes(t)),
      `the server lists its tools (${tools.join(", ")})`,
    );
    check(!!client.getInstructions(), "the server gives agents instructions");
  });

  await test.step("draw and edit", async () => {
    const seeded = await seedSmokeCard(raw);
    ({ frameId, cta } = seeded);
    check(
      seeded.drawn.some((c) => c.type === "image"),
      "draw should answer with a picture",
    );
    check(/^\w+$/.test(frameId) && /^\w+$/.test(cta), `draw names the frame and its layers (#${frameId}, CTA #${cta})`);
    check(textOf(seeded.edited).length > 0, "edit answers");
  });

  await test.step("outline", async () => {
    const outline = textOf(await ok("outline"));
    check(outline.includes(`"Smoke / Card" #${frameId}`), "the outline lists the frame");
    check(
      new RegExp(`"CTA" #${cta}.*Start free trial`).test(textOf(await ok("outline", { id: frameId }))),
      "…and its layers, with the edit applied",
    );
  });

  await test.step("render", async () => {
    const rendered = await ok("render", { id: frameId });
    const img = rendered.find((c) => c.type === "image");
    check(!!img?.data && img.data.length > 1000, `render answers with a picture (${img?.data?.length} base64 bytes)`);
    mkdirSync(out, { recursive: true });
    if (img?.data) writeFileSync(join(out, "smoke.png"), Buffer.from(img.data, "base64"));
  });

  await test.step("inspect and selection", async () => {
    const inspected = textOf(await ok("inspect", { id: frameId }));
    check(inspected.includes("Smoke / Card"), "inspect describes the frame");
    check(textOf(await ok("selection")).length > 0, "selection answers");
  });
});
