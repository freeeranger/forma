/**
 * Settings: a window with a sidebar of pages (general, appearance, the AI chat, your own agents over MCP, Figma
 * import) and a search over them, each page a list of rows: the setting on the left, its control on the right. Changes
 * save as you make them (a choice at once, a typed value when you leave the field or press Enter).
 * The AI chat page says whether the chat can run, the Agents page which agents have connected, and an app's
 * Updates page what it's getting and how.
 */
import { useEffect, useRef, useState, type ComponentProps, type ComponentType } from "react";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { useEditor, type SettingsSection } from "../state/store";
import { app } from "../lib/app";
import type { UpdateChannel, UpdateMode, UpdateStatus } from "../lib/desktop";
import { updater, useUpdates } from "../lib/updates";
import {
  claudeCodeReady,
  providerInfo,
  onTeamServer,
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
  CircleArrowUp,
  ChevronDown,
  Contrast,
  ExternalLink,
  Import,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Smartphone,
  Sparkle,
  Trash2,
  X,
} from "@/ui/icons";
import { Button, buttonVariants } from "@/ui/button";
import type { Lang } from "@/ui/highlight";
import { Input } from "@/ui/input";
import { Picker } from "@/ui/picker";
import { Segmented } from "@/ui/segmented";
import { MenuButton } from "../ui/Menu";
import { DevicesPage } from "./DevicesPage";
import { Dialog, FormError } from "./Dialog";
import { CopyField, Dot, Row, Section } from "./settingsLayout";

type Page = {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string; size?: number }>;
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
  const server = useEditor((s) => s.hosted);
  const hosted = !!server;
  const personal = !!server?.personal && !!server.user;
  // Agents connect to a design (a team's dashboard shows how itself), or to everything on a personal server.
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
    ...(personal
      ? [
          {
            id: "devices" as const,
            label: "Devices",
            icon: Smartphone,
            keywords: "phone tablet connect pair qr code add remove sign out",
          },
        ]
      : []),
    ...(design || personal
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
    ...(updater
      ? [
          {
            id: "updates" as const,
            label: "Updates",
            icon: CircleArrowUp,
            keywords: "version upgrade nightly stable channel automatic install release",
          },
        ]
      : []),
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
        <div className="flex w-52 flex-none flex-col gap-1 border-r bg-muted/40 p-2 max-sm:hidden phone:w-[calc(var(--safe-left)+(--spacing(48)))] phone:overflow-y-auto phone:pt-[calc(var(--safe-top)+(--spacing(2)))] phone:pl-[calc(var(--safe-left)+(--spacing(2)))]">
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
        <div className="flex min-w-0 flex-1 flex-col phone:pt-(--safe-top) phone:pr-(--safe-right) phone-tall:pl-(--safe-left)">
          <header className="flex h-12 flex-none items-center gap-3 pr-2.5 pl-8 max-sm:pl-2.5 pointer-coarse:h-14">
            <h2 className="m-0 min-w-0 flex-1 truncate text-base font-semibold max-sm:hidden">{current.label}</h2>
            {/* A phone has no room for the sidebar: the title is the list of pages. */}
            <MenuButton
              label={`${current.label}, choose a page`}
              className={cn(
                buttonVariants({ variant: "ghost", size: "lg" }),
                "settings-page-menu mr-auto text-base font-semibold sm:hidden pointer-coarse:h-10",
              )}
              items={() => pages.map((p) => ({ label: p.label, icon: p.icon, checked: p.id === current.id, run: () => setPage(p.id) }))}
            >
              {current.label}
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
            </MenuButton>
            <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
              {saved > 0 && (
                <>
                  <Check className="size-3.5" aria-hidden /> Saved
                </>
              )}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="dialog-close pointer-coarse:size-10"
              aria-label="Close"
              title="Close"
              onClick={close}
            >
              <X className="size-4" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="flex flex-col gap-6 px-8 pt-1 pb-8 max-sm:px-5 phone:**:data-[slot=button]:min-h-8 phone:pb-[calc(var(--safe-bottom)+(--spacing(8)))]">
              {error && <FormError>{error}</FormError>}
              {current.id === "appearance" ? (
                <AppearancePage />
              ) : current.id === "updates" ? (
                <UpdatesPage />
              ) : !s ? (
                !error && <p className="m-0 text-sm text-muted-foreground">Loading…</p>
              ) : current.id === "general" ? (
                <GeneralPage s={s} save={save} />
              ) : current.id === "ai" ? (
                <AiPage s={s} save={save} />
              ) : current.id === "devices" ? (
                <DevicesPage />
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

// ---------- fields ----------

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

function AiPage({ s, save }: { s: Settings; save: Save }) {
  const hosted = useEditor((x) => x.hosted);
  const team = onTeamServer({ hosted });
  // A personal server decides at start whether the chat may use its files and commands (--full-access).
  const fullAccess = !hosted || !!hosted.personal?.fullAccess;
  const provider = s.ai.provider;
  const p = providerInfo(provider);
  return (
    <Section>
      <Row title="Provider" htmlFor="settings-provider">
        <Picker
          id="settings-provider"
          label="Provider"
          value={p.label}
          // A team's server can't run things on your machine.
          items={() =>
            providersFor(team).map((x) => ({
              label: x.label,
              checked: x.id === provider,
              run: () => void save({ ai: { provider: x.id } }),
            }))
          }
        />
      </Row>
      {provider === "claude-code" && !team && <ClaudeCodeStatus />}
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
      {provider === "claude-code" && fullAccess && (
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

/** Agents that used this design's MCP endpoint since it opened, checked every couple of seconds. */
function useAgents(hosted: boolean) {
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
    }, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [hosted]);
  return agents;
}

/** How each client connects: a command to run, a link that opens it, or a config to paste. */
type Client = {
  id: string;
  label: string;
  /** The name the server gives its requests (mcp.ts agentName), when it can tell. */
  agent?: string;
  how: "command" | "link" | "config";
  code: string;
  lang: Lang;
  link?: string;
  /** What to do with it, in a few words. */
  hint: string;
};

/** A server name per design ("forma-pricing"), so two designs don't replace each other in a client. */
const serverName = (design: string) => {
  const slug = design
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return slug ? `forma-${slug}` : "forma";
};

function clientsFor(url: string, name: string): Client[] {
  const b64 = btoa(JSON.stringify({ url }));
  return [
    {
      id: "claude-code",
      label: "Claude Code",
      agent: "Claude Code",
      how: "command",
      code: `claude mcp add --transport http ${name} ${url}`,
      lang: "shell",
      hint: "Run it in a terminal.",
    },
    {
      id: "codex",
      label: "Codex",
      agent: "Codex",
      how: "command",
      code: `codex mcp add ${name} --url ${url}`,
      lang: "shell",
      hint: "Run it in a terminal.",
    },
    {
      id: "cursor",
      label: "Cursor",
      agent: "Cursor",
      how: "link",
      link: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${b64}`,
      code: url,
      lang: "text",
      hint: "Opens Cursor, which asks before adding it.",
    },
    {
      id: "vscode",
      label: "VS Code",
      how: "link",
      link: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type: "http", url }))}`,
      code: url,
      lang: "text",
      hint: "Opens VS Code, which asks before adding it.",
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      agent: "Claude",
      how: "config",
      code: JSON.stringify({ mcpServers: { [name]: { command: "npx", args: ["@freeeranger/forma", "mcp-stdio", url] } } }),
      lang: "json",
      hint: "Add it to claude_desktop_config.json, then restart Claude.",
    },
  ];
}

const ACTION = { command: "Copy command", config: "Copy config" } as const;

/** Copy a client's setup or open its link; true when something was copied. */
async function connect(c: Client) {
  if (c.link) {
    window.open(c.link, "_self");
    return false;
  }
  await navigator.clipboard.writeText(c.code);
  return true;
}

function AgentsPage({ hosted }: { hosted: boolean }) {
  const server = useEditor((s) => s.hosted);
  const mcpUrl = useEditor((s) => s.server?.mcpUrl) || `${server?.publicUrl ?? location.origin}/mcp`;
  const design = useEditor((s) => s.server?.name) ?? "";
  const agents = useAgents(hosted);
  if (server?.personal)
    return (
      <>
        <AgentsList clients={signedIn(clientsFor(mcpUrl, serverName(design)))} mcpUrl={mcpUrl} everything={!design} />
        <ConnectedApps />
      </>
    );
  if (hosted)
    return (
      <Section>
        <Row title="Connector URL" below>
          <CopyField code={mcpUrl} lang="text" label="the address" />
        </Row>
      </Section>
    );
  return <AgentsList clients={clientsFor(mcpUrl, serverName(design))} agents={agents} mcpUrl={mcpUrl} />;
}

/**
 * The clients that work with a personal server, which asks each to sign in: all but Claude Desktop, whose
 * bridge can't. Agents sign in from the browser, and say how.
 */
const signedIn = (clients: Client[]) =>
  clients
    .filter((c) => c.id !== "claude-desktop")
    .map((c) => ({
      ...c,
      hint: c.id === "claude-code" ? "Run it in a terminal, then use /mcp in Claude Code to sign in." : `${c.hint} Sign in when it asks.`,
    }));

type App = { clientId: string; name: string };

/** Agents that signed in to a personal server, and taking that back. */
function ConnectedApps() {
  const [apps, setApps] = useState<App[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ connections: App[] }>("/api/connections", { global: true }).then(
      (r) => setApps(r.connections),
      () => {},
    );
  }, []);
  const disconnect = (a: App) =>
    api(`/api/connections/${a.clientId}`, { method: "DELETE", global: true }).then(
      () => setApps((all) => all.filter((x) => x.clientId !== a.clientId)),
      (e: Error) => setError(`Couldn't disconnect ${a.name}: ${e.message}`),
    );
  if (!apps.length) return null;
  return (
    <Section title="Signed in">
      {apps.map((a) => (
        <Row key={a.clientId} title={<span className="truncate">{a.name}</span>} action>
          <Button
            variant="secondary"
            size="sm"
            className="pointer-coarse:h-9"
            aria-label={`Disconnect ${a.name}`}
            onClick={() => void disconnect(a)}
          >
            Disconnect
          </Button>
        </Row>
      ))}
      {error && <FormError>{error}</FormError>}
    </Section>
  );
}

type AgentsProps = {
  clients: Client[];
  /** null: not known yet. Left out where the server can't tell. */
  agents?: Agent[] | null;
  mcpUrl: string;
  /** The address reaches every design, not the open one. */
  everything?: boolean;
};

const seen = (agents: Agent[] | null | undefined, c: Client) => (c.agent ? agents?.find((a) => a.name === c.agent) : undefined);

/** "● Connected · 2 min ago" */
const Connected = ({ at }: { at: number }) => (
  <span className="flex items-center gap-1.5 text-foreground/80">
    <Dot tone="ok" /> Connected · {relativeDate(at)}
  </span>
);

/** Every client a row: whether it has connected, its one action, and what that copies (the chevron). */
function AgentsList({ clients, agents, mcpUrl, everything }: AgentsProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const run = async (c: Client) => {
    if (await connect(c)) {
      setCopied(c.id);
      setOpen(c.id);
      setTimeout(() => setCopied((x) => (x === c.id ? null : x)), 1500);
    }
  };
  // Agents the server can't tie to one of these (VS Code, anything else on the address).
  const others = agents?.filter((a) => !clients.some((c) => c.agent === a.name)) ?? [];
  return (
    <>
      <Section>
        <Row title="Address" description={everything ? "All your designs, for any MCP client." : "This design, for any MCP client."} below>
          <CopyField code={mcpUrl} lang="text" label="the address" />
        </Row>
      </Section>
      <Section title="Agents">
        {clients.map((c) => {
          const a = seen(agents, c);
          const expanded = open === c.id;
          return (
            <div key={c.id} className="flex flex-col">
              <Row
                title={c.label}
                description={a ? <Connected at={a.lastSeen} /> : agents !== undefined && c.agent && "Not connected"}
                action
              >
                <div className="flex items-center gap-1">
                  <Button variant="secondary" size="sm" onClick={() => void run(c)}>
                    {copied === c.id ? (
                      <>
                        <Check /> Copied
                      </>
                    ) : c.link ? (
                      <>
                        Open {c.label} <ExternalLink data-icon="inline-end" />
                      </>
                    ) : (
                      ACTION[c.how as keyof typeof ACTION]
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={expanded ? `Hide ${c.label} setup` : `Show ${c.label} setup`}
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : c.id)}
                  >
                    <ChevronDown className={cn("transition-transform duration-100", expanded && "rotate-180")} />
                  </Button>
                </div>
              </Row>
              {expanded && (
                <div className="flex flex-col gap-2 pb-4">
                  <p className="m-0 text-xs text-muted-foreground">{c.hint}</p>
                  <CopyField code={c.code} lang={c.lang} label={`the ${c.label} setup`} />
                </div>
              )}
            </div>
          );
        })}
        {others.map((a) => (
          <Row key={a.name} title={a.name} description={<Connected at={a.lastSeen} />} />
        ))}
      </Section>
    </>
  );
}

const CHANNELS: { value: UpdateChannel; label: string }[] = [
  { value: "stable", label: "Stable" },
  { value: "nightly", label: "Nightly" },
];

const MODES: { value: UpdateMode; label: string; note: string }[] = [
  {
    value: "auto",
    label: "Automatically",
    note: app
      ? "Downloads in the background and installs when you leave the app."
      : "Downloads in the background and installs when you quit.",
  },
  { value: "ask", label: "Ask first", note: "Lets you know when there's a new version." },
  { value: "off", label: "Never", note: "Only when you check." },
];

/** What's going on with updates, in a few words. */
function updateState(s: UpdateStatus): string {
  const u = s.update;
  if (s.phase === "checking") return "Checking…";
  if (s.phase === "downloading") return `Downloading ${u?.version ?? ""}… ${Math.round((s.progress ?? 0) * 100)}%`;
  if (s.phase === "installing") return `Installing ${u?.version ?? ""}…`;
  if (s.phase === "ready" && u) return app ? `${u.version} installs when you leave the app` : `${u.version} is ready to install`;
  if (s.phase === "available" && u) return `${u.version} is available`;
  return s.checkedAt ? `Up to date · Checked ${relativeDate(s.checkedAt)}` : "Not checked yet";
}

function UpdatesPage() {
  const s = useUpdates();
  if (!s) return <p className="m-0 text-sm text-muted-foreground">Loading…</p>;
  const u = s.update;
  const busy = s.phase === "checking" || s.phase === "downloading" || s.phase === "installing";
  const mode = MODES.find((m) => m.value === s.prefs.mode) ?? MODES[0];
  const action =
    u && (s.phase === "available" || s.phase === "ready") ? (
      <Button size="sm" onClick={() => updater?.installUpdate()}>
        {s.manual ? (
          <>
            Download <ExternalLink aria-hidden />
          </>
        ) : s.phase === "ready" && !app ? (
          "Restart to install"
        ) : (
          "Update"
        )}
      </Button>
    ) : (
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => updater?.checkForUpdates(true)}>
        Check now
      </Button>
    );
  return (
    <Section>
      <Row
        title={`Version ${s.current}`}
        description={
          <>
            <span role="status">{updateState(s)}</span>
            {u?.page && (
              <>
                {" · "}
                <a className="underline-offset-2 hover:text-foreground hover:underline" href={u.page} target="_blank" rel="noreferrer">
                  What's new
                </a>
              </>
            )}
            {s.error && <span className="block text-destructive">{s.error}</span>}
            {s.manual && <span className="block">{s.manual}</span>}
          </>
        }
        action
      >
        {action}
      </Row>
      <Row
        title="Channel"
        description={`${app ? "Nightly gets the latest changes early." : "Nightly is built every night from the latest changes."} Expect rough edges.`}
      >
        <Segmented
          label="Channel"
          value={s.prefs.channel}
          options={CHANNELS}
          onChange={(channel) => updater?.setUpdatePrefs({ channel })}
          className="h-8 w-full text-sm"
        />
      </Row>
      <Row title="Install updates" htmlFor="settings-update-mode" description={mode.note}>
        <Picker
          id="settings-update-mode"
          label="Install updates"
          value={mode.label}
          items={() =>
            MODES.map((m) => ({
              label: m.label,
              checked: m.value === s.prefs.mode,
              run: () => updater?.setUpdatePrefs({ mode: m.value }),
            }))
          }
          className="h-8 w-full text-sm"
        />
      </Row>
    </Section>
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
