/** Import: capture a live web page into layers, or import a Figma file. */
import { useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Select } from "@/ui/select";
import { api } from "../lib/api";
import { usePhone } from "../lib/phone";
import { useAiSettings } from "../panels/chat/settings";
import { useEditor } from "../state/store";
import { Dialog, DialogActions, Field, FormError, Hint } from "./Dialog";

/** Tabs that look like a segmented control: two ways in, side by side. */
const TAB =
  "grid min-w-0 flex-1 place-items-center truncate rounded-sm px-2 text-muted-foreground outline-none hover:text-foreground " +
  "data-active:bg-background data-active:text-foreground data-active:shadow-xs " +
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring";
const PANEL =
  "rounded-md outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring";
const FORM = "flex flex-col gap-2.5";

/** How wide the page is when it's taken: pages look different on each. */
const SCREENS = [
  { value: "390", label: "Phone" },
  { value: "768", label: "Tablet" },
  { value: "1280", label: "Laptop" },
  { value: "1440", label: "Desktop" },
  { value: "1920", label: "Large desktop" },
];
/** "example.com" is an address too. */
const toUrl = (typed: string) => (/^[a-z][a-z\d+.-]*:/i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`);

export function ImportDialog() {
  const [tab, setTab] = useState<"url" | "figma">(() => useEditor.getState().importFrom);
  const [url, setUrl] = useState(() => useEditor.getState().importUrl);
  const phone = usePhone();
  const [width, setWidth] = useState(phone ? 390 : 1440);
  const [figmaUrl, setFigmaUrl] = useState("");
  const [token, setToken] = useState("");
  const [saveToken, setSaveToken] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const st = useEditor.getState();
  const close = () => st.set({ dialog: null });

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError("");
    try {
      st.notify(await fn());
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Import" onClose={close}>
      <Tabs.Root
        value={tab}
        onValueChange={(v) => {
          setTab(v as "url" | "figma");
          setError("");
        }}
        className="flex flex-col gap-3"
      >
        <Tabs.List aria-label="Import from" activateOnFocus className="flex h-7 gap-0.5 rounded-md bg-muted p-0.5 phone:h-9">
          <Tabs.Tab value="url" className={TAB}>
            Web page
          </Tabs.Tab>
          <Tabs.Tab value="figma" className={TAB}>
            Figma
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="url" className={PANEL}>
          <form
            className={FORM}
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const r = await api<{ id: string; warnings: string[] }>("/api/capture", {
                  body: { url: toUrl(url), width, page: st.page },
                });
                st.select(r.id);
                return `Imported into a new frame${r.warnings.length ? ` (${r.warnings.length} notes)` : ""}.`;
              });
            }}
          >
            <Hint className="phone-wide:hidden">Turns a live page into layers you can edit, with its text, images and fonts.</Hint>
            <Field label="Address">
              <Input
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                required
                placeholder="example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </Field>
            <Field label="As seen on">
              <Select
                className="w-full phone:h-8"
                label="As seen on"
                value={String(width)}
                options={SCREENS.map((s) => ({ ...s, label: `${s.label} (${s.value}px)` }))}
                onChange={(v) => setWidth(Number(v))}
              />
            </Field>
            {error && <FormError>{error}</FormError>}
            <DialogActions>
              <Button type="submit" disabled={busy}>
                {busy ? "Importing…" : "Import"}
              </Button>
            </DialogActions>
          </form>
        </Tabs.Panel>
        <Tabs.Panel value="figma" className={PANEL}>
          <form
            className={FORM}
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (token && saveToken) await useAiSettings.getState().save({ figmaToken: token });
                const r = await api<{ pages: string[]; frames: string[]; warnings: string[] }>("/api/figma", {
                  body: { url: figmaUrl, token: token || undefined },
                });
                if (r.pages[0]) st.set({ page: r.pages[0], selection: [] });
                return `Imported ${r.frames.length} frames on ${r.pages.length} page${r.pages.length === 1 ? "" : "s"}${r.warnings.length ? ` (${r.warnings.length} notes)` : ""}.`;
              });
            }}
          >
            <Hint>
              Brings in pages, frames, auto layout, text, images, vectors and components. Add ?node-id=… to the link to import one frame.
            </Hint>
            <Field label="Figma file link">
              <Input required placeholder="https://www.figma.com/design/…" value={figmaUrl} onChange={(e) => setFigmaUrl(e.target.value)} />
            </Field>
            <Field label="Personal access token">
              <Input
                type="password"
                autoComplete="off"
                placeholder="Leave empty to use your saved token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Hint small>Create one in Figma under Settings → Security → Personal access tokens (file read access).</Hint>
            <label className="flex cursor-pointer items-center gap-2 select-none">
              <Checkbox checked={saveToken} onCheckedChange={setSaveToken} />
              Remember this token (stored on the server, never in the design)
            </label>
            {error && <FormError>{error}</FormError>}
            <DialogActions>
              <Button type="submit" disabled={busy}>
                {busy ? "Importing…" : "Import"}
              </Button>
            </DialogActions>
          </form>
        </Tabs.Panel>
      </Tabs.Root>
    </Dialog>
  );
}
