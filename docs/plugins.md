# Plugins

A plugin is a small web app that runs next to the canvas and works on the design through a message API. Plugins open from the **⋯ → Plugins** menu.

## Where plugins live

```
my-app.forma/
  plugins/
    word-count/
      manifest.json
      index.html
```

Every design can carry its own plugins in `plugins/<id>/` (the id is the folder name: letters, digits, `-`, `_`). Two built-in plugins ship with the server: **Contrast checker** and **Placeholder content** (in `packages/server/plugins/`, good examples to start from). A design plugin with the same id as a built-in one replaces it.

`manifest.json`:

```json
{
  "name": "Word count",
  "description": "Counts words in the selected text layers.",
  "main": "index.html",
  "width": 300,
  "height": 240
}
```

`main` defaults to `index.html`. `width` and `height` set the panel's starting size.

## Security model

- The plugin's UI runs in an `<iframe sandbox="allow-scripts allow-forms">` with an opaque origin: it can't read the editor's DOM, cookies or storage, and can't call the server's API.
- Plugin files are served with a Content-Security-Policy that blocks network requests (`connect-src 'none'`); scripts and styles may be inline or loaded from the plugin's own folder.
- The only way to the design is the message API below. Edits run as **your** edits: they're undoable with Cmd+Z, and view-only users' plugins can only read.
- A plugin only runs when someone opens it from the menu.

## The SDK

Load the SDK, which every plugin can fetch from its own folder, and use the global `forma`:

```html
<script src="forma-plugin.js"></script>
<script>
  async function refresh() {
    const ids = await forma.getSelection();
    // …
  }
  forma.on("selectionchange", refresh);
  refresh();
</script>
```

Every call returns a promise. Errors (unknown layer, view-only file, bad arguments) reject with a readable message.

### Reading

| Method                                             | Returns                                                                                                  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `forma.getSelection()`                             | ids of the selected layers                                                                               |
| `forma.call("getPage")`                            | id of the page on screen                                                                                 |
| `forma.getNode(id)`                                | `{ id, type: "element", tag, name, frame, attributes, style, children }` or `{ id, type: "text", text }` |
| `forma.getParent(id)`                              | parent layer id, or `null` for a frame                                                                   |
| `forma.getRendered(id, ["color", "font-size", …])` | computed CSS values as rendered on the canvas (the layer must be on the current page)                    |
| `forma.readHTML(id)`                               | the layer's HTML, with `data-id` attributes                                                              |
| `forma.call("getOutline", { id? })`                | the compact text outline agents use                                                                      |
| `forma.call("getTokens")`                          | `[{ name, value, kind }]` from tokens.css                                                                |
| `forma.call("listComponents")`                     | `[{ id, name, frame, instances }]`                                                                       |

### Editing

| Method                                                                            | Does                                     |
| --------------------------------------------------------------------------------- | ---------------------------------------- |
| `forma.setSelection(ids)`                                                         | selects layers                           |
| `forma.setStyles(ids, { padding: "16px", color: null })`                          | sets (or with `null` removes) inline CSS |
| `forma.setText(id, text)`                                                         | replaces a layer's content with text     |
| `forma.setAttributes(id, { alt: "…", "data-name": "Title" })`                     | sets or removes attributes               |
| `forma.insertHTML(parentId, html, index?)`                                        | adds layers; returns their ids           |
| `forma.call("replaceNode", { id, html })`                                         | replaces a layer (keeps its id)          |
| `forma.call("deleteNodes", { ids })`                                              | deletes layers                           |
| `forma.call("createFrame", { name, html, width?, height?, x?, y?, background? })` | adds a frame on the current page         |
| `forma.call("setToken", { name: "--brand", value: "#e11d48" })`                   | sets a design token                      |
| `forma.call("createInstance", { componentId, parentId, index? })`                 | inserts a component instance             |

HTML goes through the same sanitizer as everything else: no scripts or event handlers.

### Interface

| Method                        | Does                        |
| ----------------------------- | --------------------------- |
| `forma.notify(text)`          | shows a toast in the editor |
| `forma.resize(width, height)` | resizes the plugin panel    |
| `forma.close()`               | closes the plugin           |

### Events

`forma.on("selectionchange", fn)` and `forma.on("documentchange", fn)` (any change to the design, from anyone: debounce your work).

## The raw protocol

The SDK is a thin wrapper over `postMessage`, if you'd rather not use it:

```js
parent.postMessage({ source: "forma-plugin", id: 1, method: "setStyles", params: { ids, styles } }, "*");
// reply: { source: "forma", id: 1, result } or { source: "forma", id: 1, error }
// events: { source: "forma", event: "selectionchange" }
```
