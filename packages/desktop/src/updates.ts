/**
 * Updates. Two channels: stable (the GitHub releases) and canary (always the latest build of main, made on
 * each push and published as the `canary` pre-release). Each publishes forma-update.json: its version and
 * every installer with its size and SHA-512 (scripts/update-manifest.mjs).
 *
 * Three modes: install automatically (download in the background, install when the app quits), ask
 * first (say so once, install when told to), or off (only when you check).
 *
 * The builds aren't signed (no paid certificates), so the system's updaters can't be used on a Mac
 * (Squirrel only accepts an update signed like the app it replaces). The app installs updates itself:
 *   macOS     the .zip, unpacked beside the app and swapped in once the app has quit
 *   Windows   the installer, run silently once the app has quit
 *   AppImage  the new AppImage, moved over the old file
 *   .deb      the package, installed with pkexec (it asks for your password), so never unasked
 * A copy that can't replace itself (still in Downloads or a disk image, a development build, a
 * package we don't know) offers the download page instead.
 *
 * Nothing is sent anywhere except the requests for those files.
 */
import { spawn, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { once } from "node:events";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { app, dialog, net, Notification, shell } from "electron";

const REPO = "freeeranger/forma";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;
const FEED: Record<Channel, string> = {
  stable: `${RELEASES_URL}/latest/download/forma-update.json`,
  canary: `${RELEASES_URL}/download/canary/forma-update.json`,
};
const EVERY = 4 * 60 * 60 * 1000;

export type Channel = "stable" | "canary";
export type Mode = "auto" | "ask" | "off";
export type Prefs = { channel: Channel; mode: Mode };

type File = { name: string; url: string; size: number; sha512: string };
type Manifest = { version: string; channel?: Channel; commit?: string; date?: string; page?: string; files: File[] };

/** A version on offer. */
export type Release = { version: string; channel: Channel; commit: string | null; date: string | null; page: string };

/** Everything the menus and Settings › Updates show. */
export type Status = {
  /** The version running. */
  current: string;
  prefs: Prefs;
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "installing";
  /** A newer version (or, on stable while running a canary build, the stable one). */
  update: Release | null;
  /** 0–1 while downloading. */
  progress: number | null;
  checkedAt: number | null;
  error: string | null;
  /** Why this copy can't install updates itself (it offers the download page instead). */
  manual: string | null;
};

// ---------------------------------------------------------------------------------------------
// Versions

type Parsed = { core: number[]; pre: (string | number)[] };

function parse(v: string): Parsed | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
  if (!m) return null;
  return { core: m.slice(1, 4).map(Number), pre: m[4] ? m[4].split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [] };
}

/** Semantic version order: <0, 0 or >0 (null if either isn't one). A pre-release comes before its release. */
export function compare(a: string, b: string): number | null {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return p - q;
    if (typeof p === "number") return -1;
    if (typeof q === "number") return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export const newer = (candidate: string, current: string) => (compare(candidate, current) ?? 0) > 0;
export const isCanary = (v: string) => /-canary\b/.test(v);

/** Null when it isn't one. Canary was called nightly before 0.5.0, and saved as that. */
const channelOf = (v: unknown): Channel | null => (v === "stable" || v === "canary" ? v : v === "nightly" ? "canary" : null);

// ---------------------------------------------------------------------------------------------
// How this copy installs one

type Install =
  { how: "mac"; bundle: string } | { how: "nsis" } | { how: "appimage"; file: string } | { how: "deb" } | { how: "manual"; reason: string };

const writable = (path: string) => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

function installer(): Install {
  if (process.env.FORMA_UPDATE_MANUAL) return { how: "manual", reason: process.env.FORMA_UPDATE_MANUAL };
  if (!app.isPackaged) return { how: "manual", reason: "This is a development build." };
  if (process.platform === "darwin") {
    const bundle = resolve(process.execPath, "../../..");
    if (!bundle.endsWith(".app")) return { how: "manual", reason: "Forma isn't in an app bundle." };
    // Opened straight from Downloads or the disk image: macOS runs it from a read-only copy.
    if (bundle.includes("/AppTranslocation/") || bundle.startsWith("/Volumes/"))
      return { how: "manual", reason: "Move Forma to your Applications folder to update it from here." };
    if (!writable(bundle) || !writable(dirname(bundle))) return { how: "manual", reason: "Forma's folder can't be changed by your user." };
    return { how: "mac", bundle };
  }
  if (process.platform === "win32") {
    return existsSync(join(dirname(process.execPath), "Uninstall Forma.exe"))
      ? { how: "nsis" }
      : { how: "manual", reason: "Install Forma with its installer to update it from here." };
  }
  if (process.platform === "linux") {
    const file = process.env.APPIMAGE;
    if (file)
      return writable(dirname(file))
        ? { how: "appimage", file }
        : { how: "manual", reason: "The AppImage's folder can't be changed by your user." };
    if (existsSync("/var/lib/dpkg/info/forma-desktop.list") && process.execPath.startsWith("/opt/")) return { how: "deb" };
  }
  return { how: "manual", reason: "Install Forma from its download page to update it from here." };
}

/** The file in a release this copy installs from. */
function fileFor(how: Install["how"], files: File[]): File | null {
  const a = process.arch;
  const suffix =
    how === "mac"
      ? `-mac-${a}.zip`
      : how === "nsis"
        ? `-windows-${a}-setup.exe`
        : how === "appimage"
          ? `-linux-${a === "x64" ? "x86_64" : a}.AppImage`
          : how === "deb"
            ? `-linux-${a === "x64" ? "amd64" : a}.deb`
            : null;
  return (suffix && files.find((f) => f.name.endsWith(suffix))) || null;
}

// ---------------------------------------------------------------------------------------------

type Found = { release: Release; files: File[] };

async function fetchFeed(channel: Channel): Promise<Found | null> {
  const url = process.env.FORMA_UPDATE_FEED ? process.env.FORMA_UPDATE_FEED.replace("{channel}", channel) : FEED[channel];
  const res = await net.fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  // No release on that channel yet (or canary between builds).
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The update server answered ${res.status}.`);
  const m = (await res.json()) as Manifest;
  if (typeof m?.version !== "string" || !Array.isArray(m.files) || !parse(m.version))
    throw new Error("The update server sent something unexpected.");
  return {
    release: {
      version: m.version,
      channel,
      commit: m.commit ?? null,
      date: m.date ?? null,
      page: m.page ?? (channel === "canary" ? `${RELEASES_URL}/tag/canary` : `${RELEASES_URL}/tag/v${m.version}`),
    },
    files: m.files.filter((f) => typeof f?.name === "string" && typeof f.url === "string" && typeof f.sha512 === "string"),
  };
}

/** What to offer on a channel. Canary takes whichever is newest; stable offers its release to a canary build too (going back). */
async function offer(channel: Channel, current: string): Promise<Found | null> {
  if (channel === "stable") {
    const s = await fetchFeed("stable");
    if (!s) return null;
    return newer(s.release.version, current) || (isCanary(current) && s.release.version !== current) ? s : null;
  }
  const [c, s] = await Promise.all([fetchFeed("canary"), fetchFeed("stable").catch(() => null)]);
  const best = [c, s].filter((f): f is Found => !!f).sort((a, b) => compare(b.release.version, a.release.version) ?? 0)[0];
  return best && newer(best.release.version, current) ? best : null;
}

/** Download to `dest`, checking size and hash. */
async function download(file: File, dest: string, progress: (p: number) => void, signal: AbortSignal) {
  const res = await net.fetch(file.url, { signal });
  if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}).`);
  const part = `${dest}.part`;
  const out = createWriteStream(part);
  const hash = createHash("sha512");
  let got = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      got += chunk.length;
      progress(file.size ? Math.min(1, got / file.size) : 0);
      if (!out.write(chunk)) await once(out, "drain");
    }
  } finally {
    out.end();
    await once(out, "close");
  }
  if (got !== file.size || hash.digest("base64") !== file.sha512) {
    rmSync(part, { force: true });
    throw new Error("The download was damaged. Try again.");
  }
  renameSync(part, dest);
}

const run = promisify(execFile);

export class Updates {
  private status: Status;
  private install: Install = installer();
  private timer: NodeJS.Timeout | null = null;
  private files: File[] = [];
  /** The downloaded update, ready to install: the file (or, on a Mac, the unpacked app). */
  private ready: string | null = null;
  private downloading: AbortController | null = null;
  /** Restart as soon as the download is in (asked to install now). */
  private restartWhenReady = false;
  /** Start the new version after installing (a restart, not a quit). */
  private relaunch = false;
  private readonly dir = join(app.getPath("userData"), "updates");

  constructor(
    private readonly opts: {
      prefs: () => Partial<Prefs> | undefined;
      setPrefs: (p: Prefs) => void;
      notified: () => string | undefined;
      setNotified: (version: string) => void;
      /** The status changed: the menu and the pages follow. */
      changed: (s: Status) => void;
      /** Quit the app (cleanly: designs are saved and closed first). */
      quit: () => void;
    },
  ) {
    const current = app.getVersion();
    const saved = opts.prefs() ?? {};
    const prefs: Prefs = {
      channel: channelOf(saved.channel) ?? (isCanary(current) ? "canary" : "stable"),
      mode: saved.mode === "auto" || saved.mode === "ask" || saved.mode === "off" ? saved.mode : "auto",
    };
    this.status = {
      current,
      prefs,
      phase: "idle",
      update: null,
      progress: null,
      checkedAt: null,
      error: null,
      manual: this.install.how === "manual" ? this.install.reason : null,
    };
  }

  get state(): Status {
    return this.status;
  }

  private set(patch: Partial<Status>) {
    this.status = { ...this.status, ...patch };
    this.opts.changed(this.status);
  }

  /** Check now, then every few hours (unless updates are off or a test asked for none). */
  start() {
    rmSync(this.dir, { recursive: true, force: true });
    this.schedule(true);
  }

  /** Background checks, every few hours (none when updates are off, or a test asked for none). */
  private schedule(now: boolean) {
    this.stop();
    if (process.env.FORMA_NO_UPDATE_CHECK || this.status.prefs.mode === "off") return;
    if (now) void this.check("background");
    this.timer = setInterval(() => void this.check("background"), EVERY);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  setPrefs(patch: Partial<Prefs>) {
    const was = this.status.prefs;
    const prefs: Prefs = {
      channel: channelOf(patch.channel) ?? was.channel,
      mode: patch.mode === "auto" || patch.mode === "ask" || patch.mode === "off" ? patch.mode : was.mode,
    };
    this.opts.setPrefs(prefs);
    if (prefs.channel !== was.channel) {
      // Another channel: what was found doesn't count. Look there now (you're watching Settings).
      this.reset();
      this.set({ prefs });
      this.schedule(false);
      void this.check("quiet");
      return;
    }
    this.set({ prefs });
    this.schedule(was.mode === "off");
    // Switched to automatic with one waiting: get it.
    if (prefs.mode === "auto" && this.status.phase === "available" && !this.status.manual) void this.fetch();
  }

  /** Forget what was found or downloaded (the channel changed). */
  private reset() {
    this.downloading?.abort();
    this.downloading = null;
    this.ready = null;
    this.restartWhenReady = false;
    rmSync(this.dir, { recursive: true, force: true });
    this.status = { ...this.status, phase: "idle", update: null, progress: null, error: null, checkedAt: null };
  }

  /**
   * `menu`: asked from a menu, so answer in a dialog. `quiet`: asked from Settings, which shows the
   * status itself. `background`: on its own, so say only what the mode allows.
   */
  async check(how: "menu" | "quiet" | "background"): Promise<void> {
    if (this.status.phase === "checking" || this.status.phase === "downloading" || this.status.phase === "installing") {
      if (how === "menu" && this.status.phase === "downloading") void this.tell();
      return;
    }
    const before = this.status.phase;
    this.set({ phase: "checking", error: null });
    const channel = this.status.prefs.channel;
    let found: Found | null;
    try {
      found = await offer(channel, this.status.current);
      // The channel changed meanwhile: this answer is for the other one.
      if (this.status.prefs.channel !== channel) return;
    } catch (e) {
      if (this.status.prefs.channel !== channel) return;
      const error = (e as Error).message || "Couldn't reach the update server.";
      this.set({ phase: this.status.update ? (before === "ready" ? "ready" : "available") : "idle", error, checkedAt: Date.now() });
      if (how === "menu") void dialog.showMessageBox({ type: "warning", message: "Couldn't check for updates", detail: error });
      return;
    }
    if (!found) {
      this.ready = null;
      this.set({ phase: "idle", update: null, progress: null, checkedAt: Date.now() });
      if (how === "menu")
        void dialog.showMessageBox({
          type: "info",
          message: "You're up to date",
          detail: `Forma ${this.status.current} is the newest ${this.status.prefs.channel} version.`,
        });
      return;
    }
    this.files = found.files;
    const same = this.status.update?.version === found.release.version;
    if (same && this.ready) {
      this.set({ phase: "ready", update: found.release, checkedAt: Date.now() });
    } else {
      if (!same) this.ready = null;
      this.set({ phase: "available", update: found.release, progress: null, checkedAt: Date.now() });
    }
    if (how === "menu") return void this.tell();
    if (this.status.phase === "ready") return;
    if (this.status.prefs.mode === "auto" && !this.status.manual) {
      void this.fetch();
      return;
    }
    if (how === "background" && this.opts.notified() !== found.release.version && Notification.isSupported()) {
      this.opts.setNotified(found.release.version);
      const note = new Notification({
        title: `Forma ${found.release.version} is available`,
        body: this.status.manual ? "Click to download it." : "Click to install it.",
      });
      note.on("click", () => void this.tell());
      note.show();
    }
  }

  /** Say what's on offer, in a dialog, with what can be done about it. */
  private async tell() {
    const u = this.status.update;
    if (!u) return;
    const back = compare(u.version, this.status.current)! < 0;
    const what = `Forma ${u.version}${back ? ` (${u.channel})` : ""}`;
    const detail = `You have ${this.status.current}.`;
    if (this.status.manual) {
      const { response } = await dialog.showMessageBox({
        type: "info",
        message: `${what} is available`,
        detail: `${detail} ${this.status.manual}`,
        buttons: ["Download", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) void shell.openExternal(u.page);
      return;
    }
    if (this.status.phase === "downloading") {
      await dialog.showMessageBox({
        type: "info",
        message: `Downloading ${what}`,
        detail: "Forma restarts to install it when you say so, or installs it when you quit.",
      });
      return;
    }
    const ready = this.status.phase === "ready";
    const { response } = await dialog.showMessageBox({
      type: "info",
      message: ready ? `${what} is ready to install` : `${what} is available`,
      detail: `${detail} Forma restarts to install it; your designs are saved and open again.`,
      buttons: ["Restart and Update", ready ? "Later" : "Not Now", "Release Notes"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void this.installNow();
    if (response === 2) void shell.openExternal(u.page);
  }

  /** Download the update (in the background). */
  private async fetch(): Promise<boolean> {
    const u = this.status.update;
    if (!u || this.status.manual || this.downloading) return false;
    if (this.ready) return true;
    const file = fileFor(this.install.how, this.files);
    if (!file) {
      this.set({ error: "This release has no installer for this computer." });
      return false;
    }
    const abort = new AbortController();
    this.downloading = abort;
    this.set({ phase: "downloading", progress: 0, error: null });
    try {
      mkdirSync(this.dir, { recursive: true });
      const dest = join(this.dir, file.name);
      let last = 0;
      await download(
        file,
        dest,
        (p) => {
          // A few updates a second at most.
          if (p - last < 0.01 && p < 1) return;
          last = p;
          this.set({ progress: p });
        },
        abort.signal,
      );
      this.ready = await this.prepare(dest);
      this.set({ phase: "ready", progress: null });
      if (this.restartWhenReady) void this.installNow();
      // A package needs your password, so it waits for you: say it's there, once.
      else if (this.install.how === "deb" && this.opts.notified() !== u.version && Notification.isSupported()) {
        this.opts.setNotified(u.version);
        const note = new Notification({ title: `Forma ${u.version} is ready to install`, body: "Click to restart and install it." });
        note.on("click", () => void this.installNow());
        note.show();
      }
      return true;
    } catch (e) {
      if (abort.signal.aborted) return false;
      this.set({ phase: "available", progress: null, error: (e as Error).message });
      this.restartWhenReady = false;
      return false;
    } finally {
      if (this.downloading === abort) this.downloading = null;
    }
  }

  /** Get a download ready to install: on a Mac, the app unpacked from its .zip. */
  private async prepare(file: string): Promise<string> {
    if (this.install.how === "mac") {
      const out = join(this.dir, "unpacked");
      rmSync(out, { recursive: true, force: true });
      mkdirSync(out, { recursive: true });
      await run("/usr/bin/ditto", ["-x", "-k", file, out]);
      const name = readdirSync(out).find((n) => n.endsWith(".app"));
      if (!name) throw new Error("The download has no app in it.");
      rmSync(file, { force: true });
      return join(out, name);
    }
    if (this.install.how === "appimage") chmodSync(file, 0o755);
    return file;
  }

  /** Install now and restart: from a dialog, the menu or Settings. Downloads first if it has to. */
  async installNow() {
    if (this.status.manual) {
      if (this.status.update) void shell.openExternal(this.status.update.page);
      return;
    }
    if (!this.ready) {
      this.restartWhenReady = true;
      if (this.status.phase !== "downloading") await this.fetch();
      return;
    }
    if (this.install.how === "deb") {
      // dpkg replaces the files under the running app: install, then start the new one right away.
      this.set({ phase: "installing", error: null });
      try {
        await run("pkexec", ["dpkg", "-i", this.ready]);
      } catch (e) {
        const cancelled = (e as { code?: number }).code === 126 || (e as { code?: number }).code === 127;
        this.set({ phase: "ready", error: cancelled ? null : "Couldn't install the package." });
        return;
      }
      this.ready = null;
      app.relaunch({ args: [] });
      this.opts.quit();
      return;
    }
    this.relaunch = true;
    this.opts.quit();
  }

  /**
   * The app is quitting (its designs are saved and closed): install what's downloaded. Called last,
   * just before the process ends. A .deb is never installed unasked (it needs your password).
   */
  applyOnQuit() {
    const file = this.ready;
    if (!file || this.install.how === "deb" || this.install.how === "manual") return;
    // Downloaded because asked to, or because updates install themselves.
    if (!this.relaunch && this.status.prefs.mode === "off") return;
    try {
      if (this.install.how === "mac") {
        // Once this process is gone: the old app aside, the new one in its place (or the old one back).
        const script = [
          'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
          'old="$2.old-$$"',
          'mv "$2" "$old" || exit 1',
          'if mv "$3" "$2"; then rm -rf "$old"; else mv "$old" "$2"; fi',
          '[ "$4" = 1 ] && open "$2"',
        ].join("\n");
        spawn("/bin/sh", ["-c", script, "sh", String(process.pid), this.install.bundle, file, this.relaunch ? "1" : "0"], {
          detached: true,
          stdio: "ignore",
        }).unref();
      } else if (this.install.how === "nsis") {
        // The installer waits for the app to close; --force-run starts the new version after.
        spawn(file, ["--updated", "/S", ...(this.relaunch ? ["--force-run"] : [])], { detached: true, stdio: "ignore" }).unref();
      } else if (this.install.how === "appimage") {
        // The running copy keeps the old file open: replace it in place, so launchers still find it.
        const target = this.install.file;
        const next = `${target}.update`;
        copyFileSync(file, next);
        chmodSync(next, 0o755);
        renameSync(next, target);
        rmSync(this.dir, { recursive: true, force: true });
        if (this.relaunch) app.relaunch({ execPath: target, args: [] });
      }
    } catch (e) {
      console.error("[forma] couldn't install the update:", e);
    }
  }
}
