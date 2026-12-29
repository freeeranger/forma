/**
 * Settings › AI chat: the environment variables a provider gets. Claude Code takes any, and what it's known to listen to
 * is suggested; for the others Forma knows a few. A value that holds a key isn't shown again once it's saved.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { ENV_HINTS, envProblem, isSecretEnv, type EnvVar } from "@forma/core";
import { Button } from "@/ui/button";
import { Plus, Trash2, X } from "@/ui/icons";
import { Input } from "@/ui/input";
import { Suggest } from "@/ui/suggest";
import type { Provider, Settings, SettingsPatch } from "../panels/chat/settings";
import { Row, SaveField, Section } from "./settingsLayout";

type Save = (patch: SettingsPatch) => Promise<boolean>;

const ABOUT: Partial<Record<Provider, string>> = {
  "claude-code": "Set each time Claude Code starts, such as CLAUDE_CONFIG_DIR to use another config folder.",
  anthropic: "Such as ANTHROPIC_BASE_URL, to go through a gateway.",
  openai: "Such as OPENAI_BASE_URL, to go through a gateway.",
};

const about = (provider: Provider, name: string) => ENV_HINTS[provider]?.find((h) => h.name === name)?.about;

export function EnvSection({ s, provider, save, canAdd }: { s: Settings; provider: Provider; save: Save; canAdd: boolean }) {
  const vars = s.ai.env[provider] ?? [];
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  /** Added with Enter: the keyboard goes on from the button. */
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (!refocus) return;
    add.current?.focus();
    setRefocus(false);
  }, [refocus]);
  // Nothing listens to one there.
  if (!ENV_HINTS[provider] || (!canAdd && !vars.length)) return null;
  const set = (name: string, value: string | null) => save({ ai: { env: { [provider]: { [name]: value } } } });
  return (
    <Section
      title="Environment variables"
      action={
        canAdd && (
          <Button ref={add} variant="ghost" size="sm" className="pointer-coarse:h-9" disabled={adding} onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add variable
          </Button>
        )
      }
    >
      {vars.map((v) => (
        <Variable key={`${v.name}${v.value === undefined}`} provider={provider} v={v} locked={!canAdd} set={set} />
      ))}
      {adding && (
        <NewVariable
          provider={provider}
          taken={vars.map((v) => v.name)}
          set={set}
          onDone={(byKey) => {
            setAdding(false);
            setRefocus(byKey);
          }}
        />
      )}
      {!vars.length && !adding && <p className="m-0 py-3 text-xs text-muted-foreground">{ABOUT[provider]}</p>}
    </Section>
  );
}

/** A name that breaks after its underscores, where it has to. */
const EnvName = ({ name }: { name: string }) => (
  <span className="min-w-0 font-mono text-xs wrap-anywhere">
    {name.split("_").map((part, i) => (
      <Fragment key={i}>
        {i > 0 && (
          <>
            _<wbr />
          </>
        )}
        {part}
      </Fragment>
    ))}
  </span>
);

function Variable({
  provider,
  v,
  locked,
  set,
}: {
  provider: Provider;
  v: EnvVar;
  /** It can only be removed. */
  locked: boolean;
  set: (name: string, value: string | null) => Promise<boolean>;
}) {
  const id = `settings-env-${v.name}`;
  const hidden = v.value === undefined;
  return (
    <Row title={<EnvName name={v.name} />} htmlFor={id} description={about(provider, v.name)}>
      <SaveField
        id={id}
        className="font-mono text-xs"
        type={hidden || isSecretEnv(v.name) ? "password" : undefined}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={locked}
        clearOnSave={hidden}
        value={v.value ?? ""}
        placeholder={hidden ? "••••••••••••••••" : "Unset"}
        // Without a value Claude Code doesn't get one that Forma itself was started with. The others have none to leave out.
        onSave={(value) => set(v.name, value.trim() || provider === "claude-code" ? value : null)}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Remove ${v.name}`}
        title="Remove"
        className="text-muted-foreground"
        onClick={() => void set(v.name, null)}
      >
        <Trash2 />
      </Button>
    </Row>
  );
}

/** A name (suggested, or typed) and its value, saved on Enter or when you leave it with both filled in. */
function NewVariable({
  provider,
  taken,
  set,
  onDone,
}: {
  provider: Provider;
  taken: string[];
  set: (name: string, value: string | null) => Promise<boolean>;
  onDone: (byKey: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [left, setLeft] = useState(false);
  const saving = useRef(false);
  const row = useRef<HTMLDivElement>(null);
  const nameBox = useRef<HTMLDivElement>(null);
  const valueField = useRef<HTMLInputElement>(null);
  const problem = !name ? undefined : taken.includes(name) ? "It's in the list already." : envProblem(provider, name, value.trim());
  const commit = async (byKey: boolean) => {
    setLeft(true);
    if (!name) return nameBox.current?.querySelector("input")?.focus();
    if (problem || saving.current) return;
    saving.current = true;
    if (await set(name, value)) onDone(byKey);
    saving.current = false;
  };
  const note = left && problem ? <span className="text-destructive-text">{problem}</span> : about(provider, name);
  return (
    <div
      ref={row}
      role="group"
      aria-label="New variable"
      className="flex min-h-12 items-start gap-x-6 gap-y-2 py-2 max-sm:flex-col max-sm:items-stretch max-sm:py-3"
      onBlur={(e) => {
        if (!row.current?.contains(e.relatedTarget) && value.trim()) void commit(false);
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div ref={nameBox}>
          <Suggest
            items={(ENV_HINTS[provider] ?? []).map((h) => h.name).filter((n) => !taken.includes(n))}
            note={(n) => about(provider, n)}
            value={name}
            unchanged=""
            anchor={nameBox}
            startOpen
            onValueChange={(text) => {
              setLeft(false);
              setName(text.trim());
            }}
            onPick={(n) => {
              setName(n);
              requestAnimationFrame(() => valueField.current?.focus());
            }}
          >
            <Input
              aria-label="Name"
              className="h-8 font-mono text-xs"
              placeholder="NAME"
              autoFocus
              spellCheck={false}
              autoCapitalize="characters"
              autoComplete="off"
              aria-invalid={(left && !!problem) || undefined}
              onBlur={() => setLeft(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && name) {
                  e.preventDefault();
                  valueField.current?.focus();
                }
              }}
            />
          </Suggest>
        </div>
        {note && (
          <p className="m-0 text-xs text-muted-foreground" role={left && problem ? "alert" : undefined}>
            {note}
          </p>
        )}
      </div>
      <div className="flex w-72 min-w-0 flex-none items-center gap-2 max-sm:w-full phone-wide:w-56">
        <Input
          ref={valueField}
          aria-label="Value"
          className="h-8 min-w-0 flex-1 font-mono text-xs"
          placeholder="Value"
          type={isSecretEnv(name) ? "password" : undefined}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit(true);
            }
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Cancel"
          title="Cancel"
          className="text-muted-foreground"
          // Leaving the field would save it first.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onDone(true)}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
