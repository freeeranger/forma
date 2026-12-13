/** Dragging assets (components, icons, images) from the Assets panel onto the canvas, or clicking to insert. */
import { apiUrl } from "../../lib/api";
import { insertInstance, placeHTMLAt, placeInstance } from "../../canvas/gestures";
import { viewportEl } from "../../canvas/geometry";
import { hitAtPoint } from "../../canvas/selection";
import { frameHosts, elementFor } from "../../canvas/renderer";
import { undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";

export const ASSET_TYPE = "application/x-design-asset";
export type Asset = { kind: "component"; id: string } | { kind: "icon"; name: string } | { kind: "image"; src: string; name: string };

export async function iconMarkup(name: string, size = 24): Promise<string> {
  const res = await fetch(apiUrl(`/api/icons/svg?name=${encodeURIComponent(name)}&size=${size}`));
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Icon not found.");
  return (await res.text()).replace("<svg", `<svg style="flex-shrink: 0"`);
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export async function dropAsset(asset: Asset, client: { x: number; y: number }, hit: string | null) {
  try {
    if (asset.kind === "component") placeInstance(asset.id, client, hit);
    else if (asset.kind === "icon") placeHTMLAt(await iconMarkup(asset.name), client, hit, asset.name);
    else {
      const html = `<img data-name="${escAttr(asset.name)}" src="${escAttr(asset.src)}" alt="" style="width: 320px; height: auto; object-fit: cover">`;
      placeHTMLAt(html, client, hit, asset.name);
    }
    undoManager.stopCapturing();
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

/** Click to insert: into the selected container, else the middle of the view. Instances never land on other layers. */
export function insertAsset(asset: Asset) {
  if (asset.kind === "component") {
    try {
      insertInstance(asset.id);
    } catch (e) {
      useEditor.getState().notify((e as Error).message);
    }
    return;
  }
  const sel = useEditor.getState().selection[0];
  const el = sel ? elementFor(sel) : null;
  let point: { x: number; y: number };
  if (el) {
    const r = el.getBoundingClientRect();
    point = { x: r.left + Math.min(16, r.width / 2), y: r.top + Math.min(16, r.height / 2) };
  } else {
    const vr = viewportEl().getBoundingClientRect();
    point = { x: vr.left + vr.width / 2, y: vr.top + vr.height / 2 };
  }
  void dropAsset(asset, point, el ? sel : hitAtPoint(point.x, point.y, frameHosts()));
}
