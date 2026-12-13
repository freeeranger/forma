/** Components: list them, make them (with variants). */
import { z } from "zod";
import {
  createComponent,
  layerName,
  listComponents,
  addVariant,
  componentProps,
  createComponentSet,
  formatVariant,
  isComponent,
  listComponentSets,
  parseVariant,
  setOfMain,
  variantOf,
  variantProps,
  variantsOf,
} from "@design/core";
import { lines, text, tool } from "./registry";
import { requireLayer } from "./shared";

// ---------- components ----------

tool({
  name: "components",
  title: "Components",
  description: "Main components and component sets (variants) with their ids, properties, where they are and how many instances use them.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => {
    const doc = ws.doc;
    const list = listComponents(doc);
    if (!list.length) return text("No components yet. make_component turns a layer into one.");
    const count = (n: number) => `${n} instance${n === 1 ? "" : "s"}`;
    const where = (f: string | undefined) => (f ? `, in frame "${layerName(doc, f)}"` : "");
    const props = (id: string) => {
      const p = componentProps(doc, id);
      return p.length ? `; props: ${p.map((x) => `${x.name} (${x.type})`).join(", ")}` : "";
    };
    const out: string[] = [];
    for (const s of listComponentSets(doc)) {
      out.push(
        `set "${s.name}" #${s.id} (${s.props.map((p) => `${p.name}: ${p.values.join("|")}`).join("; ")}): ${count(s.instances)}${where(s.frame)}${s.variants[0] ? props(s.variants[0].id) : ""}`,
      );
      s.variants.forEach((v, i) => {
        out.push(`  variant "${formatVariant(v.values)}" #${v.id}${i ? "" : " (default)"}: ${count(v.instances)}`);
      });
    }
    for (const c of list) if (!c.set) out.push(`component "${c.name}" #${c.id}: ${count(c.instances)}${where(c.frame)}${props(c.id)}`);
    return text(out.join("\n"));
  },
});

tool({
  name: "make_component",
  title: "Make component",
  description:
    'Turn a layer into a main component. Place instances with <div data-instance="<id>"></div> in draw, or turn existing ' +
    "layers into instances with edit { id, instance_of }. Editing the main updates every instance; edits inside an instance are overrides. " +
    'Variants: variants combines layers into one component set ({ "<id>": "Size=Small", "<id2>": "Size=Large" }); add_variants ' +
    "duplicates main id as new variants. A set's id places its default (first) variant.",
  input: {
    id: z.string().optional().describe("The layer to make a main; with add_variants, the main to copy"),
    name: z.string().optional().describe("Component (or set) name"),
    variants: z
      .record(z.string(), z.string())
      .optional()
      .describe('Layer id → its variant values, e.g. "Size=Small, State=Default": combined into one set'),
    add_variants: z
      .array(z.string())
      .min(1)
      .max(20)
      .optional()
      .describe('New variants copied from main id, one per values string, e.g. ["Size=Large"]'),
  },
  run: ({ id, name, variants, add_variants }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if (!id && !variants) throw new Error("Give id (a layer to make a component) or variants (layers to combine into a set).");
    const notes: string[] = [];
    let main = id;
    if (variants) {
      const ids = Object.keys(variants);
      ids.forEach((v) => {
        requireLayer(ctx, v);
      });
      const r = createComponentSet(doc, ids, origin, { name, values: variants });
      notes.push(...r.warnings.map((w) => `Note: ${w}`));
      main = main ?? ids[0];
    } else if (id) {
      requireLayer(ctx, id);
      if (!isComponent(doc, id) || !add_variants) createComponent(doc, id, origin, name);
    }
    if (add_variants && main) {
      for (const v of add_variants)
        notes.push(...addVariant(doc, main, origin, Object.fromEntries(parseVariant(v))).warnings.map((w) => `Note: ${w}`));
    }
    const set = main ? setOfMain(doc, main) : undefined;
    if (!set) return lines(`"${layerName(doc, main!)}" #${main} is now a component.`, ...notes);
    const props = variantProps(doc, set)
      .map((p) => `${p.name}: ${p.values.join("|")}`)
      .join("; ");
    return lines(
      `Component set "${layerName(doc, set)}" #${set} (${props}):`,
      ...variantsOf(doc, set).map((m, i) => `  variant "${formatVariant(variantOf(doc, m))}" #${m}${i ? "" : " (default)"}`),
      ...notes,
      `Place it with <div data-instance="${set}"></div>; switch with edit { id: <instance>, props: { ${variantProps(doc, set)[0]?.name ?? "Size"}: "…" } }.`,
    );
  },
});
