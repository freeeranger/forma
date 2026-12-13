/** The Field section (inputs, text areas, dropdowns) and the Video section of the properties panel. */
import { useRef } from "react";
import { Upload } from "lucide-react";
import { attrsOf, childrenOf, getNode, insertHTML, setAttributes, setText, deleteNodes } from "@design/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { uploadImage } from "../../commands/editing";
import { tagOf } from "../../canvas/selection";
import { Checkbox, IconButton, Row, Section, SelectField, TextField } from "./controls";
import { apply, styleVal } from "./model";
import { layerTopics, useChanges } from "../../state/changes";

/** A layer's own text (its text children). */
const textOf = (id: string) =>
  (childrenOf(getNode(doc, id)!)?.toArray() ?? [])
    .map((c) => (getNode(doc, c)?.get("type") === "text" ? String(getNode(doc, c)!.get("text") ?? "") : ""))
    .join("");

const attr = (id: string, k: string) => attrsOf(getNode(doc, id)!)?.get(k);
const setAttrs = (id: string, attrs: Record<string, string | null>) => {
  setAttributes(doc, id, attrs, LOCAL);
  undoManager.stopCapturing();
};

/** Attributes these sections edit (the Attributes section leaves them out). */
export const FIELD_ATTRS = new Set([
  "type",
  "placeholder",
  "value",
  "checked",
  "disabled",
  "required",
  "min",
  "max",
  "step",
  "rows",
  "name",
  "controls",
  "autoplay",
  "loop",
  "muted",
  "playsinline",
  "poster",
  "preload",
]);

const INPUT_TYPES = [
  "text",
  "email",
  "password",
  "number",
  "search",
  "tel",
  "url",
  "date",
  "time",
  "color",
  "checkbox",
  "radio",
  "range",
  "file",
];

export function FieldSection({ id }: { id: string }) {
  useChanges(layerTopics([id]));
  const tag = tagOf(id);
  const type = attr(id, "type") ?? "text";
  const toggle = (k: string, label: string) => (
    <Checkbox checked={attr(id, k) !== undefined} label={label} onChange={(on) => setAttrs(id, { [k]: on ? "" : null })} />
  );

  if (tag === "select") return <SelectOptions id={id} />;
  return (
    <Section
      title={
        tag === "textarea"
          ? "Text area"
          : type === "checkbox"
            ? "Checkbox"
            : type === "radio"
              ? "Radio button"
              : type === "range"
                ? "Slider"
                : "Field"
      }
    >
      {tag === "input" && (
        <Row cols={1}>
          <SelectField
            label="Type"
            title="Input type"
            value={type}
            options={INPUT_TYPES.map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) }))}
            onChange={(t) => setAttrs(id, { type: t })}
          />
        </Row>
      )}
      {(tag === "textarea" || !["checkbox", "radio", "range", "color", "file"].includes(type)) && (
        <Row cols={1}>
          <TextField
            label="Hint"
            title="Placeholder: shown while it's empty"
            value={attr(id, "placeholder")}
            placeholder="Placeholder"
            onCommit={(v) => setAttrs(id, { placeholder: v })}
          />
        </Row>
      )}
      {tag === "textarea" ? (
        <Row>
          <TextField
            label="Text"
            title="Text in it"
            value={textOf(id)}
            placeholder="Empty"
            onCommit={(v) => {
              setText(doc, id, v ?? "", LOCAL);
              undoManager.stopCapturing();
            }}
          />
          <TextField
            label="Rows"
            title="Height in lines"
            value={attr(id, "rows")}
            placeholder="2"
            onCommit={(v) => setAttrs(id, { rows: v })}
          />
        </Row>
      ) : type === "range" ? (
        <Row cols={3}>
          <TextField label="Min" value={attr(id, "min")} placeholder="0" onCommit={(v) => setAttrs(id, { min: v })} />
          <TextField label="Max" value={attr(id, "max")} placeholder="100" onCommit={(v) => setAttrs(id, { max: v })} />
          <TextField label="At" title="Value" value={attr(id, "value")} placeholder="50" onCommit={(v) => setAttrs(id, { value: v })} />
        </Row>
      ) : type === "checkbox" || type === "radio" ? (
        <Row cols={1}>{toggle("checked", "Checked")}</Row>
      ) : (
        <Row cols={1}>
          <TextField
            label="Value"
            title="Text already typed in it"
            value={attr(id, "value")}
            placeholder="Empty"
            onCommit={(v) => setAttrs(id, { value: v })}
          />
        </Row>
      )}
      <Row>
        {toggle("disabled", "Disabled")}
        {type !== "range" && toggle("required", "Required")}
      </Row>
      {(type === "checkbox" || type === "radio" || type === "range") && (
        <Row cols={1}>
          <TextField
            label="Accent"
            title="Color of the checked mark or slider (accent-color)"
            value={styleVal([id], "accent-color")}
            mono
            placeholder="#2563eb"
            onCommit={(v) => apply([id], { "accent-color": v })}
          />
        </Row>
      )}
    </Section>
  );
}

/** A dropdown's options, one per line; the chosen one is what it shows. */
function SelectOptions({ id }: { id: string }) {
  const options = (childrenOf(getNode(doc, id)!)?.toArray() ?? []).filter((c) => tagOf(c) === "option");
  const labels = options.map(textOf);
  const chosen = Math.max(
    0,
    options.findIndex((o) => attr(o, "selected") !== undefined),
  );
  const write = (lines: string[], selected: number) => {
    doc.transact(() => {
      deleteNodes(doc, options, LOCAL);
      const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      insertHTML(doc, id, lines.map((l, i) => `<option${i === selected ? " selected" : ""}>${esc(l)}</option>`).join(""), 0, LOCAL);
    }, LOCAL);
    undoManager.stopCapturing();
  };
  return (
    <Section title="Dropdown">
      <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
        Options, one per line
        <textarea
          className="field-options min-h-20 resize-y rounded-md border border-transparent bg-muted px-2 py-1.5 text-xs text-foreground outline-none hover:border-border focus:border-ring focus:bg-background"
          defaultValue={labels.join("\n")}
          key={labels.join("\n")}
          onKeyDown={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const lines = e.currentTarget.value
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean);
            if (lines.join("\n") !== labels.join("\n")) write(lines, Math.min(chosen, Math.max(0, lines.length - 1)));
          }}
        />
      </label>
      {labels.length > 0 && (
        <Row cols={1}>
          <SelectField
            label="Shows"
            title="The option it shows"
            value={String(chosen)}
            options={labels.map((l, i) => ({ value: String(i), label: l }))}
            onChange={(v) => write(labels, Number(v))}
          />
        </Row>
      )}
      <Row>
        <Checkbox
          checked={attr(id, "disabled") !== undefined}
          label="Disabled"
          onChange={(on) => setAttrs(id, { disabled: on ? "" : null })}
        />
      </Row>
    </Section>
  );
}

export function VideoSection({ id }: { id: string }) {
  useChanges([`layer:${id}`]);
  const notify = useEditor((s) => s.notify);
  const videoFile = useRef<HTMLInputElement>(null);
  const posterFile = useRef<HTMLInputElement>(null);
  const upload = (key: "src" | "poster") => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const { src } = await uploadImage(f);
      setAttrs(id, { [key]: src });
    } catch (err) {
      notify(`Upload failed: ${(err as Error).message}`);
    }
  };
  const flag = (k: string, label: string) => (
    <Checkbox
      checked={attr(id, k) !== undefined}
      label={label}
      onChange={(on) => setAttrs(id, { [k]: on ? "" : null, ...(k === "autoplay" && on ? { muted: "", playsinline: "" } : {}) })}
    />
  );
  return (
    <Section title="Video">
      <div className="flex min-w-0 items-center gap-1">
        <TextField
          className="flex-1"
          label="src"
          value={attr(id, "src")}
          mono
          placeholder="https://…/clip.mp4"
          onCommit={(v) => setAttrs(id, { src: v })}
        />
        <IconButton label="Upload video" onClick={() => videoFile.current?.click()}>
          <Upload />
        </IconButton>
        <input ref={videoFile} type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={upload("src")} />
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <TextField
          className="flex-1"
          label="Cover"
          title="Poster: the picture shown before it plays"
          value={attr(id, "poster")}
          mono
          placeholder="Image URL"
          onCommit={(v) => setAttrs(id, { poster: v })}
        />
        <IconButton label="Upload cover image" onClick={() => posterFile.current?.click()}>
          <Upload />
        </IconButton>
        <input ref={posterFile} type="file" accept="image/*" hidden onChange={upload("poster")} />
      </div>
      <Row>
        {flag("controls", "Controls")}
        {flag("autoplay", "Autoplay")}
      </Row>
      <Row>
        {flag("loop", "Loop")}
        {flag("muted", "Muted")}
      </Row>
      <Row cols={1}>
        <SelectField
          label="Fit"
          value={styleVal([id], "object-fit") ?? "fill"}
          options={["cover", "contain", "fill"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))}
          onChange={(v) => apply([id], { "object-fit": v === "fill" ? null : v })}
        />
      </Row>
    </Section>
  );
}
