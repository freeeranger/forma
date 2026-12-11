import { useRef } from "react";
import { Upload, X } from "lucide-react";
import { attrsOf, getNode, isFrame, layerName, setAttributes, setTag, updateFrame } from "@design/core";
import { doc, LOCAL, undoManager } from "../../doc";
import { useEditor } from "../../state";
import { isTextLayer, tagOf } from "../../canvas/selection";
import { uploadImage } from "../../commands";
import { ConnectCard } from "../EmptyState";
import { IconButton, Row, Section, SelectField, TextField } from "./controls";
import { AppearanceSection, EffectsSection, FillSection, StrokeSection, styleProps } from "./appearance";
import { AutoLayoutSection, FrameSection, PositionSection, SizeSection } from "./layout";
import { TypographySection } from "./text";
import { ComponentSection } from "./component";
import { apply, styleVal } from "./model";

const TAGS = [
  "div", "section", "header", "footer", "nav", "main", "article", "aside",
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "span", "strong", "em", "small",
  "a", "button", "label", "ul", "ol", "li", "blockquote", "figure", "figcaption",
];
/** Tags whose content model is too different to swap (void elements, SVG). */
const FIXED_TAGS = new Set(["img", "input", "br", "hr", "svg", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "g", "video", "audio", "source", "picture", "textarea", "select"]);

const setAttrs = (id: string, attrs: Record<string, string | null>) => {
  setAttributes(doc, id, attrs, LOCAL);
  undoManager.stopCapturing();
};

function LayerHeader({ ids }: { ids: string[] }) {
  if (ids.length > 1) return <h2 className="panel-title">{ids.length} layers</h2>;
  const id = ids[0];
  const frame = isFrame(getNode(doc, id));
  const tag = tagOf(id);
  return (
    <div className="layer-header">
      <TextField
        value={layerName(doc, id)}
        title="Layer name"
        onCommit={(v) => (frame ? updateFrame(doc, id, { name: v ?? "Frame" }, LOCAL) : setAttrs(id, { "data-name": v }))}
      />
      {!frame && (FIXED_TAGS.has(tag) ? (
        <code className="tag-badge" title="HTML tag"><span className="hl-punct">&lt;</span><span className="hl-tag">{tag}</span><span className="hl-punct">&gt;</span></code>
      ) : (
        <SelectField
          title="HTML tag"
          value={tag}
          options={TAGS.map((t) => ({ value: t, label: `<${t}>` }))}
          onChange={(t) => {
            setTag(doc, id, t, LOCAL);
            undoManager.stopCapturing();
          }}
        />
      ))}
    </div>
  );
}

/** Attributes shown as their own fields, or managed elsewhere (layers panel). */
const HANDLED = new Set(["data-name", "hidden", "data-locked", "src", "alt", "href", "target"]);

function AttributesSection({ id }: { id: string }) {
  const n = getNode(doc, id)!;
  const attrs = [...(attrsOf(n)?.entries() ?? [])];
  const tag = tagOf(id);
  const file = useRef<HTMLInputElement>(null);
  const notify = useEditor((s) => s.notify);
  const get = (k: string) => attrsOf(n)?.get(k);
  const others = attrs.filter(([k]) => !HANDLED.has(k));

  return (
    <Section title="Attributes">
      {tag === "img" && (
        <>
          <Row cols={1}>
            <div className="field-with-action">
              <TextField label="src" value={get("src")} mono onCommit={(v) => setAttrs(id, { src: v })} />
              <IconButton label="Upload image" onClick={() => file.current?.click()}>
                <Upload size={14} />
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
              options={["cover", "contain", "fill", "none", "scale-down"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))}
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
        <div className="kv-row" key={k}>
          <code className="kv-key hl-attr" title={k}>{k}</code>
          <TextField value={v} mono title={k} lang={k === "style" ? "css-decls" : "text"} onCommit={(nv) => setAttrs(id, { [k]: nv ?? "" })} />
          <IconButton label={`Remove ${k}`} onClick={() => setAttrs(id, { [k]: null })}>
            <X size={12} />
          </IconButton>
        </div>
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
  const props = styleProps(ids);
  const notify = useEditor((s) => s.notify);
  return (
    <Section title="CSS">
      {props.map((p) => (
        <div className="kv-row" key={p}>
          <code className={"kv-key " + (p.startsWith("--") ? "hl-var" : "hl-prop")} title={p}>{p}</code>
          <TextField value={styleVal(ids, p)} mono title={p} lang="css-value" onCommit={(v) => apply(ids, { [p]: v })} />
          <IconButton label={`Remove ${p}`} onClick={() => apply(ids, { [p]: null })}>
            <X size={12} />
          </IconButton>
        </div>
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
  useEditor((s) => s.version);
  const selection = useEditor((s) => s.selection);
  const editable = useEditor((s) => s.me?.role !== "view");
  const ids = selection.filter((id) => getNode(doc, id)?.get("type") === "element");

  if (ids.length === 0) {
    return (
      <>
        <p className="hint">Select a layer to edit it. Double-click to go deeper or edit text.</p>
        <ConnectCard compact />
      </>
    );
  }

  const frames = ids.filter((id) => isFrame(getNode(doc, id)));
  const allFrames = frames.length === ids.length;
  const noFrames = frames.length === 0;
  const allImages = ids.every((id) => tagOf(id) === "img");
  const text = noFrames && ids.every(isTextLayer);
  const key = ids.join(",");

  return (
    <fieldset className="props-panel" disabled={!editable}>
      <LayerHeader ids={ids} key={`h:${key}`} />
      {ids.length === 1 && <ComponentSection id={ids[0]} />}
      {allFrames && <FrameSection ids={ids} />}
      {noFrames && <PositionSection ids={ids} />}
      {noFrames && <SizeSection ids={ids} />}
      {(allFrames || noFrames) && !allImages && !text && <AutoLayoutSection ids={ids} />}
      <AppearanceSection ids={ids} key={`a:${key}`} />
      {text && <TypographySection ids={ids} />}
      {!allImages && <FillSection ids={ids} />}
      <StrokeSection ids={ids} />
      <EffectsSection ids={ids} />
      {ids.length === 1 && <AttributesSection id={ids[0]} key={`attr:${key}`} />}
      <CssSection ids={ids} />
    </fieldset>
  );
}
