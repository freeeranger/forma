/**
 * New versions: the app isn't signed, so it can't update itself (macOS refuses updates to unsigned
 * apps). Instead it asks GitHub for the latest release once a day and, when there's a newer one, says so
 * once (a notification) and offers the download in the menu. Nothing else is sent anywhere.
 */
import { app, dialog, Notification, shell } from "electron";

const REPO = "freeeranger/design";
export const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
const DAY = 24 * 60 * 60 * 1000;

export type Update = { version: string; url: string };

/** "v1.2.3" → [1, 2, 3]; null for anything else (pre-releases aren't offered). */
function parse(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
}

export function newer(candidate: string, current: string): boolean {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

async function latest(): Promise<Update | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "design-desktop" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const r = (await res.json()) as { tag_name?: string; html_url?: string; draft?: boolean; prerelease?: boolean };
  if (!r.tag_name || r.draft || r.prerelease) return null;
  return { version: r.tag_name.replace(/^v/, ""), url: r.html_url ?? RELEASES_URL };
}

export class Updates {
  available: Update | null = null;
  /** A check has finished, so no `available` means up to date (not just unknown). */
  checked = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly opts: {
      notified: () => string | undefined;
      setNotified: (version: string) => void;
      /** The menu shows the download. */
      changed: () => void;
    },
  ) {}

  /** Check now and then daily. */
  start() {
    if (process.env.DESIGN_NO_UPDATE_CHECK) return;
    void this.check(false);
    this.timer = setInterval(() => void this.check(false), DAY);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** `manual`: from the menu, so say what was found (or that it couldn't check). */
  async check(manual: boolean): Promise<void> {
    let found: Update | null = null;
    try {
      found = await latest();
    } catch (e) {
      if (manual) void dialog.showMessageBox({ type: "warning", message: "Couldn't check for updates", detail: (e as Error).message });
      return;
    }
    const update = found && newer(found.version, app.getVersion()) ? found : null;
    this.checked = true;
    if (update?.version !== this.available?.version) {
      this.available = update;
      this.opts.changed();
    }
    if (manual) {
      if (!update) {
        void dialog.showMessageBox({
          type: "info",
          message: "You're up to date",
          detail: `Forma ${app.getVersion()} is the latest version.`,
        });
        return;
      }
      const { response } = await dialog.showMessageBox({
        type: "info",
        message: `Forma ${update.version} is available`,
        detail: `You have ${app.getVersion()}. Download the new version and install it over this one.`,
        buttons: ["Download", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) void shell.openExternal(update.url);
      return;
    }
    if (update && this.opts.notified() !== update.version && Notification.isSupported()) {
      this.opts.setNotified(update.version);
      const note = new Notification({ title: `Forma ${update.version} is available`, body: "Click to download it." });
      note.on("click", () => void shell.openExternal(update.url));
      note.show();
    }
  }
}
