/**
 * Settings: a window with a sidebar of pages (general, the AI chat, your own agents over MCP, Figma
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
  isReady,
  modelLabel,
  modelOf,
  providerInfo,
  providersFor,
  useAiSettings,
  type Access,
  type Settings,
  type SettingsPatch,
} from "../panels/chat/settings";
import { relativeDate } from "../panels/chat/elements/history";
import { ModelPicker } from "../panels/chat/ModelPicker";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { SCALES, setScale, setTheme, type Theme, useAppearance } from "../lib/appearance";
import { CODE_SIZES, DEFAULT_FONTS, setFonts, UI_SIZES, useFonts } from "../lib/fonts";
import { NumberField } from "@base-ui/react/number-field";
import { FontPicker } from "@/ui/fontPicker";
import { Bot, Check, CircleAlert, Contrast, Copy, Import, Minus, Plus, RefreshCw, Search, SlidersHorizontal, Sparkle, X } from "@/ui/icons";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Code, type Lang } from "@/ui/highlight";
import { Input } from "@/ui/input";
import { Kbd } from "@/ui/kbd";
import { Picker } from "@/ui/picker";
import { Slider } from "@/ui/slider";
import { Dialog, FormError } from "./Dialog";

type Page = { id: SettingsSection; label: string; icon: ComponentType<{ className?: string }>; keywords: string };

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
    ...(!hosted ? [{ id: "general" as const, label: "General", icon: SlidersHorizontal, keywords: "name you profile comments" }] : []),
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
      ? [{ id: "agents" as const, label: "Agents", icon: Bot, keywords: "mcp connect claude code codex cursor desktop connector" }]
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
        <div className="flex w-56 flex-none flex-col border-r bg-muted/40">
          <div className="flex h-12 flex-none items-center border-b px-2">
            <div className="relative w-full">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                ref={search}
                type="search"
                aria-label="Search settings"
                placeholder="Search"
                className="h-8 bg-transparent pr-8 pl-8 text-sm hover:border-transparent focus-visible:bg-background [&::-webkit-search-cancel-button]:hidden"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {!query && <Kbd className="absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>}
            </div>
          </div>
          <nav aria-label="Settings pages" className="flex flex-col gap-0.5 p-2">
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-current={p.id === current.id ? "page" : undefined}
                onClick={() => setPage(p.id)}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-muted-foreground transition-colors",
                  "hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground",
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
          <header className="flex h-12 flex-none items-center gap-2 border-b pr-2.5 pl-6">
            <p className="m-0 min-w-0 flex-1 truncate text-sm">
              <span className="text-muted-foreground">Settings</span>
              <span className="px-2 text-muted-foreground" aria-hidden>
                /
              </span>
              <span className="font-medium">{current.label}</span>
            </p>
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
            <div className="mx-auto flex max-w-2xl flex-col gap-6 px-6 pt-6 pb-10">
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

/** The editor's colors in each theme (styles/index.css), for the small pictures of it. */
const LOOK = {
  light: { panel: "#ffffff", canvas: "#ececec", bar: "#f3f3f4", line: "#e3e3e3", ink: "#d6d6da", frame: "#ffffff" },
  dark: { panel: "#1f1f22", canvas: "#141416", bar: "#19191c", line: "#303035", ink: "#3a3a40", frame: "#ffffff" },
} as const;

/** A small picture of the editor in a theme: title bar, layers, the canvas with a frame, properties. */
function EditorPicture({ theme }: { theme: "light" | "dark" }) {
  const c = LOOK[theme];
  const lines = (widths: string[]) =>
    widths.map((w) => <span key={w} className="block h-0.75 rounded-full" style={{ width: w, background: c.ink }} />);
  return (
    <span className="absolute inset-0 flex flex-col" style={{ background: c.canvas }} aria-hidden>
      <span className="flex h-[11%] flex-none items-center gap-0.75 border-b px-[4%]" style={{ background: c.bar, borderColor: c.line }}>
        <span className="size-1.25 rounded-[1.5px] bg-[#0969da]" />
        <span className="block h-0.75 w-[14%] rounded-full" style={{ background: c.ink }} />
      </span>
      <span className="flex min-h-0 flex-1">
        <span className="flex w-[22%] flex-col gap-1.25 border-r p-[5%]" style={{ background: c.panel, borderColor: c.line }}>
          {lines(["80%", "62%", "70%", "48%"])}
        </span>
        <span className="grid flex-1 place-items-center">
          <span
            className="flex h-[58%] w-[64%] flex-col gap-1 rounded-xs p-[6%] shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
            style={{ background: c.frame }}
          >
            <span className="block h-1.25 w-[46%] rounded-full bg-[#1e1e1e]/80" />
            <span className="block h-0.75 w-[70%] rounded-full bg-[#1e1e1e]/20" />
            <span className="mt-auto block h-1.75 w-[30%] rounded-xs bg-[#0969da]" />
          </span>
        </span>
        <span className="flex w-[22%] flex-col gap-1.25 border-l p-[5%]" style={{ background: c.panel, borderColor: c.line }}>
          {lines(["56%", "84%", "66%"])}
        </span>
      </span>
    </span>
  );
}

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function ThemePicker() {
  const theme = useAppearance((a) => a.theme);
  return (
    <RadioGroup aria-label="Theme" value={theme} onValueChange={(v) => setTheme(v as Theme)} className="grid w-full grid-cols-3 gap-3">
      {THEMES.map((t) => (
        <Radio.Root
          key={t.value}
          value={t.value}
          className="group flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg text-left outline-none"
        >
          <span
            className={cn(
              "relative aspect-16/10 w-full overflow-hidden rounded-lg border transition-[box-shadow,border-color] duration-100",
              "group-hover:border-foreground/25 group-data-checked:border-primary group-data-checked:ring-1 group-data-checked:ring-primary",
              "group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring group-focus-visible:outline-solid",
            )}
          >
            {t.value === "system" ? (
              <>
                <EditorPicture theme="light" />
                <span className="absolute inset-0 [clip-path:polygon(50%_0,100%_0,100%_100%,50%_100%)]">
                  <EditorPicture theme="dark" />
                </span>
              </>
            ) : (
              <EditorPicture theme={t.value} />
            )}
          </span>
          <span className="flex items-center gap-2 px-0.5 text-sm text-muted-foreground group-data-checked:font-medium group-data-checked:text-foreground">
            <span
              className="grid size-3.5 flex-none place-items-center rounded-full border border-foreground/25 group-data-checked:border-primary group-data-checked:bg-primary"
              aria-hidden
            >
              <span className="size-1.5 rounded-full bg-white opacity-0 group-data-checked:opacity-100" />
            </span>
            {t.label}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

/** The interface scale: a slider over the steps a browser zooms by, applied when you let go. */
function ScaleControl() {
  const scale = useAppearance((a) => a.scale) ?? 100;
  const [dragging, setDragging] = useState<number | null>(null);
  const at = (percent: number) => {
    let best = 0;
    SCALES.forEach((v, i) => {
      if (Math.abs(v - percent) < Math.abs(SCALES[best] - percent)) best = i;
    });
    return best;
  };
  const shown = dragging ?? scale;
  const last = SCALES.length - 1;
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1 px-2">
          <Slider
            label="Interface scale"
            min={0}
            max={last}
            step={1}
            value={at(shown)}
            valueText={(i) => `${SCALES[i]}%`}
            onValueChange={(i) => setDragging(SCALES[i])}
            onValueCommitted={(i) => {
              setDragging(null);
              setScale(SCALES[i]);
            }}
          />
          <div className="relative mt-2 h-4" aria-hidden>
            {SCALES.map((v, i) => (
              <button
                key={v}
                type="button"
                tabIndex={-1}
                onClick={() => setScale(v)}
                className={cn(
                  "absolute top-0 -translate-x-1/2 cursor-pointer text-2xs tabular-nums hover:text-foreground",
                  v === shown ? "font-medium text-foreground" : "text-muted-foreground",
                )}
                style={{ left: `${(i / last) * 100}%` }}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
        <div className="flex w-24 flex-none items-center justify-end gap-1 self-start">
          {scale !== 100 && dragging === null && (
            <Button variant="ghost" size="sm" onClick={() => setScale(100)}>
              Reset
            </Button>
          )}
          <output className="min-w-11 rounded-md bg-muted px-1.5 py-0.5 text-center text-xs font-medium tabular-nums">{shown}%</output>
        </div>
      </div>
    </div>
  );
}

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
      <NumberField.Group className="flex h-8 w-24 items-center rounded-md border border-transparent bg-muted transition-colors focus-within:border-ring focus-within:bg-background hover:border-border">
        <NumberField.Decrement aria-label={`Smaller ${label}`} className={step}>
          <Minus className="size-3" aria-hidden />
        </NumberField.Decrement>
        <NumberField.Input
          aria-label={label}
          className="h-full w-0 min-w-0 flex-1 bg-transparent text-center text-sm tabular-nums outline-none"
        />
        <span className="-ml-1 text-xs text-muted-foreground" aria-hidden>
          px
        </span>
        <NumberField.Increment aria-label={`Larger ${label}`} className={step}>
          <Plus className="size-3" aria-hidden />
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}

const CODE_SAMPLE = `.card {
  padding: 16px;
  border-radius: var(--radius-lg);
}`;

function FontsGroup() {
  const f = useFonts();
  const changed = (Object.keys(DEFAULT_FONTS) as (keyof typeof DEFAULT_FONTS)[]).some((k) => f[k] !== DEFAULT_FONTS[k]);
  return (
    <Group
      title="Fonts"
      action={
        changed && (
          <Button variant="ghost" size="sm" onClick={() => setFonts(DEFAULT_FONTS)}>
            Reset fonts
          </Button>
        )
      }
    >
      <Row title="Interface" description="Panels, menus and dialogs." wide>
        <FontPicker id="settings-font-ui" kind="ui" label="Interface font" value={f.ui} onChange={(ui) => setFonts({ ui })} />
        <SizeField
          label="interface font size"
          value={f.uiSize}
          min={UI_SIZES.min}
          max={UI_SIZES.max}
          onChange={(uiSize) => setFonts({ uiSize })}
        />
      </Row>
      <Row title="Code" description="CSS, the code panel and code in the chat." wide>
        <FontPicker id="settings-font-code" kind="code" label="Code font" value={f.code} onChange={(code) => setFonts({ code })} />
        <SizeField
          label="code font size"
          value={f.codeSize}
          min={CODE_SIZES.min}
          max={CODE_SIZES.max}
          onChange={(codeSize) => setFonts({ codeSize })}
        />
      </Row>
      <div className="px-4 py-3">
        <pre className="m-0 overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-code/relaxed" aria-hidden>
          <Code code={CODE_SAMPLE} lang="css" />
        </pre>
      </div>
    </Group>
  );
}

function AppearancePage() {
  const scale = useAppearance((a) => a.scale);
  return (
    <>
      <Group title="Theme">
        <Row title="Colors" description="System follows your computer's light or dark setting." below>
          <ThemePicker />
        </Row>
      </Group>
      <FontsGroup />
      {scale !== null && (
        <Group title="Interface scale">
          <Row title="Size of panels, menus and text" description="In every window. The canvas keeps its own zoom." below>
            <ScaleControl />
          </Row>
        </Group>
      )}
    </>
  );
}

// ---------- layout ----------

/** Rows in a card, with an optional title. */
function Group({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      {(title || action) && (
        <div className="flex min-h-6 items-center justify-between gap-2">
          {title && <h3 className="m-0 text-sm font-semibold">{title}</h3>}
          {action}
        </div>
      )}
      <div className="flex flex-col divide-y rounded-xl border bg-card text-card-foreground">{children}</div>
    </section>
  );
}

/**
 * One setting: its name (and a short note, rarely), and the control beside it (`below`: under it,
 * for wide controls like a command). `htmlFor` makes the name the control's label.
 */
function Row({
  title,
  description,
  htmlFor,
  below,
  wide,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  below?: boolean;
  /** A wider control beside the name (two controls side by side). */
  wide?: boolean;
  children?: ReactNode;
}) {
  const Title = htmlFor ? "label" : "p";
  return (
    <div className={cn("flex gap-x-6 gap-y-2 px-4 py-3", below ? "flex-col" : "flex-wrap items-center")}>
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <Title htmlFor={htmlFor} className="m-0 flex items-center gap-2 text-sm font-medium">
          {title}
        </Title>
        {description && <p className="m-0 text-xs/relaxed text-muted-foreground">{description}</p>}
      </div>
      {children && (
        <div className={cn("flex min-w-0 items-center gap-2", below ? "w-full" : wide ? "w-88 max-w-full" : "w-64 max-w-full")}>
          {children}
        </div>
      )}
    </div>
  );
}

const Saved = () => (
  <Badge variant="secondary" className="font-normal text-muted-foreground">
    Saved
  </Badge>
);

/**
 * A text field that saves when you leave it or press Enter, if it changed. `clearOnSave`: for
 * secrets, which the server never sends back (the field empties and the row says "Saved").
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
      className="h-8 text-sm"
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

/** Code to paste somewhere, with a copy button. */
function CopyBox({ code, lang, label }: { code: string; lang: Lang; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex w-full min-w-0 items-start gap-2 rounded-md bg-muted py-1.5 pr-1.5 pl-2.5">
      <Code code={code} lang={lang} className="min-w-0 flex-1 py-0.5 text-code/relaxed wrap-anywhere whitespace-pre-wrap select-all" />
      <Button variant="ghost" size="sm" aria-label={`Copy ${label}`} title={`Copy ${label}`} onClick={() => void copy()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/** A status line at the top of a page: ready (green), needs something, or checking. */
function Status({
  tone,
  title,
  children,
  action,
}: {
  tone: "ok" | "warn" | "busy";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "settings-status flex items-center gap-3 rounded-xl border px-4 py-3",
        tone === "ok" ? "border-ok/40 bg-ok/5" : "bg-muted/60",
      )}
    >
      {tone === "warn" ? (
        <CircleAlert className="size-4 flex-none text-muted-foreground" aria-hidden />
      ) : (
        <span
          aria-hidden
          className={cn(
            "mx-1 size-2 flex-none rounded-full",
            tone === "ok" ? "bg-ok" : "animate-pulse bg-muted-foreground motion-reduce:animate-none",
          )}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="m-0 text-sm font-medium">{title}</p>
        {children && <p className="m-0 text-xs/relaxed text-muted-foreground">{children}</p>}
      </div>
      {action}
    </div>
  );
}

// ---------- pages ----------

const linkClass = "text-primary-text underline-offset-2 hover:underline";

function GeneralPage({ s, save }: { s: Settings; save: Save }) {
  return (
    <Group>
      <Row title="Your name" htmlFor="settings-name">
        <SaveField id="settings-name" value={s.name ?? ""} placeholder="You" onSave={(name) => save({ name })} />
      </Row>
    </Group>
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
  const hasKey = !!s.ai.keys[provider];
  return (
    <>
      <AiStatus s={s} hosted={hosted} />
      <Group>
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
            description={s.ai.access !== "design" && "Works in the folder the design is in, with your CLAUDE.md, skills and MCP servers."}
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
            title={<>API key {hasKey && <Saved />}</>}
            description={
              p.keyUrl && (
                <a className={linkClass} href={p.keyUrl} target="_blank" rel="noreferrer">
                  Get a key
                </a>
              )
            }
            htmlFor="settings-key"
          >
            <SaveField
              id="settings-key"
              key={provider}
              type="password"
              autoComplete="off"
              clearOnSave
              value=""
              placeholder={hasKey ? "Replace key" : provider === "local" ? "Optional" : "Paste your key"}
              onSave={(key) => save({ ai: { keys: { [provider]: key } } })}
            />
            {hasKey && (
              <Button variant="ghost" size="sm" onClick={() => void save({ ai: { keys: { [provider]: "" } } })}>
                Remove
              </Button>
            )}
          </Row>
        )}
      </Group>
    </>
  );
}

/** Can the chat run, and if not, what to do about it. */
function AiStatus({ s, hosted }: { s: Settings; hosted: boolean }) {
  const claudeCode = useAiSettings((a) => a.claudeCode);
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    await useAiSettings.getState().checkClaudeCode(true);
    setChecking(false);
  };
  const provider = s.ai.provider;
  // The chat panel checks when it opens; Settings may open first.
  useEffect(() => {
    if (provider === "claude-code" && !useAiSettings.getState().claudeCode) void useAiSettings.getState().checkClaudeCode();
  }, [provider]);
  const p = providerInfo(provider);

  if (provider === "claude-code") {
    const again = (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Check again"
        title="Check again"
        disabled={checking}
        onClick={() => void recheck()}
      >
        <RefreshCw className={cn(checking && "animate-spin motion-reduce:animate-none")} />
      </Button>
    );
    if (!claudeCode || checking) return <Status tone="busy" title="Checking Claude Code…" />;
    if (!claudeCode.installed)
      return (
        <Status tone="warn" title="Claude Code isn't installed" action={again}>
          Install it, then run <code>claude</code> to sign in.
        </Status>
      );
    if (!claudeCodeReady(claudeCode))
      return (
        <Status tone="warn" title="Claude Code isn't signed in" action={again}>
          Run <code>claude</code> in a terminal to sign in.
        </Status>
      );
    return (
      <Status tone="ok" title="Claude Code is ready" action={again}>
        {claudeCode.authMethod === "claude.ai" ? "Claude plan" : "Signed in"}
        {claudeCode.version ? ` · v${claudeCode.version}` : ""}
      </Status>
    );
  }
  if (isReady(s, hosted))
    return (
      <Status tone="ok" title={`${p.short} is ready`}>
        {modelLabel(modelOf(s))}
      </Status>
    );
  return <Status tone="warn" title={provider === "local" ? "Set a model" : "Add an API key"} />;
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
      {!hosted &&
        (agents === null ? (
          <Status tone="busy" title="Looking for agents…" />
        ) : agents.length === 0 ? (
          <Status tone="warn" title="No agents connected yet" />
        ) : (
          <Group title="Connected">
            {agents.map((a) => (
              <Row
                key={a.name}
                title={
                  <>
                    <span aria-hidden className="size-2 flex-none rounded-full bg-ok" /> {a.name}
                  </>
                }
              >
                <span className="ml-auto text-xs text-muted-foreground">{relativeDate(a.lastSeen)}</span>
              </Row>
            ))}
          </Group>
        ))}
      <Group title="Connect">
        {hosted ? (
          <Row title="Connector URL" below>
            <CopyBox code={mcpUrl} lang="text" label="the address" />
          </Row>
        ) : (
          <>
            <Row title="Claude Code" below>
              <CopyBox code={`claude mcp add --transport http forma ${mcpUrl}`} lang="shell" label="the command" />
            </Row>
            <Row title="Other MCP clients" below>
              <CopyBox code={mcpUrl} lang="text" label="the address" />
            </Row>
            <Row title="Claude Desktop" below>
              <CopyBox code={desktopConfig} lang="json" label="the configuration" />
            </Row>
          </>
        )}
      </Group>
    </>
  );
}

function FigmaPage({ s, save }: { s: Settings; save: Save }) {
  return (
    <Group>
      <Row
        title={<>Access token {s.figmaToken && <Saved />}</>}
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
        htmlFor="settings-figma"
      >
        <SaveField
          id="settings-figma"
          type="password"
          autoComplete="off"
          clearOnSave
          value=""
          placeholder={s.figmaToken ? "Replace token" : "figd_…"}
          onSave={(figmaToken) => save({ figmaToken })}
        />
        {s.figmaToken && (
          <Button variant="ghost" size="sm" onClick={() => void save({ figmaToken: "" })}>
            Remove
          </Button>
        )}
      </Row>
    </Group>
  );
}
