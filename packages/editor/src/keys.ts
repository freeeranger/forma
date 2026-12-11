/**
 * Shortcut labels in the reader's platform style: "Mod+Alt+K" reads as
 * ⌘⌥K on a Mac and Ctrl+Alt+K elsewhere. Shortcuts are written once in this
 * neutral form (see actions.ts) and only formatted for display.
 */

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const MAC: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↩", Backspace: "⌫", Delete: "⌦", Escape: "Esc" };
const OTHER: Record<string, string> = { Mod: "Ctrl", Escape: "Esc", Delete: "Del" };

/** "Mod+Shift+K" → "⇧⌘K" (Mac, modifiers in Apple's order) or "Ctrl+Shift+K". */
export function formatKeys(keys: string): string {
  // Several alternatives: "Delete / Backspace".
  if (keys.includes(" / ")) return keys.split(" / ").map(formatKeys).join(" / ");
  const parts = keys.split("+").map((p) => p || "+");
  if (!isMac) return parts.map((p) => OTHER[p] ?? p).join("+");
  const order = ["Ctrl", "Alt", "Shift", "Mod"];
  const mods = parts.filter((p) => order.includes(p)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const rest = parts.filter((p) => !order.includes(p));
  return [...mods, ...rest].map((p) => MAC[p] ?? p).join("");
}

/** "Label (shortcut)" for title attributes. */
export const withKeys = (label: string, keys?: string) => (keys ? `${label} (${formatKeys(keys)})` : label);
