/** The Design tab: the selected layers' properties, section by section (layout, appearance, text, attributes, raw CSS). */
import { useRef, type ReactNode } from "react";
import { Upload, X } from "@/ui/icons";
import {
  attrsOf,
  getNode,
  isBoard,
  isFrame,
  isFree,
  isOverrideAttr,
  layerName,
  overrideLabel,
  setAttributes,
  setTag,
  updateFrame,
} from "@forma/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { isTextLayer, tagOf } from "../../canvas/selection";
import { uploadImage } from "../../commands/editing";
import { IconButton, Row, Section, SelectField, TextField } from "./controls";
import { cn } from "@/lib/utils";
import { AppearanceSection, EffectsSection, StrokeSection, styleProps } from "./appearance";
import { FillSection } from "./fill";
import {
  AutoLayoutSection,
  CanvasPositionSection,
  FrameSection,
  GuidesSection,
  LayoutItemSection,
  PositionSection,
  SizeSection,
} from "./layout";
import { TargetBar } from "./target";
import { LineSection, VectorSection } from "./shape";
import { FIELD_ATTRS, FieldSection, VideoSection } from "./media";
import { isBoolean, isLine, isMaskGroup, isVector } from "../../canvas/selection";
import { BooleanSection, MaskSection, ModifiersSection } from "./shapes";
import { isMaskLayer } from "../../commands/shapes";
import { TypographySection } from "./text";
import { ComponentSection, CreateComponentButton, canMakeComponent } from "./component";
import { apply, styleVal } from "./model";
import { AlignRow } from "./align";
import { ExportSection } from "./export";
import { layerTopics, useChanges } from "../../state/changes";

const TAGS = [
  "div",
  "section",
  "header",
  "footer",
  "nav",
  "main",
  "article",
  "aside",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "span",
  "strong",
  "em",
  "small",
  "a",
  "button",
  "label",
  "ul",
  "ol",
  "li",
  "blockquote",
  "figure",
  "figcaption",
];
/** Tags whose content model is too different to swap (void elements, SVG). */
const FIXED_TAGS = new Set([
  "img",
  "input",
  "br",
  "hr",
  "svg",
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
  "g",
  "video",
  "audio",
  "source",
  "picture",
  "textarea",
  "select",
]);

const setAttrs = (id: string, attrs: Record<string, string | null>) => {
  setAttributes(doc, id, attrs, LOCAL);
  undoManager.stopCapturing();
};

function LayerHeader({ ids }: { ids: string[] }) {
  const editable = useEditor((s) => s.me?.role !== "view");
  if (ids.length > 1)
    return <h2 className="panel-title flex h-12 items-center border-b px-3 text-xs font-semibold">{ids.length} layers</h2>;
  const id = ids[0];
  const frame = isFrame(getNode(doc, id));
  const tag = tagOf(id);
  return (
    <div className="layer-header flex items-center gap-1.5 border-b px-3 py-2.5">
      <TextField
        className="flex-1 [&_input]:font-semibold"
        value={layerName(doc, id)}
        title="Layer name"
        onCommit={(v) => (frame ? updateFrame(doc, id, { name: v ?? "Frame" }, LOCAL) : setAttrs(id, { "data-name": v }))}
      />
      {/* Drawn shapes are shapes, not HTML to pick a tag for. */}
      {!frame &&
        !attrsOf(getNode(doc, id)!)?.has("data-shape") &&
        (FIXED_TAGS.has(tag) ? (
          <span className="flex-none px-1 text-xs text-muted-foreground" title="HTML tag">
            {tag}
          </span>
        ) : (
          <SelectField
            className="w-21 flex-none"
            title="HTML tag"
            value={tag}
            options={TAGS.map((t) => ({ value: t, label: t }))}
            onChange={(t) => {
              setTag(doc, id, t, LOCAL);
              undoManager.stopCapturing();
            }}
          />
        ))}
      {editable && canMakeComponent(id) && <CreateComponentButton />}
    </div>
  );
}

/** One attribute or CSS property: highlighted name, value field, remove. */
function KvRow({ name, kind, onRemove, children }: { name: string; kind: string; onRemove: () => void; children: ReactNode }) {
  return (
    <div className="kv-row grid grid-cols-[88px_minmax(0,1fr)_24px] items-center gap-1">
      <code className={cn("kv-key truncate font-mono text-2xs", kind)} title={name}>
        {name}
      </code>
      {children}
      <IconButton label={`Remove ${name}`} onClick={onRemove}>
        <X className="size-3" />
      </IconButton>
    </div>
  );
}

/** Attributes shown as their own fields, or managed elsewhere (layers panel). */
const HANDLED = new Set([
  "data-name",
  "hidden",
  "data-locked",
  "src",
  "alt",
  "href",
  "target",
  "data-shape",
  "data-heads",
  "data-sides",
  "data-points",
  "data-ratio",
]);

function AttributesSection({ id }: { id: string }) {
  const n = getNode(doc, id)!;
  const attrs = [...(attrsOf(n)?.entries() ?? [])];
  const tag = tagOf(id);
  const file = useRef<HTMLInputElement>(null);
  const notify = useEditor((s) => s.notify);
  const get = (k: string) => attrsOf(n)?.get(k);
  // Fields and videos edit their attributes in their own sections.
  const managed = tag === "input" || tag === "textarea" || tag === "select" || tag === "video";
  const others = attrs.filter(
    ([k]) => !HANDLED.has(k) && !isOverrideAttr(k) && !(managed && FIELD_ATTRS.has(k)) && !(tag === "video" && k === "src"),
  );

  return (
    <Section title="Attributes">
      {tag === "img" && (
        <>
          <Row cols={1}>
            <div className="flex min-w-0 items-center gap-1">
              <TextField className="flex-1" label="src" value={get("src")} mono onCommit={(v) => setAttrs(id, { src: v })} />
              <IconButton label="Upload image" onClick={() => file.current?.click()}>
                <Upload />
              </IconButton>
              <input
                ref={file}
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  try {
                    const { src } = await uploadImage(f);
                    setAttrs(id, { src });
                  } catch (err) {
                    notify(`Upload failed: ${(err as Error).message}`);
                  }
                }}
              />
            </div>
          </Row>
          <Row cols={1}>
            <TextField label="alt" value={get("alt")} placeholder="Describe the image" onCommit={(v) => setAttrs(id, { alt: v })} />
          </Row>
          <Row cols={1}>
            <SelectField
              label="Fit"
              value={styleVal([id], "object-fit") ?? "fill"}
              options={["cover", "contain", "fill", "none", "scale-down"].map((v) => ({
                value: v,
                label: v[0].toUpperCase() + v.slice(1),
              }))}
              onChange={(v) => apply([id], { "object-fit": v === "fill" ? null : v })}
            />
          </Row>
        </>
      )}
      {tag === "a" && (
        <Row cols={1}>
          <TextField label="href" value={get("href")} mono placeholder="https://" onCommit={(v) => setAttrs(id, { href: v })} />
        </Row>
      )}
      {others.map(([k, v]) => (
        <KvRow key={k} name={k} kind="hl-attr" onRemove={() => setAttrs(id, { [k]: null })}>
          <TextField
            value={v}
            mono
            title={k}
            lang={k === "style" ? "css-decls" : "text"}
            onCommit={(nv) => setAttrs(id, { [k]: nv ?? "" })}
          />
        </KvRow>
      ))}
      <Row cols={1}>
        <TextField
          value={undefined}
          placeholder="Add attribute: name=value"
          mono
          clearOnCommit
          onCommit={(v) => {
            const m = /^\s*([a-zA-Z_:][\w:.-]*)\s*(?:=\s*"?([^"]*)"?)?\s*$/.exec(v ?? "");
            if (!m) return v && notify(`"${v}" isn't a valid attribute`);
            setAttrs(id, { [m[1]]: m[2] ?? "" });
          }}
        />
      </Row>
    </Section>
  );
}

function CssSection({ ids }: { ids: string[] }) {
  const target = useEditor((s) => s.styleTarget);
  const props = styleProps(ids, target);
  const notify = useEditor((s) => s.notify);
  return (
    <Section title={target === "base" ? "CSS" : `CSS · ${overrideLabel(target)} only`}>
      {props.map((p) => (
        <KvRow key={p} name={p} kind={p.startsWith("--") ? "hl-var" : "hl-prop"} onRemove={() => apply(ids, { [p]: null })}>
          <TextField value={styleVal(ids, p)} mono title={p} lang="css-value" onCommit={(v) => apply(ids, { [p]: v })} />
        </KvRow>
      ))}
      <Row cols={1}>
        <TextField
          value={undefined}
          placeholder="Add: property: value"
          mono
          clearOnCommit
          onCommit={(v) => {
            const m = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:\s*(.+?);?\s*$/.exec(v ?? "");
            if (!m) return v && notify(`Write it as "property: value"`);
            apply(ids, { [m[1].toLowerCase()]: m[2] });
          }}
        />
      </Row>
    </Section>
  );
}

/** The Design tab: every property of the selected layers. Disabled (read-only) for viewers. */
export function DesignTab() {
  // Values shown depend on the breakpoint or state being edited.
  useEditor((s) => s.styleTarget);
  const selection = useEditor((s) => s.selection);
  const editable = useEditor((s) => s.me?.role !== "view");
  useChanges(["structure"]);
  const ids = selection.filter((id) => getNode(doc, id)?.get("type") === "element");
  // The selected layers, their parents and children (computed styles), and tokens (var() values).
  useChanges([...layerTopics(ids), "tokens"]);

  if (ids.length === 0) {
    // The design brief lives in the File menu, the AI chat's header and the empty canvas.
    return <p className="m-0 px-3 py-3 text-xs text-muted-foreground">Select a layer to edit it.</p>;
  }

  // Frames proper; free layers (a text or shape on the canvas itself) get a layer's sections.
  const frames = ids.filter((id) => isBoard(getNode(doc, id)));
  const allFrames = frames.length === ids.length;
  const noFrames = frames.length === 0;
  const free = ids.filter((id) => isFree(getNode(doc, id)));
  const allImages = ids.every((id) => tagOf(id) === "img");
  const text = noFrames && ids.every(isTextLayer);
  const lines = noFrames && ids.every(isLine);
  const vectors = noFrames && ids.every(isVector);
  const booleans = noFrames && ids.every(isBoolean);
  const drawn = lines || vectors || booleans;
  const masked = ids.length === 1 && (isMaskGroup(ids[0]) || isMaskLayer(ids[0]));
  const key = ids.join(",");

  return (
    <>
      <fieldset className="props-panel group/props m-0 min-w-0 border-0 p-0" disabled={!editable}>
        <LayerHeader ids={ids} key={`h:${key}`} />
        <TargetBar ids={ids} />
        {editable && <AlignRow />}
        {ids.length === 1 && <ComponentSection id={ids[0]} />}
        {allFrames && <FrameSection ids={ids} />}
        {allFrames && ids.length === 1 && <GuidesSection id={ids[0]} />}
        {free.length === ids.length && <CanvasPositionSection ids={ids} />}
        {noFrames && !free.length && <PositionSection ids={ids} />}
        {noFrames && <SizeSection ids={ids} lengthOnly={lines} />}
        {noFrames && !free.length && <LayoutItemSection ids={ids} />}
        {(allFrames || noFrames) && !allImages && !text && !drawn && <AutoLayoutSection ids={ids} />}
        {lines && <LineSection ids={ids} />}
        {booleans && <BooleanSection ids={ids} />}
        {(vectors || booleans) && <VectorSection ids={ids} />}
        {(vectors || booleans) && <ModifiersSection ids={ids} />}
        {masked && <MaskSection id={ids[0]} />}
        <AppearanceSection ids={ids} key={`a:${key}`} />
        {text && <TypographySection ids={ids} />}
        {!allImages && !drawn && <FillSection ids={ids} />}
        {!drawn && <StrokeSection ids={ids} />}
        <EffectsSection ids={ids} />
        {ids.length === 1 && ["input", "textarea", "select"].includes(tagOf(ids[0])) && <FieldSection id={ids[0]} />}
        {ids.length === 1 && tagOf(ids[0]) === "video" && <VideoSection id={ids[0]} />}
        {ids.length === 1 && <AttributesSection id={ids[0]} key={`attr:${key}`} />}
        <CssSection ids={ids} />
      </fieldset>
      {/* Outside the fieldset: viewers can export too. */}
      <ExportSection ids={ids} />
    </>
  );
}
