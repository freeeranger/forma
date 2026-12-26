// The editor's theme on <html data-theme>, before anything is drawn (no flash of the wrong one): the one picked in
// Settings, else the system's. And the interface's fonts, if Settings changed them. A plain script, not a module,
// so it runs before the first paint. lib/appearance.ts and lib/fonts.ts keep them current after that (same keys,
// same rules). The Android app says itself whether it's dark (lib/app.ts).
(() => {
  const root = document.documentElement;
  let picked = null;
  try {
    picked = localStorage.getItem("forma-theme");
  } catch {}
  const dark =
    picked === "dark" || (picked !== "light" && (window.formaAppInfo?.dark ?? matchMedia("(prefers-color-scheme: dark)").matches));
  root.dataset.theme = dark ? "dark" : "light";
  // A phone has its own layout (lib/phone.ts, which keeps this current).
  if (matchMedia("(pointer: coarse)").matches) {
    if (innerWidth < 600) root.dataset.phone = "portrait";
    else if (Math.min(screen.width, screen.height) < 600) root.dataset.phone = "landscape";
  }

  try {
    const fonts = JSON.parse(localStorage.getItem("forma-fonts") || "null");
    if (!fonts || typeof fonts !== "object") return;
    const stack = (name, fallback) => `"${name.trim().replace(/["\\]/g, "\\$&")}", ${fallback}`;
    const size = (n, min, max) => typeof n === "number" && Number.isFinite(n) && Math.min(max, Math.max(min, Math.round(n)));
    if (typeof fonts.ui === "string" && fonts.ui.trim())
      root.style.setProperty("--of-font", stack(fonts.ui, "system-ui, ui-sans-serif, sans-serif"));
    if (typeof fonts.code === "string" && fonts.code.trim())
      root.style.setProperty("--of-mono", stack(fonts.code, "ui-monospace, monospace"));
    const ui = size(fonts.uiSize, 10, 16);
    if (ui) root.style.setProperty("--of-text-scale", String(ui / 12));
    const code = size(fonts.codeSize, 9, 20);
    if (code) root.style.setProperty("--of-code-size", `${code}px`);
  } catch {}
})();
