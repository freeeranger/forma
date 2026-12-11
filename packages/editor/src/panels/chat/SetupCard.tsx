/**
 * The chat's inline setup: pick a provider, paste a key (or a local server's
 * URL), optionally a model. Shown instead of the composer until the chat can
 * run, and again when the server rejects the key.
 */
import { useEffect, useId, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { claudeCodeReady, modelLabel, modelOf, providerInfo, providersFor, useAiSettings, type ClaudeCodeStatus, type Provider, type Settings } from "./settings";
import { Code } from "../../ui/highlight";

const INSTALL_URL = "https://code.claude.com/docs/en/setup";

/** Where the person's Claude Code stands, and what to do next. */
function ClaudeCodeState({ status, id }: { status: ClaudeCodeStatus | null; id: string }) {
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    await useAiSettings.getState().checkClaudeCode(true);
    setChecking(false);
  };
  const again = (
    <button type="button" className="btn btn-small" onClick={() => void check()} disabled={checking}>
      <RefreshCw size={12} aria-hidden className={checking ? "spin" : ""} /> Check again
    </button>
  );
  let body;
  if (!status) body = <p>Looking for Claude Code on this computer…</p>;
  else if (!status.installed) {
    body = <><p>Claude Code isn't installed on this computer. <a href={INSTALL_URL} target="_blank" rel="noopener noreferrer">Install it</a>, sign in, then check again.</p>{again}</>;
  } else if (!status.loggedIn) {
    body = <><p>Claude Code {status.version} is installed but not signed in. Run <Code code="claude auth login" lang="shell" /> in a terminal, then check again.</p>{again}</>;
  } else {
    body = <p>Found Claude Code {status.version}, signed in {status.authMethod === "claude.ai" ? "with your Claude plan" : "with its own API key"}.</p>;
  }
  return <div className="chat-setup-status" id={`${id}-hint`} role="status">{body}</div>;
}

export function SetupCard({ settings, hosted, fix, onDone }: {
  settings: Settings;
  hosted: boolean;
  /** Opened from a rejected key: says so, and can be cancelled. */
  fix?: boolean;
  onDone?: () => void;
}) {
  const offered = providersFor(hosted);
  const claudeCode = useAiSettings((s) => s.claudeCode);
  // Nothing set up yet and Claude Code is ready on this computer: that's the easiest start.
  const fresh = settings.ai.provider === "anthropic" && !Object.values(settings.ai.keys).some(Boolean);
  const [provider, setProvider] = useState<Provider>(
    !hosted && fresh && claudeCodeReady(claudeCode) ? "claude-code"
      : offered.some((p) => p.id === settings.ai.provider) ? settings.ai.provider : "anthropic",
  );
  const [key, setKey] = useState("");
  const [model, setModel] = useState(settings.ai.models[provider] ?? "");
  const [localUrl, setLocalUrl] = useState(settings.ai.localUrl);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fix) first.current?.focus();
  }, [fix]);

  const info = providerInfo(provider);
  const local = provider === "local";
  const cc = provider === "claude-code";
  const saved = !!settings.ai.keys[provider];
  // OpenRouter and local servers have no default model, so one must be given once.
  const fallback = modelOf(settings, provider);
  const canSave = !saving && (cc
    ? claudeCodeReady(claudeCode)
    : (local ? !!localUrl.trim() : !!key.trim() || (saved && !fix)) && (!!model.trim() || !!fallback));

  const save = async () => {
    setError("");
    setSaving(true);
    try {
      await useAiSettings.getState().save({
        ai: {
          provider,
          ...(model.trim() ? { models: { [provider]: model.trim() } } : {}),
          ...(key.trim() ? { keys: { [provider]: key.trim() } } : {}),
          ...(local ? { localUrl } : {}),
        },
      });
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="chat-setup" aria-labelledby={`${id}-title`} onSubmit={(e) => {
      e.preventDefault();
      if (canSave) void save();
    }}>
      <h3 id={`${id}-title`}>{fix && !cc ? "Update your API key" : "Connect a model"}</h3>
      <p className="chat-setup-lead">
        {cc ? info.keyHint
          : fix ? "The provider didn't accept the saved key. Paste a new one."
          : "Use Claude Code with your Claude plan, or your own API key. Keys stay on the server and are never saved in designs."}
      </p>
      <label className="form-field">Provider
        <select value={provider} onChange={(e) => {
          const p = e.target.value as Provider;
          setProvider(p);
          setKey("");
          setModel(settings.ai.models[p] ?? "");
        }}>
          {/* A hosted server can't run things on your machine. */}
          {offered.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      {local && (
        <label className="form-field">Server URL
          <input ref={first} value={localUrl} onChange={(e) => setLocalUrl(e.target.value)} placeholder="http://localhost:11434/v1" spellCheck={false} />
        </label>
      )}
      {cc && <ClaudeCodeState status={claudeCode} id={id} />}
      {!cc && (!local || fix) && (
        <label className="form-field">
          <span>API key {saved && !fix && <span className="badge">saved</span>}</span>
          <input
            ref={local ? undefined : first}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={saved && !fix ? "Leave empty to keep the saved key" : "Paste your key"}
            aria-describedby={`${id}-hint`}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
      )}
      {!cc && <p className="chat-setup-hint" id={`${id}-hint`}>
        {info.keyUrl ? <>Get one at <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">{new URL(info.keyUrl).host}</a></> : "An OpenAI-compatible server such as Ollama or LM Studio."}
      </p>}
      <label className="form-field">
        <span>Model {(!!fallback || cc) && <span className="muted">(optional)</span>}</span>
        <input
          list={`${id}-models`}
          value={model}
          spellCheck={false}
          placeholder={cc ? "Claude Code's default" : fallback || (local ? "e.g. qwen3:32b" : "vendor/model")}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id={`${id}-models`}>{info.models.map((m) => <option key={m} value={m}>{modelLabel(m)}</option>)}</datalist>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="chat-setup-actions">
        {fix && <button type="button" className="btn" onClick={onDone}>Cancel</button>}
        <button className="btn btn-primary" disabled={!canSave}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
