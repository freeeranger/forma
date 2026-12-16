// The editor's theme on <html data-theme>, before anything is drawn (no flash of the wrong one): the one picked in
// Settings, else the system's. A plain script, not a module, so it runs before the first paint. lib/appearance.ts
// keeps it current after that (same key, same rule).
(() => {
  let picked = null;
  try {
    picked = localStorage.getItem("design-theme");
  } catch {}
  const dark = picked === "dark" || (picked !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
