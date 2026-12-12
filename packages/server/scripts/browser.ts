/** The browser engine e2e scripts drive: BROWSER=firefox or BROWSER=webkit (Safari's engine); Chromium by default. */
import { chromium, firefox, webkit } from "playwright";

export const engine = process.env.BROWSER === "firefox" ? firefox : process.env.BROWSER === "webkit" ? webkit : chromium;
export const isChromium = engine === chromium;
/** Clipboard permissions exist under these names in Chromium only. */
export const clipboardPermissions = isChromium ? ["clipboard-read", "clipboard-write"] : [];
