/**
 * The smoke test's card ("Smoke / Card": a Page with a heading, a paragraph, a CTA button and an
 * absolute Badge), drawn and edited over MCP exactly like smoke.spec.ts does. The editor and
 * features suites start from it.
 */
import type { mcpClient } from "./fixtures";

type Raw = Awaited<ReturnType<typeof mcpClient>>["raw"];
type Content = Awaited<ReturnType<Raw>>["content"];

export const textOf = (c: Content) =>
  c
    .filter((x) => x.type === "text")
    .map((x) => x.text)
    .join("\n");

const CONTEXT = "Smoke test: a small card";

export const SMOKE_CARD = `
    <div data-name="Smoke / Card" style="width: 480px">
    <main data-name="Page" style="display:flex; flex-direction:column; gap:16px; padding:40px; font-family:'Bricolage Grotesque', sans-serif; background: var(--color-surface)">
      <h1 style="font-size:32px; font-weight:700; letter-spacing:-0.02em">Hello, canvas</h1>
      <p style="color: var(--color-muted)">Made over MCP, rendered in a shadow root.</p>
      <button data-name="CTA" style="align-self:flex-start; background: var(--color-primary); color: var(--color-on-primary); padding: 10px 16px; border-radius: var(--radius-sm); font-weight:600">Get started</button>
      <div data-name="Badge" style="position:absolute; right:24px; top:24px; background:#fde047; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:600">New</div>
    </main>
    </div>`;

/** Draw the smoke card and make the smoke test's edit (the CTA becomes a "Start free trial" pill). */
export async function seedSmokeCard(raw: Raw) {
  const ok = async (name: string, args: Record<string, unknown>) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(`${name} failed: ${r.content[0]?.text}`);
    return r.content;
  };
  const drawn = await ok("draw", { context: CONTEXT, html: SMOKE_CARD });
  const frameId = /"Smoke \/ Card" #(\w+)/.exec(textOf(drawn))![1];
  const cta = /CTA #(\w+)/.exec(textOf(drawn))![1];
  const edited = await ok("edit", {
    context: CONTEXT,
    changes: [{ id: cta, style: { "border-radius": "999px", padding: "12px 20px" }, text: "Start free trial" }],
    done: true,
  });
  return { frameId, cta, drawn, edited };
}
