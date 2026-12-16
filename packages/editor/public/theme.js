// The editor's theme on <html data-theme>, before anything is drawn (no flash of the wrong one): the one picked in
// Settings, else the system's. A plain script, not a module, so it runs before the first paint. lib/appearance.ts
// keeps it current after that (same key, same rule).
(() => {
  // Settings saved before the app was called Forma (design-theme, design-chats:/d/…) move over once.
  try {
    for (const key of Object.keys(localStorage)) {
      const to = key.replace(/^design([-:])/, "forma$1");
      if (to === key) continue;
      if (localStorage.getItem(to) === null) localStorage.setItem(to, localStorage.getItem(key));
      localStorage.removeItem(key);
    }
  } catch {}
  let picked = null;
  try {
    picked = localStorage.getItem("forma-theme");
  } catch {}
  const dark = picked === "dark" || (picked !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
