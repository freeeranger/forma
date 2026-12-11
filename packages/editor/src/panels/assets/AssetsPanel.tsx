/** Components, icons (Iconify search) and images (the design's assets folder). Drag onto the canvas or click to insert. */
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Component, Search, Upload } from "lucide-react";
import { frameOf, listComponents } from "@design/core";
import { api, apiUrl } from "../../api";
import { uploadImage } from "../../commands";
import { doc } from "../../doc";
import { goToPage } from "../../page";
import { canEdit, useEditor } from "../../state";
import { pageOf } from "@design/core";
import { ASSET_TYPE, insertAsset, type Asset } from "./drag";

const dragProps = (asset: Asset) => ({
  draggable: canEdit(),
  onDragStart: (e: DragEvent) => {
    e.dataTransfer.setData(ASSET_TYPE, JSON.stringify(asset));
    e.dataTransfer.effectAllowed = "copy";
  },
});

function Components() {
  useEditor((s) => s.version);
  const components = listComponents(doc);
  if (!components.length) {
    return <p className="panel-empty">No components yet. Select a layer and press Ctrl+Alt+K (or use “Create component”).</p>;
  }
  return (
    <ul className="asset-list">
      {components.map((c) => (
        <li key={c.id}>
          <button
            className="asset-row"
            title={`Insert ${c.name} (or drag it onto the canvas)`}
            disabled={!canEdit()}
            onClick={() => insertAsset({ kind: "component", id: c.id })}
            {...dragProps({ kind: "component", id: c.id })}
          >
            <Component size={14} className="component-icon" aria-hidden />
            <span className="asset-name">{c.name}</span>
            <span className="muted small">{c.instances}</span>
          </button>
          <button
            className="link-btn small"
            onClick={() => {
              const frame = frameOf(doc, c.id);
              const page = frame ? pageOf(doc, frame) : undefined;
              if (page) goToPage(page, { select: [c.id] });
              else useEditor.getState().select(c.id);
            }}
          >
            Main
          </button>
        </li>
      ))}
    </ul>
  );
}

function Icons() {
  const [query, setQuery] = useState("");
  const [icons, setIcons] = useState<string[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [prefix, setPrefix] = useState("");
  useEffect(() => {
    const q = query.trim();
    if (!q) return setIcons([]);
    setState("loading");
    const t = setTimeout(() => {
      api<{ icons: string[] }>(`/api/icons/search?q=${encodeURIComponent(q)}&prefix=${encodeURIComponent(prefix)}`)
        .then((r) => {
          setIcons(r.icons);
          setState("idle");
        })
        .catch(() => setState("error"));
    }, 250);
    return () => clearTimeout(t);
  }, [query, prefix]);
  return (
    <div className="icon-search">
      <div className="field">
        <span className="field-label"><Search size={12} aria-hidden /></span>
        <input value={query} placeholder="Search 200,000+ icons" aria-label="Search icons" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </div>
      <label className="field is-select">
        <select value={prefix} aria-label="Icon set" onChange={(e) => setPrefix(e.target.value)}>
          <option value="">Popular sets</option>
          {["lucide", "tabler", "ph", "mdi", "material-symbols", "heroicons", "ri", "solar", "simple-icons"].map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      {state === "error" && <p className="panel-empty">Icon search is unavailable (offline?).</p>}
      {state === "loading" && !icons.length && <p className="panel-empty">Searching…</p>}
      <div className="icon-grid" role="list">
        {icons.map((name) => (
          <button
            key={name}
            role="listitem"
            className="icon-cell"
            title={name}
            aria-label={`Insert ${name}`}
            disabled={!canEdit()}
            onClick={() => insertAsset({ kind: "icon", name })}
            {...dragProps({ kind: "icon", name })}
          >
            {/* Iconify serves plain SVG images; shown as <img>, inserted as inline SVG. */}
            <img src={`https://api.iconify.design/${name.replace(":", "/")}.svg?height=20`} alt="" width={20} height={20} loading="lazy" />
          </button>
        ))}
      </div>
      <p className="hint small">Icons from Iconify, with each set's open-source license.</p>
    </div>
  );
}

type AssetFile = { name: string; src: string; size: number };

function Images() {
  const [files, setFiles] = useState<AssetFile[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const notify = useEditor((s) => s.notify);
  const refresh = () => void api<{ assets: AssetFile[] }>("/assets").then((r) => setFiles(r.assets)).catch(() => setFiles([]));
  useEffect(refresh, []);
  return (
    <div>
      {canEdit() && (
        <button className="btn btn-block" onClick={() => input.current?.click()}><Upload size={14} aria-hidden /> Upload image</button>
      )}
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={async (e) => {
        const list = [...(e.target.files ?? [])];
        e.target.value = "";
        try {
          for (const f of list) await uploadImage(f);
        } catch (err) {
          notify(`Upload failed: ${(err as Error).message}`);
        }
        refresh();
      }} />
      {files && files.length === 0 && <p className="panel-empty">No images yet. Paste, drop or upload one.</p>}
      <div className="image-grid" role="list">
        {files?.map((f) => (
          <button
            key={f.name}
            role="listitem"
            className="image-cell"
            title={`${f.name} (${Math.round(f.size / 1024)} KB)`}
            aria-label={`Insert ${f.name}`}
            disabled={!canEdit()}
            onClick={() => insertAsset({ kind: "image", src: f.src, name: f.name.replace(/\.\w+$/, "") })}
            {...dragProps({ kind: "image", src: f.src, name: f.name.replace(/\.\w+$/, "") })}
          >
            <img src={apiUrl(`/assets/${encodeURIComponent(f.name)}`)} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </div>
  );
}

export function AssetsPanel() {
  const [tab, setTab] = useState<"components" | "icons" | "images">("components");
  return (
    <div className="assets-panel">
      <div className="segmented sub-tabs" role="tablist" aria-label="Asset type">
        {(["components", "icons", "images"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-active" : ""} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === "components" && <Components />}
      {tab === "icons" && <Icons />}
      {tab === "images" && <Images />}
    </div>
  );
}
