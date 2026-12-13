/** Settings: the AI provider for the built-in chat (your own key), your name, and the Figma token. */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useEditor } from "../state/store";
import { providerInfo, providersFor, useAiSettings, type Provider, type Settings } from "../panels/chat/settings";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { NativeSelect, NativeSelectOption } from "@/ui/native-select";
import { Dialog, DialogActions, Field, FormError, Hint, SectionTitle } from "./Dialog";

const Saved = () => (
  <Badge variant="secondary" className="text-muted-foreground">
    saved
  </Badge>
);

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
    api<Settings>("/api/settings", { global: true })
      .then((r) => {
        useAiSettings.getState().set(r);
        setS(r);
        setProvider(r.ai.provider);
        setModels(r.ai.models);
        setLocalUrl(r.ai.localUrl);
        setName(r.name ?? "");
      })
      .catch((e: Error) => setError(e.message));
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
      {!s ? (
        <Hint>{error || "Loading…"}</Hint>
      ) : (
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!hosted && (
            <Field label="Your name" note={<span className="font-normal text-muted-foreground">(shown on comments)</span>}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="You" />
            </Field>
          )}
          <SectionTitle className={hosted ? undefined : "mt-3"}>AI chat</SectionTitle>
          <Hint small>
            The built-in chat runs on Claude Code with your Claude plan{hosted ? " (when you run design on your own computer)" : ""}, or on
            your own API key. Keys stay on the server and are never sent back to the browser or saved in designs.
          </Hint>
          <Field label="Provider">
            <NativeSelect
              className="w-full"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as Provider);
                setKey("");
              }}
            >
              {/* A hosted server can't run things on your machine. */}
              {providersFor(hosted).map((x) => (
                <NativeSelectOption key={x.id} value={x.id}>
                  {x.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Model">
            <Input
              list="model-suggestions"
              value={models[provider] ?? ""}
              placeholder={
                provider === "claude-code"
                  ? "Claude Code's default"
                  : (p.models[0] ?? (provider === "local" ? "e.g. qwen3:32b" : "vendor/model"))
              }
              onChange={(e) => setModels({ ...models, [provider]: e.target.value })}
            />
            <datalist id="model-suggestions">
              {p.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
          {provider === "local" && (
            <Field label="Server URL (OpenAI-compatible)">
              <Input value={localUrl} onChange={(e) => setLocalUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
            </Field>
          )}
          {provider !== "claude-code" && (
            <Field label="API key" note={s.ai.keys[provider] && <Saved />}>
              <Input
                type="password"
                autoComplete="off"
                value={key}
                placeholder={s.ai.keys[provider] ? "Leave empty to keep the saved key" : "Paste your key"}
                onChange={(e) => setKey(e.target.value)}
              />
            </Field>
          )}
          <Hint small>
            {p.keyHint}
            {s.ai.keys[provider] && (
              <>
                {" "}
                ·{" "}
                <Button type="button" variant="link" className="h-auto text-2xs" onClick={() => void removeKey("ai")}>
                  Remove saved key
                </Button>
              </>
            )}
          </Hint>
          <SectionTitle className="mt-3">Figma import</SectionTitle>
          <Field label="Personal access token" note={s.figmaToken && <Saved />}>
            <Input
              type="password"
              autoComplete="off"
              value={figma}
              placeholder={s.figmaToken ? "Leave empty to keep it" : "figd_…"}
              onChange={(e) => setFigma(e.target.value)}
            />
          </Field>
          {s.figmaToken && (
            <Hint small>
              <Button type="button" variant="link" className="h-auto text-2xs" onClick={() => void removeKey("figma")}>
                Remove saved token
              </Button>
            </Hint>
          )}
          {error && <FormError>{error}</FormError>}
          <DialogActions>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
