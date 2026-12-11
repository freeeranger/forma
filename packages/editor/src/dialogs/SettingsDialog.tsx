/** Settings: the AI provider for the built-in chat (your own key), your name, and the Figma token. */
import { useEffect, useState } from "react";
import { api } from "../api";
import { useEditor } from "../state";
import { providerInfo, providersFor, useAiSettings, type Provider, type Settings } from "../panels/chat/settings";
import { Dialog } from "./Dialog";

export function SettingsDialog() {
  const [s, setS] = useState<Settings | null>(null);
  const [provider, setProvider] = useState<Provider>("anthropic");
  const [models, setModels] = useState<Partial<Record<Provider, string>>>({});
  const [key, setKey] = useState("");
  const [localUrl, setLocalUrl] = useState("");
  const [figma, setFigma] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const hosted = !!useEditor((st) => st.hosted);
  const st = useEditor.getState();
  const close = () => st.set({ dialog: null });

  useEffect(() => {
    api<Settings>("/api/settings", { global: true }).then((r) => {
      useAiSettings.getState().set(r);
      setS(r);
      setProvider(r.ai.provider);
      setModels(r.ai.models);
      setLocalUrl(r.ai.localUrl);
      setName(r.name ?? "");
    }).catch((e: Error) => setError(e.message));
  }, []);

  const save = async () => {
    setError("");
    try {
      // Through the shared store, so the chat panel's model and setup state follow.
      await useAiSettings.getState().save({
        ai: { provider, models, localUrl, ...(key ? { keys: { [provider]: key } } : {}) },
        ...(figma ? { figmaToken: figma } : {}),
        ...(!hosted ? { name } : {}),
      });
      st.notify("Settings saved");
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const removeKey = async (which: "ai" | "figma") => {
    setS(await useAiSettings.getState().save(which === "ai" ? { ai: { keys: { [provider]: "" } } } : { figmaToken: "" }));
  };

  const p = providerInfo(provider);
  return (
    <Dialog title="Settings" onClose={close}>
      {!s ? <p className="hint">{error || "Loading…"}</p> : (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}>
          {!hosted && (
            <label className="form-field">Your name <span className="muted small">(shown on comments)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="You" />
            </label>
          )}
          <h3 className="form-section">AI chat</h3>
          <p className="hint small">The built-in chat runs on Claude Code with your Claude plan{hosted ? " (when you run design on your own computer)" : ""}, or on your own API key. Keys stay on the server and are never sent back to the browser or saved in designs.</p>
          <label className="form-field">Provider
            <select value={provider} onChange={(e) => {
              setProvider(e.target.value as Provider);
              setKey("");
            }}>
              {/* A hosted server can't run things on your machine. */}
              {providersFor(hosted).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </label>
          <label className="form-field">Model
            <input
              list="model-suggestions"
              value={models[provider] ?? ""}
              placeholder={provider === "claude-code" ? "Claude Code's default" : p.models[0] ?? (provider === "local" ? "e.g. qwen3:32b" : "vendor/model")}
              onChange={(e) => setModels({ ...models, [provider]: e.target.value })}
            />
            <datalist id="model-suggestions">{p.models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          {provider === "local" && (
            <label className="form-field">Server URL (OpenAI-compatible)
              <input value={localUrl} onChange={(e) => setLocalUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
            </label>
          )}
          {provider !== "claude-code" && (
            <label className="form-field">API key {s.ai.keys[provider] && <span className="badge">saved</span>}
              <input type="password" autoComplete="off" value={key} placeholder={s.ai.keys[provider] ? "Leave empty to keep the saved key" : "Paste your key"} onChange={(e) => setKey(e.target.value)} />
            </label>
          )}
          <p className="hint small">{p.keyHint}{s.ai.keys[provider] && <> · <button type="button" className="link-btn" onClick={() => void removeKey("ai")}>Remove saved key</button></>}</p>
          <h3 className="form-section">Figma import</h3>
          <label className="form-field">Personal access token {s.figmaToken && <span className="badge">saved</span>}
            <input type="password" autoComplete="off" value={figma} placeholder={s.figmaToken ? "Leave empty to keep it" : "figd_…"} onChange={(e) => setFigma(e.target.value)} />
          </label>
          {s.figmaToken && <p className="hint small"><button type="button" className="link-btn" onClick={() => void removeKey("figma")}>Remove saved token</button></p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="row-end">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <button className="btn btn-primary">Save</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
