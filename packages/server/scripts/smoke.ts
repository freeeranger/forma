/**
 * End-to-end smoke test of the MCP loop against a running server:
 *   npx tsx packages/server/scripts/smoke.ts [port] [out.png]
 * Draws a frame, edits it, renders and inspects it, and checks the outline.
 */
import { writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const port = process.argv[2] ?? "7777";
const out = process.argv[3];
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as { content: any[]; isError?: boolean };
  if (r.isError) throw new Error(`${name} failed: ${r.content[0]?.text}`);
  return r.content;
};
const textOf = (c: any[]) => c.filter((x) => x.type === "text").map((x) => x.text).join("\n");

const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));
console.log("instructions:", client.getInstructions()?.slice(0, 60) + "…");

const created = await call("draw", {
  context: "Smoke test: a small card",
  html: `
    <div data-name="Smoke / Card" style="width: 480px">
    <main data-name="Page" style="display:flex; flex-direction:column; gap:16px; padding:40px; font-family:'Bricolage Grotesque', sans-serif; background: var(--color-surface)">
      <h1 style="font-size:32px; font-weight:700; letter-spacing:-0.02em">Hello, canvas</h1>
      <p style="color: var(--color-muted)">Made over MCP, rendered in a shadow root.</p>
      <button data-name="CTA" style="align-self:flex-start; background: var(--color-primary); color: var(--color-on-primary); padding: 10px 16px; border-radius: var(--radius-sm); font-weight:600">Get started</button>
      <div data-name="Badge" style="position:absolute; right:24px; top:24px; background:#fde047; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:600">New</div>
    </main>
    </div>`,
});
console.log(textOf(created));
if (!created.some((c) => c.type === "image")) throw new Error("draw should answer with a picture");
const frameId = /"Smoke \/ Card" #(\w+)/.exec(textOf(created))![1];
const cta = /CTA #(\w+)/.exec(textOf(created))![1];

console.log(textOf(await call("outline")));
const edited = await call("edit", {
  context: "Smoke test: a small card",
  changes: [{ id: cta, style: { "border-radius": "999px", padding: "12px 20px" }, text: "Start free trial" }],
  done: true,
});
console.log(textOf(edited));

const rendered = await call("render", { id: frameId });
const img = rendered.find((c) => c.type === "image");
console.log(textOf(rendered), "base64 bytes:", img?.data.length);
if (out && img) writeFileSync(out, Buffer.from(img.data, "base64"));

console.log(textOf(await call("inspect", { id: frameId })).split("\n").slice(0, 4).join("\n"));
console.log("selection:", textOf(await call("selection")));
console.log("OK frame", frameId);
await client.close();
