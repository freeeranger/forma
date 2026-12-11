/**
 * Icon search through Iconify (200,000+ open-source icons). Icons are
 * inserted as inline SVG with currentColor, so they recolor with text color.
 */
const API = "https://api.iconify.design";
export const ICON_SETS = ["lucide", "tabler", "ph", "mdi", "material-symbols", "heroicons", "ri", "solar"];

const cache = new Map<string, string>();

export type IconSearch = { icons: string[]; total: number };

export async function searchIcons(query: string, opts: { limit?: number; prefixes?: string[] } = {}): Promise<IconSearch> {
  const q = query.trim();
  if (!q) return { icons: [], total: 0 };
  const params = new URLSearchParams({ query: q, limit: String(Math.min(Math.max(opts.limit ?? 48, 1), 999)) });
  if (opts.prefixes?.length) params.set("prefixes", opts.prefixes.join(","));
  const res = await fetch(`${API}/search?${params}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Icon search failed (${res.status}).`);
  const data = (await res.json()) as { icons?: string[]; total?: number };
  return { icons: data.icons ?? [], total: data.total ?? 0 };
}

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

/** The SVG markup of an icon like "lucide:arrow-right", sized to `size` px. */
export async function iconSvg(name: string, size = 24): Promise<string> {
  if (!NAME.test(name)) throw new Error(`"${name}" isn't an icon name. Use prefix:name, e.g. lucide:arrow-right (search_icons finds them).`);
  let svg = cache.get(name);
  if (!svg) {
    const [prefix, icon] = name.split(":");
    const res = await fetch(`${API}/${prefix}/${icon}.svg`, { signal: AbortSignal.timeout(10_000) });
    const text = await res.text();
    if (!res.ok || !text.startsWith("<svg")) throw new Error(`Icon "${name}" not found.`);
    svg = text;
    cache.set(name, svg);
  }
  // Inserting goes through parseHTML, which sanitizes it like any other HTML.
  return svg
    .replace(/\swidth="[^"]*"/, ` width="${size}"`)
    .replace(/\sheight="[^"]*"/, ` height="${size}"`)
    .replace("<svg", `<svg data-name="${name}"`);
}
