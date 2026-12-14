/**
 * Component section: create a component; on a main, its variant values and
 * the properties its layers define; on a set, its variant properties and
 * variants; on a layer inside a main, the properties it drives; on an
 * instance, one select per variant property, the property values, and reset /
 * detach. Every change is one undo step.
 */
import { Component, CopyPlus, Diamond, Eye, Type, X } from "lucide-react";
import {
  addVariantProperty,
  bindProperty,
  componentProps,
  componentRootOf,
  directInstancesOf,
  getNode,
  instanceMain,
  instanceRootOf,
  isComponent,
  isComponentSet,
  isDirectInstance,
  layerName,
  renameVariantProperty,
  setInstanceProps,
  setOfMain,
  setVariantValues,
  variantOf,
  variantProps,
  variantsOf,
  attrsOf,
  PROP_TEXT_ATTR,
  PROP_VISIBLE_ATTR,
  type ComponentProp,
  type PropType,
} from "@design/core";
import { addVariantToSelection, createComponentFromSelection, detachSelection, goToMain, resetSelection } from "../../commands/editing";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { promptDialog } from "../../dialogs/ask";
import { insertAsset } from "../assets/drag";
import { useEditor } from "../../state/store";
import { isTextLayer } from "../../canvas/selection";
import { Button } from "@/ui/button";
import { AddButton, Checkbox, IconButton, Note, Section, SelectField, TextField } from "./controls";

const NOTE = "flex items-center gap-1.5 text-foreground";
/** The property name column inside a field: fixed width so values line up. */
const NAME = "block w-16 truncate text-left";

/** Run a change as one undo step; show what went wrong instead of throwing. */
/** Run a component change as one undo step, and say its first warning (ops return { warnings } or nothing). */
function change(fn: () => unknown) {
  try {
    const r = fn() as { warnings?: string[] } | undefined;
    undoManager.stopCapturing();
    if (r?.warnings?.[0]) useEditor.getState().notify(r.warnings[0]);
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

const name = (s: string) => <span className={NAME}>{s}</span>;

/** One row per boolean / text property, editable (instances) or as definitions (mains). */
function PropValues({ id, props }: { id: string; props: ComponentProp[] }) {
  return (
    <>
      {props.map((p) =>
        p.type === "boolean" ? (
          <Checkbox
            key={`b:${p.name}`}
            label={p.name}
            checked={p.value === true}
            onChange={(on) => change(() => setInstanceProps(doc, id, { [p.name]: on }, LOCAL))}
          />
        ) : (
          <TextField
            key={`t:${p.name}`}
            className="prop-text"
            label={name(p.name)}
            title={p.name}
            value={String(p.value)}
            onCommit={(v) => change(() => setInstanceProps(doc, id, { [p.name]: v ?? "" }, LOCAL))}
          />
        ),
      )}
    </>
  );
}

function InstanceSection({ id, main }: { id: string; main: string }) {
  const exists = !!getNode(doc, main) && isComponent(doc, main);
  const set = exists ? setOfMain(doc, main) : undefined;
  const direct = isDirectInstance(doc, id);
  const current = exists ? new Map(variantOf(doc, main)) : new Map<string, string>();
  const props = exists ? componentProps(doc, id) : [];
  return (
    <Section title="Instance">
      <Note className={NOTE}>
        <Diamond className="size-3.5 flex-none text-component" aria-hidden />
        {exists ? (
          <span className="min-w-0 truncate">
            Of{" "}
            <Button variant="link" className="h-auto p-0 text-xs" onClick={() => goToMain(main)} title="Go to the main component">
              {layerName(doc, set ?? main)}
            </Button>
          </span>
        ) : (
          "Its main component was deleted."
        )}
      </Note>
      {set &&
        variantProps(doc, set).map((p) =>
          direct ? (
            <SelectField
              key={`v:${p.name}`}
              className="variant-select"
              label={name(p.name)}
              title={p.name}
              value={current.get(p.name) ?? ""}
              options={p.values.map((v) => ({ value: v, label: v }))}
              onChange={(v) => change(() => setInstanceProps(doc, id, { [p.name]: v }, LOCAL))}
            />
          ) : (
            // Nested in another instance: its variant comes from that component's main.
            <Note key={`v:${p.name}`}>
              {p.name}: {current.get(p.name) ?? "–"}
            </Note>
          ),
        )}
      <PropValues id={id} props={props} />
      <div className="grid grid-cols-2 gap-1.5">
        {/* An instance inside another instance is reset through the outer one. */}
        {exists && direct && (
          <Button variant="outline" onClick={resetSelection} title="Drop overrides: match the main again">
            Reset
          </Button>
        )}
        <Button variant="outline" onClick={detachSelection} title="Ctrl+Alt+B">
          Detach
        </Button>
      </div>
    </Section>
  );
}

const TYPE_ICON = { boolean: Eye, text: Type } as const;
const TYPE_LABEL = { boolean: "Show/hide", text: "Text" } as const;

/** The properties a main's layers define: name, kind, which layer; unbind. */
function Definitions({ main }: { main: string }) {
  const props = componentProps(doc, main);
  if (!props.length) return <Note>Select a layer inside to make its text or visibility a property.</Note>;
  return (
    <ul className="prop-defs flex flex-col">
      {props.map((p) => {
        const Icon = TYPE_ICON[p.type];
        return (
          <li key={`${p.type}:${p.name}`} className="flex h-7 items-center gap-1.5 text-xs">
            <Icon className="size-3.5 flex-none text-muted-foreground" aria-label={TYPE_LABEL[p.type]} />
            <span className="min-w-0 flex-1 truncate" title={`${p.name} (${TYPE_LABEL[p.type]})`}>
              {p.name}
            </span>
            <Button
              variant="link"
              className="h-auto max-w-24 truncate p-0 text-2xs text-muted-foreground"
              title="Select the layer it drives"
              onClick={() => useEditor.getState().select(p.layers)}
            >
              {layerName(doc, p.layers[0])}
            </Button>
            <IconButton
              label={`Remove property ${p.name}`}
              onClick={() =>
                change(() => {
                  for (const l of p.layers) bindProperty(doc, l, p.type, null, LOCAL);
                })
              }
            >
              <X className="size-3" />
            </IconButton>
          </li>
        );
      })}
    </ul>
  );
}

/** Ask for a new variant property's name and first value, and add it to every variant. */
async function addProperty(set: string) {
  const prop = await promptDialog({
    title: "Add variant property",
    label: "Property name",
    placeholder: "e.g. Size, State",
    confirm: "Next",
  });
  if (!prop) return;
  const value = await promptDialog({
    title: `Add “${prop}”`,
    label: "Value for every variant (change each one after)",
    value: "Default",
    confirm: "Add",
  });
  if (value === null) return;
  change(() => addVariantProperty(doc, set, prop, value, LOCAL));
}

function MainSection({ id }: { id: string }) {
  const instances = directInstancesOf(doc, id);
  const set = setOfMain(doc, id);
  const values = variantOf(doc, id);
  return (
    <>
      <Section
        title={set ? "Variant" : "Main component"}
        actions={
          <IconButton label="Add variant (copy this one)" onClick={addVariantToSelection}>
            <CopyPlus />
          </IconButton>
        }
      >
        <Note className={NOTE}>
          <Component className="size-3.5 flex-none text-component" aria-hidden />
          <span className="min-w-0">
            {set && (
              <>
                Of{" "}
                <Button variant="link" className="h-auto p-0 text-xs" onClick={() => useEditor.getState().select(set)}>
                  {layerName(doc, set)}
                </Button>
                .{" "}
              </>
            )}
            Changes here update {instances.length} instance{instances.length === 1 ? "" : "s"}.
          </span>
        </Note>
        {set &&
          values.map(([k, v], i) => (
            <div key={k} className="flex min-w-0 items-center gap-1">
              <datalist id={`vals-${k}`}>
                {variantProps(doc, set)
                  .find((p) => p.name === k)
                  ?.values.map((x) => (
                    <option key={x} value={x} />
                  ))}
              </datalist>
              <TextField
                className={i === 0 ? "variant-value flex-1" : "flex-1"}
                label={name(k)}
                title={k}
                list={`vals-${k}`}
                value={v}
                onCommit={(nv) => nv && change(() => setVariantValues(doc, id, { [k]: nv }, LOCAL))}
              />
            </div>
          ))}
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="outline" onClick={() => insertAsset({ kind: "component", id })}>
            Insert instance
          </Button>
          {instances.length > 0 && (
            <Button variant="outline" onClick={() => useEditor.getState().select(instances)}>
              Select instances
            </Button>
          )}
        </div>
      </Section>
      <Section title="Properties">
        <Definitions main={id} />
      </Section>
    </>
  );
}

function SetSection({ id }: { id: string }) {
  const variants = variantsOf(doc, id);
  const props = variantProps(doc, id);
  const instances = variants.reduce((n, v) => n + directInstancesOf(doc, v).length, 0);
  return (
    <Section
      title="Component set"
      actions={
        <>
          <AddButton label="Add variant property" onClick={() => void addProperty(id)} />
          <IconButton label="Add variant (copy the last one)" onClick={addVariantToSelection}>
            <CopyPlus />
          </IconButton>
        </>
      }
    >
      <Note className={NOTE}>
        <Component className="size-3.5 flex-none text-component" aria-hidden />
        {variants.length} variant{variants.length === 1 ? "" : "s"}, {instances} instance{instances === 1 ? "" : "s"}.
      </Note>
      {props.map((p) => (
        <div key={p.name} className="variant-prop flex min-w-0 items-center gap-1">
          <TextField
            className="w-24 flex-none"
            title="Property name (renames it in every variant)"
            ariaLabel={`Name of ${p.name}`}
            value={p.name}
            onCommit={(v) => v && change(() => renameVariantProperty(doc, id, p.name, v, LOCAL))}
          />
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground" title={p.values.join(", ")}>
            {p.values.join(", ")}
          </span>
          <IconButton label={`Remove property ${p.name}`} onClick={() => change(() => renameVariantProperty(doc, id, p.name, null, LOCAL))}>
            <X className="size-3" />
          </IconButton>
        </div>
      ))}
      <ul className="flex flex-col">
        {variants.map((v, i) => (
          <li key={v} className="flex min-w-0">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 min-w-0 flex-1 justify-start gap-1.5 px-1 font-normal"
              title="Select this variant"
              onClick={() => useEditor.getState().select(v)}
            >
              <Component className="size-3 flex-none text-component" aria-hidden />
              <span className="truncate">{layerName(doc, v)}</span>
              {i === 0 && <span className="ml-auto text-2xs text-muted-foreground">Default</span>}
            </Button>
          </li>
        ))}
      </ul>
      {variants[0] && (
        <Button variant="outline" onClick={() => insertAsset({ kind: "component", id: variants[0] })} title="Places the default variant">
          Insert instance
        </Button>
      )}
    </Section>
  );
}

/** A layer inside a main: make its visibility or text a property instances can set. */
function BindSection({ id, main }: { id: string; main: string }) {
  const n = getNode(doc, id)!;
  const existing = componentProps(doc, main);
  const field = (type: PropType, attr: string, label: string) => (
    <>
      <datalist id={`props-${type}`}>
        {existing
          .filter((p) => p.type === type)
          .map((p) => (
            <option key={p.name} value={p.name} />
          ))}
      </datalist>
      <TextField
        className={`bind-${type}`}
        label={name(label)}
        title={`${label} property`}
        list={`props-${type}`}
        placeholder="Property name"
        value={attrsOf(n)?.get(attr)}
        onCommit={(v) => change(() => bindProperty(doc, id, type, v, LOCAL))}
      />
    </>
  );
  return (
    <Section title="Component property">
      {field("boolean", PROP_VISIBLE_ATTR, "Show/hide")}
      {isTextLayer(id) && field("text", PROP_TEXT_ATTR, "Text")}
      <Note>
        Instances can change {isTextLayer(id) ? "these" : "this"}
        {setOfMain(doc, main) ? " (in every variant)" : ""}.
      </Note>
    </Section>
  );
}

export function ComponentSection({ id }: { id: string }) {
  if (isComponentSet(doc, id)) return <SetSection id={id} />;
  if (isComponent(doc, id)) return <MainSection id={id} />;
  const main = instanceMain(doc, id);
  const inMain = componentRootOf(doc, id);
  // A layer in a main (or a nested instance's root there) can drive a property.
  if (inMain && (!instanceRootOf(doc, id) || instanceRootOf(doc, id) === id)) {
    return (
      <>
        {main !== undefined && <InstanceSection id={id} main={main} />}
        <BindSection id={id} main={inMain} />
      </>
    );
  }
  if (main !== undefined) return <InstanceSection id={id} main={main} />;
  // Inside an instance, edits are overrides; a plain layer gets "Create component" in the header.
  return null;
}

/** A plain layer (not a component, an instance or a layer inside one) can become a component. */
export function canMakeComponent(id: string): boolean {
  if (isComponentSet(doc, id) || isComponent(doc, id) || instanceMain(doc, id) !== undefined) return false;
  return !componentRootOf(doc, id) && !instanceRootOf(doc, id);
}

/** "Create component", as an icon in the layer header. */
export function CreateComponentButton() {
  return (
    <IconButton label="Create component" className="flex-none" onClick={createComponentFromSelection}>
      <Component />
    </IconButton>
  );
}
