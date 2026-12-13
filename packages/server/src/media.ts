/**
 * Pictures and icons for agents: openly licensed photo search (Openverse, no
 * key needed) and data-icon placeholders in drawn HTML, swapped for real
 * inline SVG icons from Iconify before the HTML reaches the document.
 */
import { iconSvg } from "./icons";
import { fetchPublic } from "./net";

export type FoundImage = { url: string; width?: number; height?: number; title: string; credit: string; license: string; page?: string };

/**
 * Search, retrying once when the service is slow, and with fewer words when a
 * specific query finds nothing ("ceramic pour-over coffee set" → "ceramic pour-over coffee" → …).
 */
export async function findImages(query: string, opts: { shape?: "wide" | "tall" | "square"; limit?: number } = {}): Promise<FoundImage[]> {
  const words = query.trim().split(/\s+/);
  for (let n = words.length; n >= Math.min(2, words.length); n--) {
    const found = await searchOnce(words.slice(0, n).join(" "), opts);
    if (found.length) return found;
  }
  return [];
}

async function searchOnce(query: string, opts: { shape?: "wide" | "tall" | "square"; limit?: number }): Promise<FoundImage[]> {
  const params = new URLSearchParams({ q: query, page_size: String(Math.min(opts.limit ?? 12, 30)), mature: "false" });
  if (opts.shape) params.set("aspect_ratio", opts.shape);
  const url = `https://api.openverse.org/v1/images/?${params}`;
  const { data } = await fetchPublic(url, { accept: "application/json", timeoutMs: 20_000 }).catch(() =>
    fetchPublic(url, { accept: "application/json", timeoutMs: 25_000 }),
  );
  const r = JSON.parse(data.toString("utf8")) as {
    results?: {
      url: string;
      width?: number;
      height?: number;
      title?: string;
      creator?: string;
      license?: string;
      license_version?: string;
      foreign_landing_url?: string;
    }[];
  };
  return (r.results ?? [])
    .filter((x) => /^https:\/\//.test(x.url))
    .map((x) => ({
      url: x.url,
      width: x.width,
      height: x.height,
      title: (x.title ?? "").slice(0, 80),
      credit: x.creator ?? "unknown",
      license: `${(x.license ?? "").toUpperCase()} ${x.license_version ?? ""}`.trim(),
      page: x.foreign_landing_url,
    }));
}

const ICON_RE = /<([a-zA-Z][\w-]*)\b([^>]*?)\sdata-icon\s*=\s*(["'])([^"']+)\3([^>]*?)(\/?)>(\s*<\/\1\s*>)?/g;
const attr = (src: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(["'])([^"']*)\\1`, "i").exec(src)?.[2];

/**
 * Replace <span data-icon="lucide:arrow-right" style="width: 20px; color: …"></span> with the icon as
 * inline SVG (size from data-size or the style's width/height/font-size, default 24; color from `color`).
 */
export async function resolveIcons(html: string): Promise<{ html: string; warnings: string[] }> {
  const warnings: string[] = [];
  const found = [...html.matchAll(ICON_RE)];
  if (!found.length) return { html, warnings };
  const svgs = new Map<string, Promise<string | null>>();
  const sizeOf = (attrs: string) => {
    const explicit = Number(attr(attrs, "data-size"));
    if (explicit > 0) return Math.min(512, explicit);
    const style = attr(attrs, "style") ?? "";
    const px = /(?:^|;)\s*(?:width|height|font-size)\s*:\s*(\d+(?:\.\d+)?)px/.exec(style);
    return px ? Math.min(512, Math.round(Number(px[1]))) : 24;
  };
  for (const m of found) {
    const size = sizeOf(m[2] + m[5]);
    const key = `${m[4]}@${size}`;
    if (!svgs.has(key))
      svgs.set(
        key,
        iconSvg(m[4], size).catch(() => null),
      );
  }
  const resolved = new Map<string, string | null>();
  for (const [k, p] of svgs) resolved.set(k, await p);
  const out = html.replace(
    ICON_RE,
    (all, tag: string, before: string, _q, name: string, after: string, selfClose: string, close: string | undefined) => {
      const attrs = before + after;
      if (!selfClose && close === undefined) {
        warnings.push(`data-icon="${name}" needs an empty element, like <span data-icon="${name}"></span>; left as it was.`);
        return all.replace(/\sdata-icon\s*=\s*(["'])[^"']*\1/, "");
      }
      const svg = resolved.get(`${name}@${sizeOf(attrs)}`);
      if (!svg) {
        warnings.push(`Icon "${name}" not found (find_icons searches them; names look like lucide:arrow-right).`);
        return `<${tag}${attrs}></${tag}>`;
      }
      const style = attr(attrs, "style");
      const label = attr(attrs, "data-name") ?? name.split(":").pop();
      const extra = [
        `data-name="${label}"`,
        ...["data-id", "aria-label", "role"].map((a) => (attr(attrs, a) ? `${a}="${attr(attrs, a)}"` : "")),
      ]
        .filter(Boolean)
        .join(" ");
      return svg.replace(/<svg\b/, `<svg ${extra} style="flex-shrink: 0${style ? `; ${style.replace(/"/g, "'")}` : ""}"`);
    },
  );
  return { html: out, warnings };
}
