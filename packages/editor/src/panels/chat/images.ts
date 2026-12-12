/**
 * Images attached to a chat message: checked, downscaled in the browser
 * (models read ~1600px fine, and it keeps requests small), and given a small
 * thumbnail, which is all the transcript keeps (localStorage is small, and
 * images never go into the design folder).
 */

export type ImageType = "image/png" | "image/jpeg" | "image/webp";
/** An image ready to send: full (downscaled) data for the model, a thumbnail for the transcript. */
export type Attachment = { id: string; name: string; mediaType: ImageType; data: string; thumb: string };

export const MAX_IMAGES = 4;
const MAX_SIDE = 1600;
const THUMB_SIDE = 160;
/** Bigger than this (base64), a PNG goes as JPEG instead. */
const MAX_CHARS = 5_000_000;
const TYPES: ImageType[] = ["image/png", "image/jpeg", "image/webp"];

const uid = () => Math.random().toString(36).slice(2, 10);

/** Image files among dropped or pasted items, plus what was refused and why. */
export function pickImages(files: Iterable<File>, room: number): { files: File[]; errors: string[] } {
  const ok: File[] = [];
  const errors: string[] = [];
  for (const f of files) {
    if (!TYPES.includes(f.type as ImageType)) {
      errors.push(`“${f.name || "That file"}” can't be attached: use PNG, JPEG or WebP images.`);
      continue;
    }
    if (ok.length >= room) {
      errors.push(`Up to ${MAX_IMAGES} images per message.`);
      break;
    }
    ok.push(f);
  }
  return { files: ok, errors: [...new Set(errors)] };
}

function canvasFor(bitmap: ImageBitmap, side: number) {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, scaled: scale < 1 };
}

/** JPEG has no transparency: put what's see-through on white first (not black). */
function onWhite(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

const base64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Downscale (only when needed) and make a thumbnail. Throws a message for the person if the image can't be read. */
export async function prepareImage(file: File): Promise<Attachment> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`“${file.name || "That image"}” couldn't be read.`);
  }
  try {
    let mediaType = file.type as ImageType;
    const big = canvasFor(bitmap, MAX_SIDE);
    let data = big.scaled ? base64(big.canvas.toDataURL(mediaType, 0.9)) : await fileBase64(file);
    if (data.length > MAX_CHARS) {
      // A huge PNG (a photo saved as PNG): JPEG says the same in a fraction of the size.
      mediaType = "image/jpeg";
      data = base64(onWhite(big.canvas).toDataURL(mediaType, 0.85));
    }
    const small = canvasFor(bitmap, THUMB_SIDE).canvas;
    let thumb = small.toDataURL("image/webp", 0.8);
    // Browsers without a WebP encoder hand back a PNG, several times bigger: use JPEG (on white) there.
    if (!thumb.startsWith("data:image/webp")) thumb = onWhite(small).toDataURL("image/jpeg", 0.75);
    return { id: uid(), name: file.name || "Pasted image", mediaType, data, thumb };
  } finally {
    bitmap.close();
  }
}
