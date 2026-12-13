/**
 * Variables: the design tokens in tokens.css (colors, spacing, radii, type
 * scale, shadows), edited one at a time or as raw CSS. Renaming a variable
 * updates every layer that uses it.
 */
import { useEffect, useState } from "react";
import { Braces, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  deleteToken,
  parseTokenModes,
  parseTokens,
  renameToken,
  setToken,
  setTokensCss,
  tokensCss,
  tokenUsage,
  type Token,
  type TokenKind,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { confirmDialog, promptDialog } from "../dialogs/ask";
import { ColorField, TextField } from "./properties/controls";
import { CodeEditor } from "../ui/highlight";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { cn } from "@/lib/utils";
import { useChanges } from "../state/changes";

/** Square previews beside a value field. */
const PREVIEW = "size-5 flex-none rounded-xs border";

const GROUPS: { kind: TokenKind; title: string }[] = [
  { kind: "color", title: "Colors" },
  { kind: "spacing", title: "Spacing" },
  { kind: "radius", title: "Radii" },
  { kind: "typography", title: "Typography" },
  { kind: "shadow", title: "Shadows" },
  { kind: "other", title: "Other" },
];

const NEW_DEFAULTS: Record<TokenKind, { prefix: string; value: string }> = {
  color: { prefix: "--color-", value: "#4f46e5" },
  spacing: { prefix: "--space-", value: "16px" },
  radius: { prefix: "--radius-", value: "8px" },
  typography: { prefix: "--font-size-", value: "16px" },
  shadow: { prefix: "--shadow-", value: "0 4px 12px rgb(0 0 0 / 0.12)" },
  other: { prefix: "--", value: "1" },
};

function run(fn: () => void) {
  try {
    fn();
    undoManager.stopCapturing();
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

/**
 * One variable. In a mode other than the default, the field edits the mode's value; an empty field means
 * the mode uses the default (shown as the placeholder), and the reset button goes back to it.
 */
function TokenRow({ token, uses, mode, modeValue }: { token: Token; uses: number; mode: string; modeValue?: string }) {
  const editable = canEdit();
  const inMode = mode !== "default";
  const value = inMode ? modeValue : token.value;
  const setValue = (v: string | null, final = true) => {
    if (v) {
      setToken(doc, token.name, v, LOCAL, inMode ? mode : undefined);
      if (final) undoManager.stopCapturing();
    }
  };
  return (
    <li className="token-row flex flex-col gap-1">
      {/* The name reads as a label until edited: a borderless field (TextField is shared, so styled from here). */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_24px] items-center gap-1 [&>label]:h-6 [&>label]:bg-transparent [&>label:focus-within]:bg-background [&>label:hover]:bg-muted">
        <TextField
          value={token.name}
          mono
          title="Variable name (renaming updates every use)"
          onCommit={(v) => v && v !== token.name && run(() => renameToken(doc, token.name, v.startsWith("--") ? v : `--${v}`, LOCAL))}
        />
        <span className="text-2xs text-muted-foreground tabular-nums" title={`${uses} layer${uses === 1 ? "" : "s"} use this`}>
          {uses || ""}
        </span>
        {editable && !inMode && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Delete ${token.name}`}
            title="Delete"
            onClick={() => run(() => deleteToken(doc, token.name, LOCAL))}
          >
            <Trash2 className="size-3.5" />
          </Button>
        )}
        {editable && inMode && modeValue !== undefined && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Use the default value of ${token.name} in ${mode}`}
            title="Use the default value"
            onClick={() => run(() => deleteToken(doc, token.name, LOCAL, mode))}
          >
            <RotateCcw className="size-3.5" />
          </Button>
        )}
      </div>
      {token.kind === "color" ? (
        <ColorField
          label={token.name}
          value={value}
          computed={inMode ? token.value : undefined}
          onChange={(v, final) => setValue(v, final)}
        />
      ) : (
        <div className="flex items-center gap-1.5 [&>label]:flex-1">
          {token.kind === "shadow" && (
            <span className={cn(PREVIEW, "bg-background")} style={{ boxShadow: `var(${token.name})` }} aria-hidden />
          )}
          {/* Two opposite corners only, so even a large radius still reads as a corner. */}
          {token.kind === "radius" && (
            <span
              className={cn(PREVIEW, "border-primary bg-primary-soft")}
              style={{ borderTopLeftRadius: `var(${token.name})`, borderBottomRightRadius: `var(${token.name})` }}
              aria-hidden
            />
          )}
          {token.kind === "spacing" && (
            <span
              className="h-2.5 min-w-0.5 flex-none rounded-xs bg-primary/50"
              style={{ width: `min(var(${token.name}), 64px)` }}
              aria-hidden
            />
          )}
          <TextField
            value={value}
            placeholder={inMode ? token.value : undefined}
            mono
            title={`${token.name} value${inMode ? ` in ${mode}` : ""}`}
            onCommit={(v) => setValue(v)}
          />
        </div>
      )}
    </li>
  );
}

function AddToken({ kind, onDone }: { kind: TokenKind; onDone: () => void }) {
  const d = NEW_DEFAULTS[kind];
  const [name, setName] = useState(d.prefix);
  const [value, setValue] = useState(d.value);
  const submit = () =>
    run(() => {
      setToken(doc, name.startsWith("--") ? name : `--${name}`, value, LOCAL);
      onDone();
    });
  return (
    <form
      className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        className="font-mono text-2xs"
        value={name}
        aria-label="New variable name"
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onDone();
        }}
      />
      <Input
        className="font-mono text-2xs"
        value={value}
        aria-label="New variable value"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <Button type="submit">Add</Button>
    </form>
  );
}

function RawEditor() {
  const css = tokensCss(doc);
  const [base, setBase] = useState(css);
  const [draft, setDraft] = useState(css);
  const dirty = draft !== base;
  const stale = css !== base; // someone (a collaborator, an agent, a file edit) changed tokens.css meanwhile
  useEffect(() => {
    if (!dirty && stale) {
      setBase(css);
      setDraft(css);
    }
  }, [css, dirty, stale]);
  const save = async () => {
    if (
      stale &&
      !(await confirmDialog({
        title: "Replace newer changes?",
        message: "Someone changed tokens.css while you were editing. Saving replaces their version with yours.",
        confirm: "Replace",
        danger: true,
      }))
    )
      return;
    run(() => setTokensCss(doc, draft, LOCAL));
    setBase(draft);
  };
  return (
    <div className="flex flex-col gap-2 px-3">
      <CodeEditor
        value={draft}
        lang="css"
        ariaLabel="tokens.css"
        readOnly={!canEdit()}
        onChange={setDraft}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {dirty && stale && <p className="text-2xs text-muted-foreground">tokens.css changed since you started editing.</p>}
      {dirty && (
        <div className="flex justify-end gap-1.5">
          <Button
            variant="outline"
            onClick={() => {
              setDraft(css);
              setBase(css);
            }}
          >
            Revert
          </Button>
          <Button onClick={() => void save()}>Save</Button>
        </div>
      )}
    </div>
  );
}

export function VariablesPanel() {
  useChanges(["any"]);
  const [raw, setRaw] = useState(false);
  const [adding, setAdding] = useState<TokenKind | null>(null);
  const [mode, setMode] = useState("default");
  const [newModes, setNewModes] = useState<string[]>([]);
  const css = tokensCss(doc);
  const tokens = parseTokens(css);
  const withModes = parseTokenModes(css);
  const modes = [...new Set([...withModes.modes, ...newModes])];
  const modeValues = new Map(withModes.tokens.map((t) => [t.name, t.modes]));
  const usage = tokenUsage(doc);
  const editable = canEdit();
  const addMode = async () => {
    const name = await promptDialog({
      title: "New mode",
      label: "Mode name",
      placeholder: "dark",
      confirm: "Add mode",
      validate: (v) =>
        /^[a-zA-Z][\w-]*$/.test(v) ? (modes.includes(v) ? "That mode exists already." : null) : "Use letters, digits and dashes.",
    });
    if (!name) return;
    setNewModes((m) => [...m, name]);
    setMode(name);
  };

  return (
    <div className="flex flex-col pb-3">
      <div className="flex h-10 flex-none items-center gap-1 pr-1.5 pl-3">
        {raw ? (
          <span className="flex-1 font-mono text-2xs text-muted-foreground">tokens.css</span>
        ) : modes.length > 0 ? (
          <label className="flex min-w-0 flex-1 items-center gap-2" title="Edit the values used in this mode">
            <span className="text-2xs text-muted-foreground">Mode</span>
            <NativeSelect className="min-w-0 flex-1" value={mode} aria-label="Mode" onChange={(e) => setMode(e.target.value)}>
              <NativeSelectOption value="default">Default</NativeSelectOption>
              {modes.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {m}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        ) : (
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">{tokens.length} variables in tokens.css</span>
        )}
        {!raw && editable && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Add mode"
            title="Add a mode (e.g. dark): other values for the same variables"
            onClick={() => void addMode()}
          >
            <Plus className="size-3.5" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={raw}
          aria-label="Edit as CSS"
          title="Edit tokens.css as CSS"
          onClick={() => setRaw(!raw)}
        >
          <Braces className="size-3.5" />
        </Button>
      </div>
      {raw ? (
        <RawEditor />
      ) : (
        <fieldset className="m-0 min-w-0 border-0 border-t p-0" disabled={!editable}>
          {GROUPS.map(({ kind, title }) => {
            const list = tokens.filter((t) => t.kind === kind);
            if (!list.length && kind === "other" && adding !== "other") return null;
            return (
              <section key={kind} className="token-group border-b px-3 pb-3">
                <header className="flex h-9 items-center justify-between">
                  <h3 className="text-xs font-semibold">{title}</h3>
                  {editable && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="-mr-1.5"
                      aria-label={`Add ${title.toLowerCase()} variable`}
                      title="Add variable"
                      onClick={() => setAdding(kind)}
                    >
                      <Plus className="size-3.5" />
                    </Button>
                  )}
                </header>
                <ul className="flex flex-col gap-2">
                  {list.map((t) => (
                    <TokenRow key={t.name} token={t} uses={usage.get(t.name) ?? 0} mode={mode} modeValue={modeValues.get(t.name)?.[mode]} />
                  ))}
                </ul>
                {adding === kind && <AddToken kind={kind} onDone={() => setAdding(null)} />}
              </section>
            );
          })}
        </fieldset>
      )}
      <p className="px-3 pt-3 text-2xs text-muted-foreground">
        Use variables in any style field as var(--name). Agents read and change them too.
        {modes.length > 0 && " A frame uses a mode when you pick it under Theme in its properties."}
      </p>
    </div>
  );
}
