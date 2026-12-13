/** Components, icons (Iconify search) and images (the design's assets folder). Drag onto the canvas or click to insert. */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Component, Search, Upload } from "lucide-react";
import { frameOf, listComponents, listComponentSets } from "@design/core";
import { api, apiUrl } from "../../lib/api";
import { uploadImage } from "../../commands/editing";
import { doc } from "../../state/doc";
import { goToPage } from "../../state/page";
import { canEdit, useEditor } from "../../state/store";
import { pageOf } from "@design/core";
import { cn } from "@/lib/utils";
import { ASSET_TYPE, insertAsset, type Asset } from "./drag";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { NativeSelect, NativeSelectOption } from "../../ui/native-select";
import { Segmented } from "../../ui/segmented";
import { useChanges } from "../../state/changes";

/** Empty and status lines inside the panel. */
const NOTE = "px-3 py-1 text-xs text-muted-foreground";

const dragProps = (asset: Asset) => ({
  draggable: canEdit(),
  onDragStart: (e: DragEvent) => {
    e.dataTransfer.setData(ASSET_TYPE, JSON.stringify(asset));
    e.dataTransfer.effectAllowed = "copy";
  },
});

/** Select a main or set on its page. */
function goTo(id: string) {
  const frame = frameOf(doc, id);
  const page = frame ? pageOf(doc, frame) : undefined;
  if (page) goToPage(page, { select: [id] });
  else useEditor.getState().select(id);
}

/** One insertable component: click inserts it, drag places it; "Main" goes to it. */
function ComponentRow({
  main,
  label,
  count,
  goToId,
  nested,
  children,
}: {
  main: string;
  label: string;
  count: number;
  goToId?: string;
  nested?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-1 pr-1.5">
      {children}
      <button
        className={cn(
          "asset-row flex h-7 min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded-md px-2 text-left outline-hidden hover:bg-muted",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-transparent",
          nested && "ml-5 text-muted-foreground hover:text-foreground",
        )}
        title={`Insert ${label} (or drag it onto the canvas)`}
        disabled={!canEdit()}
        onClick={() => insertAsset({ kind: "component", id: main })}
        {...dragProps({ kind: "component", id: main })}
      >
        <Component aria-hidden className={cn("flex-none text-component", nested ? "size-3" : "size-3.5")} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="text-2xs text-muted-foreground tabular-nums" title={`${count} instance${count === 1 ? "" : "s"}`}>
          {count}
        </span>
      </button>
      {goToId && (
        <Button variant="link" size="xs" className="text-2xs" title="Go to the main component" onClick={() => goTo(goToId)}>
          Main
        </Button>
      )}
    </li>
  );
}

function Components() {
  useChanges(["structure"]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const components = listComponents(doc);
  if (!components.length) {
    return <p className={NOTE}>No components yet. Select a layer and press Ctrl+Alt+K (or use “Create component”).</p>;
  }
  // Sets (variants grouped under their name) and lone mains, by name.
  const items = [
    ...listComponentSets(doc)
      .filter((s) => s.variants.length)
      .map((s) => ({ name: s.name, set: s })),
    ...components.filter((c) => !c.set).map((c) => ({ name: c.name, main: c })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const hasSets = items.some((it) => "set" in it);
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  return (
    <ul className="px-1.5">
      {items.map((it) => {
        if ("main" in it) {
          return (
            <ComponentRow key={it.main.id} main={it.main.id} label={it.name} count={it.main.instances} goToId={it.main.id}>
              {/* Lines up with the sets' names. */}
              {hasSets && <span className="-mr-1 size-5 flex-none" aria-hidden />}
            </ComponentRow>
          );
        }
        const s = it.set;
        const expanded = open.has(s.id);
        return [
          <ComponentRow key={s.id} main={s.variants[0].id} label={s.name} count={s.instances} goToId={s.id}>
            <button
              type="button"
              className="asset-set-toggle -mr-1 grid size-5 flex-none cursor-pointer place-items-center rounded-sm text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
              aria-expanded={expanded}
              aria-label={`${expanded ? "Hide" : "Show"} ${s.name} variants`}
              title={`${s.variants.length} variant${s.variants.length === 1 ? "" : "s"}: ${s.props.map((p) => p.name).join(", ")}`}
              onClick={() => toggle(s.id)}
            >
              {expanded ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
            </button>
          </ComponentRow>,
          ...(expanded ? s.variants.map((v) => <ComponentRow key={v.id} main={v.id} label={v.name} count={v.instances} nested />) : []),
        ];
      })}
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
    <div className="flex flex-col gap-2 px-3">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-7"
          value={query}
          placeholder="Search 200,000+ icons"
          aria-label="Search icons"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>
      <NativeSelect className="w-full" value={prefix} aria-label="Icon set" onChange={(e) => setPrefix(e.target.value)}>
        <NativeSelectOption value="">Popular sets</NativeSelectOption>
        {["lucide", "tabler", "ph", "mdi", "material-symbols", "heroicons", "ri", "solar", "simple-icons"].map((p) => (
          <NativeSelectOption key={p} value={p}>
            {p}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {state === "error" && <p className="py-1 text-xs text-muted-foreground">Icon search is unavailable (offline?).</p>}
      {state === "loading" && !icons.length && <p className="py-1 text-xs text-muted-foreground">Searching…</p>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1">
        {icons.map((name) => (
          <li key={name} className="flex">
            <button
              className={cn(
                "grid aspect-square w-full cursor-grab place-items-center rounded-md border border-transparent bg-muted p-0 outline-hidden hover:border-primary",
                "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:hover:border-transparent",
              )}
              title={name}
              aria-label={`Insert ${name}`}
              disabled={!canEdit()}
              onClick={() => insertAsset({ kind: "icon", name })}
              {...dragProps({ kind: "icon", name })}
            >
              {/* Iconify serves plain SVG images; shown as <img>, inserted as inline SVG. */}
              <img
                className="dark:invert"
                src={`https://api.iconify.design/${name.replace(":", "/")}.svg?height=20`}
                alt=""
                width={20}
                height={20}
                loading="lazy"
              />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-2xs text-muted-foreground">Icons from Iconify, with each set's open-source license.</p>
    </div>
  );
}

type AssetFile = { name: string; src: string; size: number };

function Images() {
  const [files, setFiles] = useState<AssetFile[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const notify = useEditor((s) => s.notify);
  const refresh = () =>
    void api<{ assets: AssetFile[] }>("/assets")
      .then((r) => setFiles(r.assets))
      .catch(() => setFiles([]));
  useEffect(refresh, []);
  return (
    <div className="flex flex-col gap-2">
      {canEdit() && (
        <div className="px-3">
          <Button variant="outline" className="w-full" onClick={() => input.current?.click()}>
            <Upload aria-hidden /> Upload image
          </Button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={async (e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          try {
            for (const f of list) await uploadImage(f);
          } catch (err) {
            notify(`Upload failed: ${(err as Error).message}`);
          }
          refresh();
        }}
      />
      {files && files.length === 0 && <p className={NOTE}>No images yet. Paste, drop or upload one.</p>}
      <ul className="grid grid-cols-2 gap-1.5 px-3">
        {files?.map((f) => (
          <li key={f.name} className="flex">
            <button
              className={cn(
                "aspect-4/3 w-full cursor-grab overflow-hidden rounded-md border bg-muted p-0 outline-hidden hover:border-primary",
                "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:hover:border-border",
              )}
              title={`${f.name} (${Math.round(f.size / 1024)} KB)`}
              aria-label={`Insert ${f.name}`}
              disabled={!canEdit()}
              onClick={() => insertAsset({ kind: "image", src: f.src, name: f.name.replace(/\.\w+$/, "") })}
              {...dragProps({ kind: "image", src: f.src, name: f.name.replace(/\.\w+$/, "") })}
            >
              <img className="block size-full object-cover" src={apiUrl(`/assets/${encodeURIComponent(f.name)}`)} alt="" loading="lazy" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AssetsPanel() {
  const [tab, setTab] = useState<"components" | "icons" | "images">("components");
  return (
    <div className="flex flex-col gap-1">
      <Segmented
        size="sm"
        // Fit "Components" at the narrowest panel width.
        className="mx-3 my-2 *:flex-auto *:px-1"
        label="Asset type"
        value={tab}
        onChange={setTab}
        options={[
          { value: "components", label: "Components" },
          { value: "icons", label: "Icons" },
          { value: "images", label: "Images" },
        ]}
      />
      {tab === "components" && <Components />}
      {tab === "icons" && <Icons />}
      {tab === "images" && <Images />}
    </div>
  );
}
