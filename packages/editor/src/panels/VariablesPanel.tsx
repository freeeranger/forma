/**
 * Variables: the design tokens in tokens.css (colors, spacing, radii, type
 * scale, shadows), edited one at a time or as raw CSS. Renaming a variable
 * updates every layer that uses it.
 */
import { useEffect, useState } from "react";
import { Braces, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  deleteToken, parseTokenModes, parseTokens, renameToken, setToken, setTokensCss, tokensCss, tokenUsage, type Token, type TokenKind,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../doc";
import { canEdit, useEditor } from "../state";
import { confirmDialog, promptDialog } from "../dialogs/ask";
import { ColorField, TextField } from "./properties/controls";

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
    <li className="token-row">
      <div className="token-name">
        <TextField
          value={token.name}
          mono
          title="Variable name (renaming updates every use)"
          onCommit={(v) => v && v !== token.name && run(() => renameToken(doc, token.name, v.startsWith("--") ? v : `--${v}`, LOCAL))}
        />
        <span className="muted small" title={`${uses} layer${uses === 1 ? "" : "s"} use this`}>{uses || ""}</span>
        {editable && !inMode && (
          <button className="icon-btn" aria-label={`Delete ${token.name}`} title="Delete" onClick={() => run(() => deleteToken(doc, token.name, LOCAL))}>
            <Trash2 size={12} />
          </button>
        )}
        {editable && inMode && modeValue !== undefined && (
          <button className="icon-btn" aria-label={`Use the default value of ${token.name} in ${mode}`} title="Use the default value" onClick={() => run(() => deleteToken(doc, token.name, LOCAL, mode))}>
            <RotateCcw size={12} />
          </button>
        )}
      </div>
      {token.kind === "color" ? (
        <ColorField label={token.name} value={value} computed={inMode ? token.value : undefined} onChange={(v, final) => setValue(v, final)} />
      ) : (
        <div className="token-value">
          {token.kind === "shadow" && <span className="shadow-preview" style={{ boxShadow: `var(${token.name})` }} aria-hidden />}
          {token.kind === "radius" && <span className="radius-preview" style={{ borderRadius: `var(${token.name})` }} aria-hidden />}
          {token.kind === "spacing" && <span className="space-preview" style={{ width: `min(var(${token.name}), 64px)` }} aria-hidden />}
          <TextField value={value} placeholder={inMode ? token.value : undefined} mono title={`${token.name} value${inMode ? ` in ${mode}` : ""}`} onCommit={(v) => setValue(v)} />
        </div>
      )}
    </li>
  );
}

function AddToken({ kind, onDone }: { kind: TokenKind; onDone: () => void }) {
  const d = NEW_DEFAULTS[kind];
  const [name, setName] = useState(d.prefix);
  const [value, setValue] = useState(d.value);
  const submit = () => run(() => {
    setToken(doc, name.startsWith("--") ? name : `--${name}`, value, LOCAL);
    onDone();
  });
  return (
    <form className="token-add" onSubmit={(e) => {
      e.preventDefault();
      submit();
    }}>
      <input className="mono" value={name} aria-label="New variable name" autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onDone();
      }} />
      <input className="mono" value={value} aria-label="New variable value" onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <button className="btn btn-primary">Add</button>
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
    if (stale && !await confirmDialog({
      title: "Replace newer changes?",
      message: "Someone changed tokens.css while you were editing. Saving replaces their version with yours.",
      confirm: "Replace",
      danger: true,
    })) return;
    run(() => setTokensCss(doc, draft, LOCAL));
    setBase(draft);
  };
  return (
    <div className="raw-tokens">
      <textarea
        className="mono"
        value={draft}
        spellCheck={false}
        aria-label="tokens.css"
        readOnly={!canEdit()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {dirty && stale && <p className="hint small">tokens.css changed since you started editing.</p>}
      {dirty && (
        <div className="row-end">
          <button className="btn" onClick={() => {
            setDraft(css);
            setBase(css);
          }}>Revert</button>
          <button className="btn btn-primary" onClick={() => void save()}>Save</button>
        </div>
      )}
    </div>
  );
}

export function VariablesPanel() {
  useEditor((s) => s.version);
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
      title: "New mode", label: "Mode name", placeholder: "dark", confirm: "Add mode",
      validate: (v) => (/^[a-zA-Z][\w-]*$/.test(v) ? (modes.includes(v) ? "That mode exists already." : null) : "Use letters, digits and dashes."),
    });
    if (!name) return;
    setNewModes((m) => [...m, name]);
    setMode(name);
  };

  return (
    <div className="variables-panel">
      <div className="panel-toolbar">
        {!raw && (modes.length > 0 ? (
          <label className="field is-select mode-select" title="Edit the values used in this mode">
            <span className="field-label">Mode</span>
            <select value={mode} aria-label="Mode" onChange={(e) => setMode(e.target.value)}>
              <option value="default">Default</option>
              {modes.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        ) : <span className="muted small">{tokens.length} variables in tokens.css</span>)}
        {!raw && editable && (
          <button className="icon-btn" aria-label="Add mode" title="Add a mode (e.g. dark): other values for the same variables" onClick={() => void addMode()}>
            <Plus size={14} />
          </button>
        )}
        <button className={"icon-btn" + (raw ? " is-active" : "")} aria-pressed={raw} aria-label="Edit as CSS" title="Edit tokens.css as CSS" onClick={() => setRaw(!raw)}>
          <Braces size={14} />
        </button>
      </div>
      {raw ? <RawEditor /> : <fieldset className="tokens-fieldset" disabled={!editable}>{GROUPS.map(({ kind, title }) => {
        const list = tokens.filter((t) => t.kind === kind);
        if (!list.length && kind === "other" && adding !== "other") return null;
        return (
          <section key={kind} className="token-group">
            <header className="token-group-head">
              <h3>{title}</h3>
              {editable && (
                <button className="icon-btn" aria-label={`Add ${title.toLowerCase()} variable`} title="Add variable" onClick={() => setAdding(kind)}>
                  <Plus size={14} />
                </button>
              )}
            </header>
            <ul className="token-list">
              {list.map((t) => <TokenRow key={t.name} token={t} uses={usage.get(t.name) ?? 0} mode={mode} modeValue={modeValues.get(t.name)?.[mode]} />)}
            </ul>
            {adding === kind && <AddToken kind={kind} onDone={() => setAdding(null)} />}
          </section>
        );
      })}</fieldset>}
      <p className="hint small">
        Use variables in any style field as var(--name). Agents read and change them too.
        {modes.length > 0 && " A frame uses a mode when you pick it under Theme in its properties."}
      </p>
    </div>
  );
}
