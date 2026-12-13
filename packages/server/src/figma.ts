/**
 * Figma import, network side: fetch a file through Figma's REST API,
 * download its image fills and SVG exports of its vectors, and hand
 * everything to the pure converter in core (convertFigma).
 */
import { convertFigma, figmaNeeds, parseFigmaUrl, type FigmaFile, type FigmaImport } from "@design/core";

const API = "https://api.figma.com";
/** Node ids per SVG export request. */
const SVG_BATCH = 50;
/** Parallel downloads. */
const PARALLEL = 6;

export type FigmaFetchOptions = {
  /** Store downloaded image bytes; returns the src frames use (e.g. ../assets/abc.png). */
  saveAsset: (data: Buffer, contentType: string) => Promise<string>;
  fetch?: typeof fetch;
  /** Layer id prefix (default "fg"); pass a fresh one when the design may already hold this file. */
  idPrefix?: string;
};

export async function fetchFigmaImport(urlOrKey: string, token: string, opts: FigmaFetchOptions): Promise<FigmaImport> {
  const { key, nodeId } = parseFigmaUrl(urlOrKey);
  const f = opts.fetch ?? fetch;
  // Personal access tokens go in X-Figma-Token; OAuth tokens (figu_…) are bearer tokens.
  const headers: Record<string, string> = token.startsWith("figu_") ? { Authorization: `Bearer ${token}` } : { "X-Figma-Token": token };

  const api = async <T>(path: string): Promise<T> => {
    let res: Response;
    try {
      res = await f(API + path, { headers });
    } catch (e) {
      throw new Error(`Couldn't reach the Figma API: ${(e as Error).message}`);
    }
    if (res.ok) return (await res.json()) as T;
    const detail = await errorDetail(res);
    const suffix = detail ? ` Figma said: ${detail}` : "";
    if (res.status === 403) {
      throw new Error(
        `Figma refused the access token (403). Check that it is valid, not expired, and has the file_content:read scope (Figma → Settings → Security → Personal access tokens).${suffix}`,
      );
    }
    if (res.status === 404) {
      throw new Error(`Figma file not found (404). Check the URL, and that the token's account can open the file.${suffix}`);
    }
    if (res.status === 429) {
      const wait = res.headers.get("retry-after");
      throw new Error(`Figma's rate limit was hit (429)${wait ? `; try again in ${wait}s` : "; try again in a minute"}.`);
    }
    throw new Error(`Figma API request ${path.split("?")[0]} failed (${res.status}).${suffix}`);
  };

  const download = async (url: string): Promise<Response> => {
    const res = await f(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };

  const nodeIds = nodeId ? [nodeId] : undefined;
  // With ids, Figma returns only those nodes and their ancestors (so page names and positions stay intact).
  const file = await api<FigmaFile>(`/v1/files/${encodeURIComponent(key)}${nodeId ? `?ids=${encodeURIComponent(nodeId)}` : ""}`);
  if (!file?.document) throw new Error("Unexpected response from Figma: no document in the file.");
  const needs = figmaNeeds(file, { nodeIds });
  const warnings: string[] = [];

  const images: Record<string, string> = {};
  if (needs.imageRefs.length) {
    const fills = await api<{ meta?: { images?: Record<string, string | null> } }>(`/v1/files/${encodeURIComponent(key)}/images`);
    await pool(needs.imageRefs, PARALLEL, async (ref) => {
      const url = fills.meta?.images?.[ref];
      if (!url) return;
      try {
        const res = await download(url);
        const data = Buffer.from(await res.arrayBuffer());
        const type = res.headers.get("content-type")?.split(";")[0].trim() || sniffImage(data);
        images[ref] = await opts.saveAsset(data, type);
      } catch (e) {
        warnings.push(`Couldn't download an image fill (${ref}): ${(e as Error).message}`);
      }
    });
  }

  const svgUrls: [string, string][] = [];
  for (let i = 0; i < needs.svgNodeIds.length; i += SVG_BATCH) {
    const ids = needs.svgNodeIds.slice(i, i + SVG_BATCH);
    const query = `ids=${encodeURIComponent(ids.join(","))}&format=svg&use_absolute_bounds=true&svg_simplify_stroke=true`;
    try {
      const r = await api<{ err?: string | null; images?: Record<string, string | null> }>(
        `/v1/images/${encodeURIComponent(key)}?${query}`,
      );
      if (r.err) warnings.push(`Figma couldn't export some vectors: ${r.err}`);
      for (const [id, url] of Object.entries(r.images ?? {})) if (url) svgUrls.push([id, url]);
    } catch (e) {
      if (/\((403|404)\)/.test((e as Error).message)) throw e;
      warnings.push(`Vector export failed for ${ids.length} layers: ${(e as Error).message}`);
    }
  }
  const svgs: Record<string, string> = {};
  await pool(svgUrls, PARALLEL, async ([id, url]) => {
    try {
      svgs[id] = await (await download(url)).text();
    } catch (e) {
      warnings.push(`Couldn't download the SVG export of ${id}: ${(e as Error).message}`);
    }
  });

  const out = convertFigma(file, { images, svgs }, { nodeIds, idPrefix: opts.idPrefix });
  return { ...out, warnings: [...new Set([...warnings, ...out.warnings])] };
}

async function errorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { err?: string; message?: string };
    return body.err ?? body.message ?? "";
  } catch {
    return text.slice(0, 200).trim();
  }
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

function sniffImage(b: Buffer): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 3).toString() === "GIF") return "image/gif";
  if (b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return "application/octet-stream";
}
