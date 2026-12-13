/**
 * The chat's inline setup: pick a provider, paste a key (or a local server's
 * URL), optionally a model. Shown instead of the composer until the chat can
 * run, and again when the server rejects the key. When Claude Code is on this
 * computer and signed in, it's one button ("Use Claude Code"); the form is
 * behind "Other providers…".
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CircleAlert, RefreshCw, Sparkles } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { NativeSelect, NativeSelectOption } from "@/ui/native-select";
import {
  claudeCodeReady,
  modelLabel,
  modelOf,
  providerInfo,
  providersFor,
  useAiSettings,
  type ClaudeCodeStatus,
  type Provider,
  type Settings,
} from "./settings";
import { Code } from "../../ui/highlight";

const INSTALL_URL = "https://code.claude.com/docs/en/setup";

const linkClass =
  "rounded-xs text-primary-text underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring";
const ExtLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
    {children}
  </a>
);

/** A label over its control, the card's one field layout. */
function Field({ id, label, extra, children }: { id: string; label: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {extra}
      </div>
      {children}
    </div>
  );
}

/** Where the person's Claude Code stands, and what to do next. */
function ClaudeCodeState({ status, id }: { status: ClaudeCodeStatus | null; id: string }) {
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    await useAiSettings.getState().checkClaudeCode(true);
    setChecking(false);
  };
  const again = (
    <Button type="button" variant="outline" size="sm" onClick={() => void check()} disabled={checking}>
      <RefreshCw className={checking ? "spin animate-spin" : ""} aria-hidden /> Check again
    </Button>
  );
  let body: ReactNode;
  if (!status) body = <p className="m-0">Looking for Claude Code on this computer…</p>;
  else if (!status.installed) {
    body = (
      <>
        <p className="m-0">
          Claude Code isn't installed on this computer. <ExtLink href={INSTALL_URL}>Install it</ExtLink>, sign in, then check again.
        </p>
        {again}
      </>
    );
  } else if (!status.loggedIn) {
    body = (
      <>
        <p className="m-0">
          Claude Code {status.version} is installed but not signed in. Run{" "}
          <Code code="claude auth login" lang="shell" className="rounded-sm bg-background px-1 py-px" /> in a terminal, then check again.
        </p>
        {again}
      </>
    );
  } else {
    body = (
      <p className="m-0 flex gap-1.5">
        <span className="mt-1.5 size-1.5 flex-none rounded-full bg-ok" aria-hidden />
        <span>
          Found Claude Code {status.version}, signed in{" "}
          {status.authMethod === "claude.ai" ? "with your Claude plan" : "with its own API key"}.
        </span>
      </p>
    );
  }
  return (
    <div
      className="chat-setup-status flex flex-col items-start gap-2 rounded-md bg-muted p-2.5 text-xs/[1.5]"
      id={`${id}-hint`}
      role="status"
    >
      {body}
    </div>
  );
}

/** Claude Code is ready: one click uses it. */
function QuickStart({ status, onOthers, onDone }: { status: ClaudeCodeStatus; onOthers: () => void; onDone?: () => void }) {
  const id = useId();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const use = async () => {
    setError("");
    setSaving(true);
    try {
      await useAiSettings.getState().save({ ai: { provider: "claude-code" } });
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="chat-setup flex flex-col gap-3 rounded-lg border p-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="m-0 text-sm font-semibold">
          Connect a model
        </h3>
        <p className="m-0 flex gap-1.5 text-xs/[1.5] text-muted-foreground" role="status">
          <span className="mt-1.5 size-1.5 flex-none rounded-full bg-ok" aria-hidden />
          <span>
            Found Claude Code {status.version}, signed in{" "}
            {status.authMethod === "claude.ai" ? "with your Claude plan" : "with its own API key"}. It runs on this computer; design never
            sees your credentials.
          </span>
        </p>
      </div>
      {error && (
        <p className="m-0 flex gap-1.5 text-xs" role="alert">
          <CircleAlert className="mt-0.5 size-3.5 flex-none text-destructive-text" aria-hidden />
          {error}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Button className="chat-setup-use w-full" data-autofocus disabled={saving} onClick={() => void use()}>
          <Sparkles aria-hidden /> {saving ? "Connecting…" : "Use Claude Code"}
        </Button>
        <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={onOthers}>
          Other providers…
        </Button>
      </div>
    </section>
  );
}

export function SetupCard({
  settings,
  hosted,
  fix,
  onDone,
}: {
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
    !hosted && fresh && claudeCodeReady(claudeCode)
      ? "claude-code"
      : offered.some((p) => p.id === settings.ai.provider)
        ? settings.ai.provider
        : "anthropic",
  );
  const [key, setKey] = useState("");
  const [model, setModel] = useState(settings.ai.models[provider] ?? "");
  const [localUrl, setLocalUrl] = useState(settings.ai.localUrl);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const providerField = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (fix) first.current?.focus();
  }, [fix]);
  // Claude Code ready and nothing else chosen: offer it as one click, the form behind "Other providers…".
  const [others, setOthers] = useState(false);
  const quick = !hosted && !fix && !others && claudeCodeReady(claudeCode) && (fresh || settings.ai.provider === "claude-code");
  useEffect(() => {
    if (others) providerField.current?.focus();
  }, [others]);

  const info = providerInfo(provider);
  const local = provider === "local";
  const cc = provider === "claude-code";
  const saved = !!settings.ai.keys[provider];
  // OpenRouter and local servers have no default model, so one must be given once.
  const fallback = modelOf(settings, provider);
  const canSave =
    !saving &&
    (cc ? claudeCodeReady(claudeCode) : (local ? !!localUrl.trim() : !!key.trim() || (saved && !fix)) && (!!model.trim() || !!fallback));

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

  if (quick) {
    return (
      <QuickStart
        status={claudeCode!}
        onDone={onDone}
        onOthers={() => {
          const p = provider === "claude-code" ? "anthropic" : provider;
          setProvider(p);
          setModel(settings.ai.models[p] ?? "");
          setOthers(true);
        }}
      />
    );
  }

  return (
    <form
      className="chat-setup flex flex-col gap-3 rounded-lg border p-3"
      aria-labelledby={`${id}-title`}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
    >
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="m-0 text-sm font-semibold">
          {fix && !cc ? "Update your API key" : "Connect a model"}
        </h3>
        <p className="m-0 text-xs/[1.5] text-muted-foreground">
          {cc
            ? info.keyHint
            : fix
              ? "The provider didn't accept the saved key. Paste a new one."
              : "Use Claude Code with your Claude plan, or your own API key. Keys stay on the server and are never saved in designs."}
        </p>
      </div>
      <Field id={`${id}-provider`} label="Provider">
        <NativeSelect
          ref={providerField}
          data-autofocus
          id={`${id}-provider`}
          className="w-full"
          value={provider}
          onChange={(e) => {
            const p = e.target.value as Provider;
            setProvider(p);
            setKey("");
            setModel(settings.ai.models[p] ?? "");
          }}
        >
          {/* A hosted server can't run things on your machine. */}
          {offered.map((x) => (
            <NativeSelectOption key={x.id} value={x.id}>
              {x.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {local && (
        <Field id={`${id}-url`} label="Server URL">
          <Input
            id={`${id}-url`}
            ref={first}
            value={localUrl}
            onChange={(e) => setLocalUrl(e.target.value)}
            placeholder="http://localhost:11434/v1"
            spellCheck={false}
          />
        </Field>
      )}
      {cc && <ClaudeCodeState status={claudeCode} id={id} />}
      {!cc && (!local || fix) && (
        <Field id={`${id}-key`} label="API key" extra={saved && !fix && <Badge variant="secondary">saved</Badge>}>
          <Input
            id={`${id}-key`}
            ref={local ? undefined : first}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={saved && !fix ? "Leave empty to keep the saved key" : "Paste your key"}
            aria-describedby={`${id}-hint`}
            onChange={(e) => setKey(e.target.value)}
          />
          <p className="chat-setup-hint m-0 text-2xs text-muted-foreground" id={`${id}-hint`}>
            {info.keyUrl ? (
              <>
                Get one at <ExtLink href={info.keyUrl}>{new URL(info.keyUrl).host}</ExtLink>
              </>
            ) : (
              "An OpenAI-compatible server such as Ollama or LM Studio."
            )}
          </p>
        </Field>
      )}
      {!cc && local && !fix && (
        <p className="chat-setup-hint -mt-1.5 text-2xs text-muted-foreground" id={`${id}-hint`}>
          An OpenAI-compatible server such as Ollama or LM Studio.
        </p>
      )}
      <Field
        id={`${id}-model`}
        label={<>Model {(!!fallback || cc) && <span className="font-normal text-muted-foreground">(optional)</span>}</>}
      >
        <Input
          id={`${id}-model`}
          list={`${id}-models`}
          value={model}
          spellCheck={false}
          placeholder={cc ? "Claude Code's default" : fallback || (local ? "e.g. qwen3:32b" : "vendor/model")}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id={`${id}-models`}>
          {info.models.map((m) => (
            <option key={m} value={m}>
              {modelLabel(m)}
            </option>
          ))}
        </datalist>
      </Field>
      {error && (
        <p className="m-0 flex gap-1.5 text-xs" role="alert">
          <CircleAlert className="mt-0.5 size-3.5 flex-none text-destructive-text" aria-hidden />
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        {fix && (
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={!canSave}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
