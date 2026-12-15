/**
 * Pick a provider's model: the newest of each family first, older versions under
 * "More models", and "Custom…" to type any id. Providers without a list (OpenRouter,
 * local servers) get a text field. Used by Settings and the chat's setup card.
 */
import { useEffect, useState } from "react";
import { Input } from "@/ui/input";
import type { MenuEntry } from "@/ui/Menu";
import { Picker } from "@/ui/picker";
import { modelLabel, providerInfo, type Provider } from "./settings";

export function ModelPicker({
  id,
  provider,
  value,
  onChange,
  live,
}: {
  id: string;
  /** Report every keystroke in the id field (a form saved later), not just Enter or leaving it. */
  live?: boolean;
  provider: Provider;
  /** The saved model; "" = the provider's default. */
  value: string;
  onChange: (model: string) => void;
}) {
  const info = providerInfo(provider);
  const known = [...info.models, ...(info.more ?? [])];
  // An id we can't name is a custom one.
  const [custom, setCustom] = useState(!!value && !known.includes(value) && modelLabel(value) === value);
  const placeholder = provider === "local" ? "e.g. qwen3:32b" : provider === "openrouter" ? "vendor/model" : "Model id";
  if (!info.models.length) return <ModelText id={id} value={value} placeholder={placeholder} onChange={onChange} live={live} />;

  const cc = provider === "claude-code";
  // Anthropic and OpenAI use their first model when none is saved.
  const current = value || (cc ? "" : info.models[0]);
  const pick = (m: string) => () => {
    setCustom(false);
    onChange(m);
  };
  const item = (m: string): MenuEntry => ({ label: modelLabel(m), title: m, checked: !custom && current === m, run: pick(m) });
  const items = (): MenuEntry[] => [
    ...(cc ? [{ label: "Default", title: "Claude Code's default", checked: !custom && !current, run: pick("") }] : []),
    ...info.models.map(item),
    ...(info.more?.length ? [{ label: "More models", submenu: info.more.map(item) }] : []),
    "separator",
    { label: "Custom…", checked: custom, run: () => setCustom(true) },
  ];
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <Picker id={id} label="Model" value={custom ? "Custom" : current ? modelLabel(current) : "Default"} items={items} />
      {custom && (
        <ModelText id={`${id}-custom`} label="Model id" value={value} placeholder={placeholder} onChange={onChange} live={live} autoFocus />
      )}
    </div>
  );
}

/** A model id typed out, taken on Enter or when the field loses focus. */
function ModelText({
  id,
  label,
  value,
  placeholder,
  onChange,
  autoFocus,
  live,
}: {
  id: string;
  live?: boolean;
  label?: string;
  value: string;
  placeholder: string;
  onChange: (model: string) => void;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() !== value) onChange(draft.trim());
  };
  return (
    <Input
      id={id}
      aria-label={label}
      className="h-8 text-sm"
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      autoFocus={autoFocus}
      onChange={(e) => (live ? onChange(e.target.value) : setDraft(e.target.value))}
      onBlur={live ? undefined : commit}
      onKeyDown={(e) => {
        if (!live && e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}
