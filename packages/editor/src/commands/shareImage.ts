/**
 * Send a picture of the selected layers (or of the frame in view) from a phone: through the system's share sheet,
 * or as a download where there isn't one. The server draws it, as it does for Export.
 */
import { getNode, layerName } from "@forma/core";
import { apiUrl } from "../lib/api";
import { app, toAppFile } from "../lib/app";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { saveBlob } from "../panels/properties/export";

let busy = false;

export async function shareImage(ids: string[]) {
  const { notify } = useEditor.getState();
  if (busy || !ids.length) return;
  busy = true;
  notify("Making the picture…");
  try {
    // One picture each would be a zip of several, which nobody wants to send: the first one's.
    const id = ids.find((id) => getNode(doc, id)) ?? ids[0];
    const res = await fetch(apiUrl(`/api/export?${new URLSearchParams({ ids: id, format: "png", scale: "2" })}`), {
      credentials: "same-origin",
    });
    if (!res.ok) {
      const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText;
      return notify(
        /playwright install/.test(error)
          ? "Your server needs headless Chromium to make pictures: run npx playwright install chromium on it."
          : `Couldn't make the picture: ${error.split("\n")[0]}`,
      );
    }
    const blob = await res.blob();
    const name = `${
      layerName(doc, id)
        .replace(/[\\/:*?"<>|]+/g, " ")
        .trim() || "Design"
    }.png`;
    useEditor.setState({ toast: null });
    if (app?.can("share")) return await app.share({ title: name, file: await toAppFile(blob, name) });
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      // Closing the share sheet without choosing isn't an error.
      return await navigator.share({ files: [file] }).catch((e: Error) => {
        if (e.name !== "AbortError") return saveBlob(blob, name);
      });
    }
    await saveBlob(blob, name);
    notify(`Saved ${name}`);
  } catch (e) {
    notify(`Couldn't share it: ${(e as Error).message}`);
  } finally {
    busy = false;
  }
}
