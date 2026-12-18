/**
 * Settings: a window with a sidebar of pages (general, appearance, the AI chat, your own agents over MCP, Figma
 * import) and a search over them, each page a list of rows: the setting on the left, its control on the right. Changes
 * save as you make them (a choice at once, a typed value when you leave the field or press Enter).
 * The AI chat page says whether the chat can run, and the Agents page which agents have connected.
 */
import { useEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { useEditor, type SettingsSection } from "../state/store";
import {
  claudeCodeReady,
  providerInfo,
  providersFor,
  useAiSettings,
  type Access,
  type Settings,
  type SettingsPatch,
} from "../panels/chat/settings";
import { relativeDate } from "../panels/chat/elements/history";
import { ModelPicker } from "../panels/chat/ModelPicker";
import { SCALES, setScale, setTheme, type Theme, useAppearance } from "../lib/appearance";
import { CODE_SIZES, DEFAULT_FONTS, setFonts, UI_SIZES, useFonts } from "../lib/fonts";
import { NumberField } from "@base-ui/react/number-field";
import { FontPicker } from "@/ui/fontPicker";
import {
  Bot,
  Check,
  ChevronDown,
  Contrast,
  Copy,
  ExternalLink,
  Import,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkle,
  Trash2,
  X,
} from "@/ui/icons";
import { Button } from "@/ui/button";
import { Code, type Lang } from "@/ui/highlight";
import { Input } from "@/ui/input";
import { Picker } from "@/ui/picker";
import { Segmented } from "@/ui/segmented";
import { Dialog, FormError } from "./Dialog";

type Page = {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
  keywords: string;
};

/** Does a page match the search (every word, in its name or what it holds)? */
const matches = (p: Page, q: string) => {
  const text = `${p.label} ${p.keywords}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
};

export function SettingsDialog() {
  const st = useEditor.getState();
  const hosted = !!useEditor((s) => s.hosted);
  // Agents connect to a design: the dashboard (no design open) has no Agents page.
  const design = !!useEditor((s) => s.server);
  const pages: Page[] = [
    ...(!hosted
      ? [
          {
            id: "general" as const,
            label: "General",
            icon: SlidersHorizontal,
            keywords: "name you profile comments",
          },
        ]
      : []),
    {
      id: "appearance",
      label: "Appearance",
      icon: Contrast,
      keywords: "theme dark light mode system interface scale zoom size bigger smaller text font family typeface monospace code",
    },
    {
      id: "ai",
      label: "AI chat",
      icon: Sparkle,
      keywords: "model provider claude code api key anthropic openai gpt openrouter local ollama lm studio",
    },
    ...(design
      ? [
          {
            id: "agents" as const,
            label: "Agents",
            icon: Bot,
            keywords: "mcp connect claude code codex cursor desktop connector",
          },
        ]
      : []),
    { id: "figma", label: "Figma import", icon: Import, keywords: "token" },
  ];
  const asked = useEditor((s) => s.settingsSection);
  const [page, setPage] = useState<SettingsSection>(pages.find((p) => p.id === asked)?.id ?? pages[0].id);
  const [query, setQuery] = useState("");
  const shown = pages.filter((p) => matches(p, query));
  // Searching moves to the first page that matches, unless the open one does.
  const current = shown.find((p) => p.id === page) ?? shown[0] ?? pages.find((p) => p.id === page) ?? pages[0];
  const search = useRef<HTMLInputElement>(null);
  // "/" goes to the search, unless you're typing somewhere. (Capture: the dialog keeps its keys from the page.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]");
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const close = () => st.set({ dialog: null, settingsSection: null });

  useEffect(() => {
    api<Settings>("/api/settings", { global: true })
      .then((r) => {
        useAiSettings.getState().set(r);
        setS(r);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  // "Saved" shows for a moment after each change.
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(0), 1600);
    return () => clearTimeout(t);
  }, [saved]);

  /** Save one change (through the shared store, so the chat panel follows). */
  const save = async (patch: SettingsPatch) => {
    setError("");
    try {
      setS(await useAiSettings.getState().save(patch));
      setSaved(Date.now());
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return (
    <Dialog title="Settings" variant="pages" onClose={close}>
      <div className="settings flex min-h-0 flex-1">
        <div className="flex w-52 flex-none flex-col gap-1 border-r bg-muted/40 p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={search}
              type="search"
              aria-label="Search settings"
              placeholder="Search"
              className="h-8 bg-transparent pl-8 text-sm hover:border-transparent focus-visible:bg-background [&::-webkit-search-cancel-button]:hidden"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <nav aria-label="Settings pages" className="flex flex-col gap-px">
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-current={p.id === current.id ? "page" : undefined}
                onClick={() => setPage(p.id)}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-muted-foreground transition-colors",
                  "hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-foreground",
                  "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
                )}
              >
                <p.icon className="size-4 flex-none" />
                <span className="truncate">{p.label}</span>
              </button>
            ))}
            {shown.length === 0 && <p className="m-0 px-2.5 py-1.5 text-sm text-muted-foreground">No matches</p>}
          </nav>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 flex-none items-center gap-3 pr-2.5 pl-8">
            <h2 className="m-0 min-w-0 flex-1 truncate text-base font-semibold">{current.label}</h2>
            <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
              {saved > 0 && (
                <>
                  <Check className="size-3.5" aria-hidden /> Saved
                </>
              )}
            </span>
            <Button variant="ghost" size="icon-sm" className="dialog-close" aria-label="Close" title="Close" onClick={close}>
              <X className="size-4" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex flex-col gap-6 px-8 pt-1 pb-8">
              {error && <FormError>{error}</FormError>}
              {current.id === "appearance" ? (
                <AppearancePage />
              ) : !s ? (
                !error && <p className="m-0 text-sm text-muted-foreground">Loading…</p>
              ) : current.id === "general" ? (
                <GeneralPage s={s} save={save} />
              ) : current.id === "ai" ? (
                <AiPage s={s} save={save} hosted={hosted} />
              ) : current.id === "agents" ? (
                <AgentsPage hosted={hosted} />
              ) : (
                <FigmaPage s={s} save={save} />
              )}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

type Save = (patch: SettingsPatch) => Promise<boolean>;

// ---------- appearance ----------

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** A font size in px: type it, step it with the buttons or the arrow keys. */
function SizeField({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: number;
  onChange: (px: number) => void;
  min: number;
  max: number;
  label: string;
}) {
  const step =
    "grid h-full w-6 flex-none cursor-pointer place-items-center text-muted-foreground hover:text-foreground data-disabled:cursor-default data-disabled:opacity-40";
  return (
    <NumberField.Root value={value} min={min} max={max} step={1} onValueChange={(v) => v !== null && onChange(v)} className="flex-none">
      <NumberField.Group className="flex h-8 w-22 items-center rounded-md border border-transparent bg-muted transition-colors focus-within:border-ring focus-within:bg-background hover:border-border">
        <NumberField.Decrement aria-label={`Smaller ${label}`} className={step}>
          <Minus className="size-3" aria-hidden />
        </NumberField.Decrement>
        <NumberField.Input
          aria-label={label}
          className="h-full w-0 min-w-0 flex-1 bg-transparent text-center text-sm tabular-nums outline-none"
        />
        <NumberField.Increment aria-label={`Larger ${label}`} className={step}>
          <Plus className="size-3" aria-hidden />
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}

function AppearancePage() {
  const theme = useAppearance((a) => a.theme);
  const scale = useAppearance((a) => a.scale);
  const f = useFonts();
  const changed = (Object.keys(DEFAULT_FONTS) as (keyof typeof DEFAULT_FONTS)[]).some((k) => f[k] !== DEFAULT_FONTS[k]);
  return (
    <>
      <Section>
        <Row title="Theme">
          <Segmented label="Theme" value={theme} options={THEMES} onChange={setTheme} className="h-8 w-full text-sm" />
        </Row>
        {scale !== null && (
          <Row title="Interface scale" htmlFor="settings-scale">
            <Picker
              id="settings-scale"
              label="Interface scale"
              value={`${scale}%`}
              items={() =>
                SCALES.map((v) => ({
                  label: `${v}%`,
                  checked: v === scale,
                  run: () => setScale(v),
                }))
              }
            />
          </Row>
        )}
      </Section>
      <Section
        title="Fonts"
        action={
          changed && (
            <Button
              variant="ghost"
              size="sm"
              className="-mr-2 text-muted-foreground"
              aria-label="Reset fonts"
              onClick={() => setFonts(DEFAULT_FONTS)}
            >
              Reset
            </Button>
          )
        }
      >
        <Row title="Interface" htmlFor="settings-font-ui">
          <FontPicker id="settings-font-ui" kind="ui" label="Interface font" value={f.ui} onChange={(ui) => setFonts({ ui })} />
          <SizeField
            label="interface font size"
            value={f.uiSize}
            min={UI_SIZES.min}
            max={UI_SIZES.max}
            onChange={(uiSize) => setFonts({ uiSize })}
          />
        </Row>
        <Row title="Code" htmlFor="settings-font-code">
          <FontPicker id="settings-font-code" kind="code" label="Code font" value={f.code} onChange={(code) => setFonts({ code })} />
          <SizeField
            label="code font size"
            value={f.codeSize}
            min={CODE_SIZES.min}
            max={CODE_SIZES.max}
            onChange={(codeSize) => setFonts({ codeSize })}
          />
        </Row>
      </Section>
    </>
  );
}

// ---------- layout ----------

/** A run of rows under an optional small heading. */
function Section({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      {(title || action) && (
        <div className="flex h-8 items-center justify-between gap-2 border-b">
          {title && <h3 className="m-0 text-xs font-medium text-muted-foreground">{title}</h3>}
          {action}
        </div>
      )}
      <div className="flex flex-col divide-y">{children}</div>
    </section>
  );
}

/**
 * One setting: its name (and, rarely, a short note) on the left, the control in a fixed column on
 * the right (`below`: under it, for things as wide as a command). `htmlFor` makes the name the
 * control's label.
 */
function Row({
  title,
  description,
  htmlFor,
  below,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  below?: boolean;
  children?: ReactNode;
}) {
  const Title = htmlFor ? "label" : "p";
  return (
    <div className={cn("flex min-h-12 gap-x-6 gap-y-2 py-2", below ? "flex-col py-3" : "items-center")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Title htmlFor={htmlFor} className="m-0 flex min-w-0 items-center gap-2 text-sm">
          {title}
        </Title>
        {description && <div className="m-0 text-xs text-muted-foreground">{description}</div>}
      </div>
      {children && <div className={cn("flex min-w-0 items-center gap-2", below ? "w-full" : "w-72 flex-none")}>{children}</div>}
    </div>
  );
}

/**
 * A text field that saves when you leave it or press Enter, if it changed. `clearOnSave`: for
 * secrets, which the server never sends back (the field empties, and shows dots while one is kept).
 */
function SaveField({
  id,
  value,
  onSave,
  clearOnSave,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "onBlur"> & {
  id: string;
  value: string;
  onSave: (v: string) => Promise<boolean>;
  clearOnSave?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = async () => {
    if (draft === value || (clearOnSave && !draft.trim())) return;
    if ((await onSave(draft)) && clearOnSave) setDraft("");
  };
  return (
    <Input
      id={id}
      className="h-8 min-w-0 flex-1 text-sm"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void commit();
        }
      }}
      {...props}
    />
  );
}

/** A secret (API key, token): a password field, dots while one is kept, and a way to remove it. */
function SecretField({
  id,
  kept,
  placeholder,
  onSave,
}: {
  id: string;
  kept: boolean;
  placeholder: string;
  onSave: (v: string) => Promise<boolean>;
}) {
  return (
    <>
      <SaveField
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        clearOnSave
        value=""
        placeholder={kept ? "••••••••••••••••" : placeholder}
        onSave={onSave}
      />
      {kept && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Remove"
          title="Remove"
          className="text-muted-foreground"
          onClick={() => void onSave("")}
        >
          <Trash2 />
        </Button>
      )}
    </>
  );
}

/** Code to paste somewhere, with a copy button. */
function CopyField({ code, lang, label }: { code: string; lang: Lang; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex min-h-8 w-full min-w-0 items-start rounded-md bg-muted pl-2.5">
      <Code code={code} lang={lang} className="min-w-0 flex-1 py-1.5 text-code/5 wrap-anywhere whitespace-pre-wrap select-all" />
      <Button
        variant="ghost"
        size="icon"
        className="flex-none text-muted-foreground"
        aria-label={`Copy ${label}`}
        title={copied ? "Copied" : "Copy"}
        onClick={() => void copy()}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

/** A small round dot for a state: ready (green), not yet, or checking. */
const Dot = ({ tone }: { tone: "ok" | "off" | "busy" }) => (
  <span
    aria-hidden
    className={cn(
      "size-2 flex-none rounded-full",
      tone === "ok" ? "bg-ok" : tone === "off" ? "bg-destructive" : "animate-pulse bg-muted-foreground motion-reduce:animate-none",
    )}
  />
);

// ---------- pages ----------

const linkClass = "text-primary-text underline-offset-2 hover:underline";

function GeneralPage({ s, save }: { s: Settings; save: Save }) {
  return (
    <Section>
      <Row title="Your name" description="Shown on your comments." htmlFor="settings-name">
        <SaveField id="settings-name" value={s.name ?? ""} placeholder="You" onSave={(name) => save({ name })} />
      </Row>
    </Section>
  );
}

/** Claude Code's access in the chat, in Claude Code's own terms (its permission modes). */
const ACCESS: Record<Access, string> = {
  design: "This design only",
  ask: "Full, ask first",
  edits: "Full, allow edits",
  all: "Full, never ask",
};

function AiPage({ s, save, hosted }: { s: Settings; save: Save; hosted: boolean }) {
  const provider = s.ai.provider;
  const p = providerInfo(provider);
  return (
    <Section>
      <Row title="Provider" htmlFor="settings-provider">
        <Picker
          id="settings-provider"
          label="Provider"
          value={p.label}
          // A hosted server can't run things on your machine.
          items={() =>
            providersFor(hosted).map((x) => ({
              label: x.label,
              checked: x.id === provider,
              run: () => void save({ ai: { provider: x.id } }),
            }))
          }
        />
      </Row>
      {provider === "claude-code" && !hosted && <ClaudeCodeStatus />}
      <Row title="Model" htmlFor="settings-model">
        <ModelPicker
          key={provider}
          id="settings-model"
          provider={provider}
          value={s.ai.models[provider] ?? ""}
          onChange={(m) => void save({ ai: { models: { [provider]: m } } })}
        />
      </Row>
      {provider === "local" && (
        <Row title="Server URL" htmlFor="settings-local-url">
          <SaveField
            id="settings-local-url"
            value={s.ai.localUrl}
            placeholder="http://localhost:11434/v1"
            onSave={(localUrl) => save({ ai: { localUrl } })}
          />
        </Row>
      )}
      {provider === "claude-code" && !hosted && (
        <Row
          title="Access"
          htmlFor="settings-access"
          description={s.ai.access !== "design" && "Uses the design's folder, your CLAUDE.md, skills and MCP servers."}
        >
          <Picker
            id="settings-access"
            label="Access"
            value={ACCESS[s.ai.access]}
            items={() =>
              (Object.keys(ACCESS) as Access[]).map((a) => ({
                label: ACCESS[a],
                checked: a === s.ai.access,
                run: () => void save({ ai: { access: a } }),
              }))
            }
          />
        </Row>
      )}
      {provider !== "claude-code" && (
        <Row
          title="API key"
          htmlFor="settings-key"
          description={
            p.keyUrl && (
              <a className={linkClass} href={p.keyUrl} target="_blank" rel="noreferrer">
                Get a key
              </a>
            )
          }
        >
          <SecretField
            key={provider}
            id="settings-key"
            kept={!!s.ai.keys[provider]}
            placeholder={provider === "local" ? "Optional" : "Paste your key"}
            onSave={(key) => save({ ai: { keys: { [provider]: key } } })}
          />
        </Row>
      )}
    </Section>
  );
}

/** Whether Claude Code can run here, and what to do if not. */
function ClaudeCodeStatus() {
  const claudeCode = useAiSettings((a) => a.claudeCode);
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    await useAiSettings.getState().checkClaudeCode(true);
    setChecking(false);
  };
  // The chat panel checks when it opens; Settings may open first.
  useEffect(() => {
    if (!useAiSettings.getState().claudeCode) void useAiSettings.getState().checkClaudeCode();
  }, []);
  const busy = !claudeCode || checking;
  const ready = !busy && claudeCodeReady(claudeCode);
  const state = busy
    ? "Checking…"
    : !claudeCode.installed
      ? "Not installed"
      : !ready
        ? "Not signed in"
        : [claudeCode.authMethod === "claude.ai" ? "Claude plan" : "Signed in", claudeCode.version && `v${claudeCode.version}`]
            .filter(Boolean)
            .join(" · ");
  return (
    <Row
      title="Status"
      description={
        !busy &&
        !ready && (
          <>
            {claudeCode.installed ? "Run" : "Install Claude Code, then run"} <code>claude</code> in a terminal to sign in.
          </>
        )
      }
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 px-0.5 text-sm">
        <Dot tone={busy ? "busy" : ready ? "ok" : "off"} />
        <span className="truncate">{state}</span>
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground"
        aria-label="Check again"
        title="Check again"
        disabled={checking}
        onClick={() => void recheck()}
      >
        <RefreshCw className={cn(checking && "animate-spin motion-reduce:animate-none")} />
      </Button>
    </Row>
  );
}

type Agent = { name: string; lastSeen: number };

function AgentsPage({ hosted }: { hosted: boolean }) {
  const mcpUrl = useEditor((s) => s.server?.mcpUrl) || `${location.origin}/mcp`;
  // Who has used this design's MCP endpoint (local designs keep track; checked every few seconds).
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (hosted) return;
    let alive = true;
    const load = () =>
      api<{ agents: Agent[] }>("/api/agents")
        .then((r) => alive && setAgents(r.agents))
        .catch(() => alive && setAgents([]));
    void load();
    const t = setInterval(() => {
      void load();
      tick((n) => n + 1);
    }, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [hosted]);

  const desktopConfig = JSON.stringify({ mcpServers: { forma: { command: "npx", args: ["@freeeranger/forma", "mcp-stdio", mcpUrl] } } });
  return (
    <>
      {!hosted && (
        <Section title="Connected">
          {agents === null ? (
            <Row title={<span className="text-muted-foreground">Looking…</span>} />
          ) : agents.length === 0 ? (
            <Row title={<span className="text-muted-foreground">None yet. Connect one below.</span>} />
          ) : (
            agents.map((a) => (
              <Row
                key={a.name}
                title={
                  <>
                    <Dot tone="ok" /> {a.name}
                  </>
                }
              >
                <span className="ml-auto text-xs text-muted-foreground">{relativeDate(a.lastSeen)}</span>
              </Row>
            ))
          )}
        </Section>
      )}
      <Section title="Connect">
        {hosted ? (
          <Row title="Connector URL" below>
            <CopyField code={mcpUrl} lang="text" label="the address" />
          </Row>
        ) : (
          <>
            <Row title="Claude Code" below>
              <CopyField code={`claude mcp add --transport http forma ${mcpUrl}`} lang="shell" label="the command" />
            </Row>
            <Row title="Other MCP clients" below>
              <CopyField code={mcpUrl} lang="text" label="the address" />
            </Row>
            <Row title="Claude Desktop" below>
              <CopyField code={desktopConfig} lang="json" label="the configuration" />
            </Row>
          </>
        )}
      </Section>
    </>
  );
}

function FigmaPage({ s, save }: { s: Settings; save: Save }) {
  return (
    <Section>
      <Row
        title="Access token"
        htmlFor="settings-figma"
        description={
          <a
            className={linkClass}
            href="https://help.figma.com/hc/en-us/articles/8085703771159-Manage-personal-access-tokens"
            target="_blank"
            rel="noreferrer"
          >
            Get a token
          </a>
        }
      >
        <SecretField id="settings-figma" kept={!!s.figmaToken} placeholder="figd_…" onSave={(figmaToken) => save({ figmaToken })} />
      </Row>
    </Section>
  );
}
