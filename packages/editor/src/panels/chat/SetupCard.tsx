/**
 * The chat's inline setup: pick a provider, paste a key (or a local server's
 * URL), optionally a model. Shown instead of the composer until the chat can
 * run, and again when the server rejects the key.
 */
import { useEffect, useId, useRef, useState } from "react";
import { modelOf, PROVIDERS, providerInfo, useAiSettings, type Provider, type Settings } from "./settings";

export function SetupCard({ settings, hosted, fix, onDone }: {
  settings: Settings;
  hosted: boolean;
  /** Opened from a rejected key: says so, and can be cancelled. */
  fix?: boolean;
  onDone?: () => void;
}) {
  const [provider, setProvider] = useState<Provider>(hosted && settings.ai.provider === "local" ? "anthropic" : settings.ai.provider);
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
  const saved = !!settings.ai.keys[provider];
  // OpenRouter and local servers have no default model, so one must be given once.
  const fallback = modelOf(settings, provider);
  const canSave = !saving && (local ? !!localUrl.trim() : !!key.trim() || (saved && !fix)) && (!!model.trim() || !!fallback);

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
      <h3 id={`${id}-title`}>{fix ? "Update your API key" : "Connect a model"}</h3>
      <p className="chat-setup-lead">
        {fix ? "The provider didn't accept the saved key. Paste a new one." : "The chat runs on your own API key. It stays on the server and is never saved in designs."}
      </p>
      <label className="form-field">Provider
        <select value={provider} onChange={(e) => {
          const p = e.target.value as Provider;
          setProvider(p);
          setKey("");
          setModel(settings.ai.models[p] ?? "");
        }}>
          {/* A hosted server can't reach models on your machine. */}
          {PROVIDERS.filter((x) => !hosted || x.id !== "local").map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      {local && (
        <label className="form-field">Server URL
          <input ref={first} value={localUrl} onChange={(e) => setLocalUrl(e.target.value)} placeholder="http://localhost:11434/v1" spellCheck={false} />
        </label>
      )}
      {(!local || fix) && (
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
      <p className="chat-setup-hint" id={`${id}-hint`}>
        {info.keyUrl ? <>Get one at <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">{new URL(info.keyUrl).host}</a></> : "An OpenAI-compatible server such as Ollama or LM Studio."}
      </p>
      <label className="form-field">
        <span>Model {!!fallback && <span className="muted">(optional)</span>}</span>
        <input
          list={`${id}-models`}
          value={model}
          spellCheck={false}
          placeholder={fallback || (local ? "e.g. qwen3:32b" : "vendor/model")}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id={`${id}-models`}>{info.models.map((m) => <option key={m} value={m} />)}</datalist>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="chat-setup-actions">
        {fix && <button type="button" className="btn" onClick={onDone}>Cancel</button>}
        <button className="btn btn-primary" disabled={!canSave}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
