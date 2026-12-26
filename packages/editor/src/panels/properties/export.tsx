/**
 * The Export section of the Design tab (Figma-like): format and scale, then
 * one button that downloads the selected layers, one file each (a zip for
 * several). The server renders them in headless Chromium exactly like agents'
 * pictures, so fonts, tokens and themes match. Outside the edit-only part of
 * the panel: viewers can export what they can see.
 */
import { useState } from "react";
import { create } from "zustand";
import { Loader2 } from "@/ui/icons";
import { layerName } from "@forma/core";
import { apiUrl } from "../../lib/api";
import { app, toAppFile } from "../../lib/app";
import { doc } from "../../state/doc";
import { setPanels, useEditor } from "../../state/store";
import { Button } from "@/ui/button";
import { Code } from "../../ui/highlight";
import { Note, Row, Section, SelectField } from "./controls";

type Format = "png" | "jpg" | "pdf";
const FORMATS: { value: Format; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "jpg", label: "JPG" },
  { value: "pdf", label: "PDF" },
];
const SCALES = ["0.5", "1", "2", "3", "4"].map((v) => ({ value: v, label: `${v}x` }));
const INSTALL = "npx playwright install chromium";

/** The chosen format and scale, remembered across selections (and visits, in this browser). */
const KEY = "design.export";
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as { format?: Format; scale?: string };
  } catch {
    return {};
  }
})();
const useSettings = create<{ format: Format; scale: string }>(() => ({
  format: FORMATS.some((f) => f.value === saved.format) ? saved.format! : "png",
  scale: SCALES.some((s) => s.value === saved.scale) ? saved.scale! : "2",
}));
useSettings.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
});

/** Download a response body as a file, with the name the server gave it. */
async function download(res: Response) {
  const cd = res.headers.get("content-disposition") ?? "";
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cd)?.[1] ?? "") || "Export";
  await saveBlob(await res.blob(), name);
  return name;
}

export async function saveBlob(blob: Blob, name: string) {
  // A web view has no downloads.
  if (app?.can("save")) return app.save(await toAppFile(blob, name));
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ExportSection({ ids }: { ids: string[] }) {
  const { format, scale } = useSettings();
  const [busy, setBusy] = useState(false);
  const [missingChromium, setMissingChromium] = useState(false);
  const notify = useEditor((s) => s.notify);
  const what = ids.length === 1 ? layerName(doc, ids[0]) : `${ids.length} layers`;

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ ids: ids.join(","), format, scale: format === "pdf" ? "1" : scale });
      const res = await fetch(apiUrl(`/api/export?${q}`), { credentials: "same-origin" });
      if (!res.ok) {
        const msg = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText;
        const noChromium = /playwright install/.test(msg);
        setMissingChromium(noChromium);
        notify(noChromium ? "Export needs headless Chromium. See the Export section." : `Couldn't export: ${msg.split("\n")[0]}`);
        return;
      }
      setMissingChromium(false);
      notify(`Exported ${await download(res)}`);
    } catch (e) {
      notify(`Couldn't export: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    // `export-section`: a hook for revealExport and tests.
    <div className="export-section">
      <Section title="Export">
        <Row>
          {format === "pdf" ? (
            <p className="px-2 text-xs text-muted-foreground" title="PDF keeps text and shapes sharp at any size">
              Vector
            </p>
          ) : (
            <SelectField label="Scale" value={scale} options={SCALES} onChange={(v) => useSettings.setState({ scale: v })} />
          )}
          <SelectField
            title="Format. SVG isn't offered: layers are HTML and CSS, not vector shapes; PDF keeps them sharp."
            value={format}
            options={FORMATS}
            onChange={(v) => useSettings.setState({ format: v as Format })}
          />
        </Row>
        <Button
          variant="secondary"
          className="export-run w-full"
          onClick={run}
          aria-busy={busy}
          title={`Download ${what} as ${format.toUpperCase()}`}
        >
          {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
          <span className="truncate">{busy ? "Exporting…" : `Export ${what}`}</span>
        </Button>
        {ids.length > 1 && <Note>One file per layer, in a zip.</Note>}
        {missingChromium && (
          <Note className="flex flex-col gap-1">
            Export renders with headless Chromium. Install it once, then try again:
            <Code code={INSTALL} lang="shell" className="text-code" />
          </Note>
        )}
      </Section>
    </div>
  );
}

/** Export… (Mod+Shift+E): show the Export section and put focus on its button (Enter exports). */
export function revealExport() {
  useEditor.getState().set({ rightTab: "design", commentsOpen: false });
  setPanels({ right: true });
  let tries = 0;
  const focus = () => {
    const btn = document.querySelector<HTMLButtonElement>(".export-section .export-run");
    if (!btn) return void (tries++ < 10 && requestAnimationFrame(focus));
    btn.scrollIntoView({ block: "nearest" });
    btn.focus();
  };
  requestAnimationFrame(focus);
}
