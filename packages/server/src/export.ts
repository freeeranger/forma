/**
 * Export layers as image files (PNG, JPG) or PDF for people, from the same
 * headless Chromium render as agents' pictures (view.ts), so fonts, tokens
 * and themes come out exactly as designed. One layer answers with its file;
 * several answer with a zip, one file each (written here: a zip needs only
 * deflate and a CRC, not a dependency). SVG isn't offered: layers are HTML
 * and CSS, not vector shapes, so an "SVG" would only wrap a picture.
 */
import { deflateRawSync } from "node:zlib";
import type { Request, Response } from "express";
import { getNode, layerName } from "@design/core";
import { withView, type ViewSource } from "./view";

export type ExportFormat = "png" | "jpg" | "pdf";
const TYPES: Record<ExportFormat, string> = { png: "image/png", jpg: "image/jpeg", pdf: "application/pdf" };
const MAX_LAYERS = 50;
/** Longest side of an exported image, in pixels; bigger exports are scaled down to fit. */
const MAX_SIDE = 10_000;

export type ExportFile = { name: string; data: Buffer };

/** Render each layer to a file. Raster scales are capped so no side passes MAX_SIDE pixels. */
export async function exportLayers(src: ViewSource, ids: string[], format: ExportFormat, scale: number): Promise<ExportFile[]> {
  const names = new Set<string>();
  const out: ExportFile[] = [];
  const fileName = (id: string, s: number) => {
    const base =
      layerName(src.doc, id)
        // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters aren't allowed in file names
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
        .trim()
        .slice(0, 80) || "Layer";
    const suffix = format !== "pdf" && s !== 1 ? `@${+s.toFixed(2)}x` : "";
    let name = `${base}${suffix}.${format}`;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}${suffix}.${format}`;
    names.add(name.toLowerCase());
    return name;
  };
  const tooBig: { id: string; scale: number }[] = [];
  await withView(src, ids, { scale }, async (v) => {
    for (const id of ids) {
      const box = format === "pdf" ? null : await v.box(id);
      if (box && Math.max(box.width, box.height) * scale > MAX_SIDE) {
        tooBig.push({ id, scale: MAX_SIDE / Math.max(box.width, box.height) });
        continue;
      }
      out.push({ name: fileName(id, scale), data: await v.exportFile(id, format) });
    }
  });
  for (const t of tooBig) {
    await withView(src, [t.id], { scale: t.scale }, async (v) =>
      out.push({ name: fileName(t.id, t.scale), data: await v.exportFile(t.id, format) }),
    );
  }
  return out;
}

/** GET /api/export?ids=a,b&format=png&scale=2: one file, or a zip for several layers. */
export function exportHandler(src: () => ViewSource) {
  return async (req: Request, res: Response) => {
    const s = src();
    const ids = [
      ...new Set(
        String(req.query.ids ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ];
    const format = String(req.query.format ?? "png")
      .toLowerCase()
      .replace("jpeg", "jpg") as ExportFormat;
    const scale = Number(req.query.scale ?? 1);
    if (!ids.length) return void res.status(400).json({ error: "Choose layers to export." });
    if (ids.length > MAX_LAYERS) return void res.status(400).json({ error: `Export up to ${MAX_LAYERS} layers at a time.` });
    if (!TYPES[format]) return void res.status(400).json({ error: "Export as PNG, JPG or PDF." });
    if (!(scale >= 0.1 && scale <= 4)) return void res.status(400).json({ error: "Scale must be between 0.1x and 4x." });
    const missing = ids.find((id) => getNode(s.doc, id)?.get("type") !== "element");
    if (missing) return void res.status(404).json({ error: `No layer "${missing}".` });

    const files = await exportLayers(s, ids, format, scale);
    const one = files.length === 1 ? files[0] : null;
    const name = one ? one.name : "Export.zip";
    res
      .set({
        "content-type": one ? TYPES[format] : "application/zip",
        "content-disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "no-store",
      })
      .send(one ? one.data : zip(files));
  };
}

// ---------- zip ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip archive (deflated entries, UTF-8 names). */
export function zip(files: ExportFile[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const packed = deflateRawSync(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(0x00210000, 10); // time 00:00, date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(0x00210000, 12);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(f.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
