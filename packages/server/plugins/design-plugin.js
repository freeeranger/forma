/*
 * design plugin SDK. Load it with <script src="design-plugin.js"></script>
 * (served to every plugin), then use the global `design`:
 *
 *   const ids = await design.getSelection();
 *   await design.call("setStyles", { ids, styles: { color: "red" } });
 *   design.on("selectionchange", refresh);
 *
 * See docs/plugins.md for every method.
 */
(() => {
  let nextId = 1;
  const pending = new Map();
  const listeners = {};
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (m?.source !== "design") return;
    if (m.event)
      return (listeners[m.event] || []).forEach((fn) => {
        fn();
      });
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error));
    else p.resolve(m.result);
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ source: "design-plugin", id, method, params }, "*");
    });
  window.design = {
    call,
    on(event, fn) {
      listeners[event] ??= [];
      listeners[event].push(fn);
    },
    getSelection: () => call("getSelection"),
    setSelection: (ids) => call("setSelection", { ids }),
    getNode: (id) => call("getNode", { id }),
    getParent: (id) => call("getParent", { id }),
    getRendered: (id, properties) => call("getRendered", { id, properties }),
    readHTML: (id) => call("readHTML", { id }),
    setStyles: (ids, styles) => call("setStyles", { ids, styles }),
    setText: (id, text) => call("setText", { id, text }),
    setAttributes: (id, attributes) => call("setAttributes", { id, attributes }),
    insertHTML: (parentId, html, index) => call("insertHTML", { parentId, html, index }),
    notify: (text) => call("notify", { text }),
    resize: (width, height) => call("resize", { width, height }),
    close: () => call("close"),
  };
})();
