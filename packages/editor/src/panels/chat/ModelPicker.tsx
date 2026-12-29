/**
 * Pick a provider's model, from the list it gives itself (chat/models.ts on the server): the newest of each family,
 * older versions under "More models", and "Custom…" to type any id. A provider with hundreds, or whose models are the
 * ones you installed (OpenRouter, a local server), gets a text field that suggests them. Used by Settings and the
 * chat's setup card.
 */
import { useEffect, useRef, useState } from "react";
import type { ModelOption } from "@forma/core";
import { ChevronDown } from "@/ui/icons";
import { Input } from "@/ui/input";
import { tidy, type MenuEntry } from "@/ui/Menu";
import { Picker } from "@/ui/picker";
import { Suggest } from "@/ui/suggest";
import { defaultName, modelLabel, modelsOf, optionOf, providerInfo, useAiSettings, type Provider } from "./settings";

/**
 * A provider's models as menu items, with the saved one (`current`) among them, checked if it's `inUse`. `onUpdate`:
 * where a model too new for the Claude Code there leads.
 */
export function modelItems(
  p: Provider,
  current: string,
  pick: (id: string) => void,
  { inUse = true, onUpdate }: { inUse?: boolean; onUpdate?: () => void } = {},
): MenuEntry[] {
  const models = modelsOf(p);
  const chosen = current && (optionOf(current, p)?.id ?? current);
  const item = (m: ModelOption): MenuEntry => ({
    label: m.name,
    title: m.about || m.id,
    hint: m.id ? undefined : defaultName(),
    checked: inUse && chosen === m.id,
    run: () => pick(m.id),
  });
  const newest = models.filter((m) => !m.older && !m.needsUpdate);
  const older = models.filter((m) => m.older);
  return [
    ...newest.map(item),
    // One that isn't in the list stays in the menu.
    ...(chosen && !models.some((m) => m.id === chosen) ? [item({ id: chosen, name: modelLabel(chosen, p) })] : []),
    ...models
      .filter((m) => m.needsUpdate)
      .map((m) => ({ label: m.name, title: "Needs a newer Claude Code", hint: "Needs an update", run: onUpdate, disabled: !onUpdate })),
    ...(older.length ? [{ label: "More models", submenu: older.map(item) }] : []),
  ];
}

export function ModelPicker({
  id,
  provider,
  value,
  onChange,
  live,
  localUrl,
}: {
  id: string;
  /** Report every keystroke in the id field (a form saved later), not just Enter or leaving it. */
  live?: boolean;
  provider: Provider;
  /** The saved model; "" = the provider's default. */
  value: string;
  onChange: (model: string) => void;
  /** The local server being set up, when it isn't saved yet. */
  localUrl?: string;
}) {
  const models = useAiSettings((s) => s.models[provider])?.models ?? [];
  useEffect(() => {
    // While its address is typed, once that pauses.
    const t = setTimeout(() => void useAiSettings.getState().loadModels(provider, { url: localUrl }), localUrl === undefined ? 0 : 400);
    return () => clearTimeout(t);
  }, [provider, localUrl]);
  const [custom, setCustom] = useState(false);
  const placeholder = provider === "local" ? "e.g. qwen3:32b" : provider === "openrouter" ? "vendor/model" : "Model id";
  if (!providerInfo(provider).lists)
    return <ModelText id={id} value={value} placeholder={placeholder} models={models} onChange={onChange} live={live} />;

  // Without a choice, Anthropic and OpenAI use their first model.
  const current = value || (provider === "claude-code" ? "" : (models[0]?.id ?? ""));
  const items = () =>
    tidy([
      ...modelItems(
        provider,
        current,
        (m) => {
          setCustom(false);
          onChange(m);
        },
        { inUse: !custom },
      ),
      "separator",
      { label: "Custom…", checked: custom, run: () => setCustom(true) },
    ]);
  const byDefault = provider === "claude-code" ? ["Default", defaultName()].filter(Boolean).join(" · ") : "Default";
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <Picker id={id} label="Model" value={custom ? "Custom" : current ? modelLabel(current, provider) : byDefault} items={items} />
      {custom && (
        <ModelText id={`${id}-custom`} label="Model id" value={value} placeholder={placeholder} onChange={onChange} live={live} autoFocus />
      )}
    </div>
  );
}

/**
 * A model id typed out, taken on Enter or when the field loses focus. `models` are suggested; without any yet it's the
 * same field, as the list can come while you type.
 */
function ModelText({
  id,
  label,
  value,
  placeholder,
  models,
  onChange,
  autoFocus,
  live,
}: {
  id: string;
  live?: boolean;
  label?: string;
  value: string;
  placeholder: string;
  models?: ModelOption[];
  onChange: (model: string) => void;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setDraft(value), [value]);
  const change = (text: string) => {
    setDraft(text);
    if (live) onChange(text);
  };
  const commit = () => {
    if (draft.trim() !== value) onChange(draft.trim());
  };
  const input = (
    <Input
      id={id}
      aria-label={label}
      className={models?.length ? "h-8 pr-7 text-sm" : "h-8 text-sm"}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      autoCapitalize="none"
      autoFocus={autoFocus}
      onChange={models ? undefined : (e) => change(e.target.value)}
      onBlur={live ? undefined : commit}
      onKeyDown={(e) => {
        if (!live && e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
  if (!models) return input;
  return (
    <div ref={box} className="relative w-full min-w-0">
      <Suggest
        items={models.map((m) => m.id)}
        words={(m) => models.find((x) => x.id === m)?.name ?? ""}
        value={draft}
        unchanged={value}
        anchor={box}
        onValueChange={change}
        onPick={(m) => {
          setDraft(m);
          onChange(m);
        }}
      >
        {input}
      </Suggest>
      {models.length > 0 && (
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
      )}
    </div>
  );
}
