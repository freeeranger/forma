/**
 * Connecting devices to a personal server (`forma serve --personal`). There's no password: a short code,
 * made on the server's own machine or on a device that's already connected, signs one new device in. (On the owner's
 * Tailscale network their own devices don't even need that: see tailscale.ts.)
 *
 * Codes are kept (hashed) in data/pairing.json, read on every use, so `forma pair` can make one while the
 * server runs. Each works once and for ten minutes; attempts are rate limited (hosted/server.ts).
 */
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { hashToken } from "./db";

export const CODE_MINUTES = 10;
/** No letters or digits that look alike (0 O, 1 I L, U V). */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 8;
const KEEP = 5;

type Stored = { codes: { hash: string; expires: number }[] };

const normal = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export class PairingCodes {
  private file: string;

  constructor(dataDir: string) {
    this.file = join(dataDir, "pairing.json");
  }

  // Synchronous on purpose: two devices sending the same code can't both get in.
  private read(now: number): Stored["codes"] {
    if (!existsSync(this.file)) return [];
    try {
      return (JSON.parse(readFileSync(this.file, "utf8")) as Stored).codes.filter((c) => c.expires > now);
    } catch {
      return [];
    }
  }

  private write(codes: Stored["codes"]) {
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ codes }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  /** A new code, as it's shown: "7KQF-M2XA". */
  create(now = Date.now()): string {
    const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    this.write([...this.read(now), { hash: hashToken(code), expires: now + CODE_MINUTES * 60_000 }].slice(-KEEP));
    return showCode(code);
  }

  /** Use a code up. False if it's wrong, used or expired. */
  redeem(code: string, now = Date.now()): boolean {
    const codes = this.read(now);
    const hash = hashToken(normal(code));
    if (!codes.some((c) => c.hash === hash)) return false;
    this.write(codes.filter((c) => c.hash !== hash));
    return true;
  }
}

/** A code as it's shown, from however it was typed or linked. */
export const showCode = (code: string) => {
  const c = normal(code).slice(0, LENGTH);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
};

/** The link that connects a device: short, since it's a QR code too, and sometimes typed. */
export const pairUrl = (publicUrl: string, code: string) => `${publicUrl.replace(/\/+$/, "")}/pair${code && `/${normal(code)}`}`;

/** Where a personal server keeps its designs when --data isn't given. */
export const personalDataDir = () => join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "forma");

/** The name of whoever runs the server, for comments and cursors. */
export function osUserName(): string {
  try {
    return userInfo().username || "You";
  } catch {
    return "You";
  }
}

/** "Chrome on Android", from a browser's User-Agent: how a device shows in the list. */
export function deviceName(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /CrOS/.test(ua)
          ? "ChromeOS"
          : /Windows/.test(ua)
            ? "Windows"
            : /Mac OS X|Macintosh/.test(ua)
              ? "Mac"
              : /Linux/.test(ua)
                ? "Linux"
                : "";
  // Order matters: Edge, Opera and Samsung's browser all say Chrome too, and everything says Safari.
  const browser = /Edg(?:e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "Unknown device";
}
