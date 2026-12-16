# Forma

An open-source, local-first design canvas, like Figma, built on HTML. Design by hand, or let an AI agent design through MCP **using your own AI subscription**: Claude Code, Claude Desktop, claude.ai, ChatGPT, Codex, Cursor or any MCP client. Or use the built-in chat, on your Claude plan through Claude Code or with your own API key.

## Quick start

```sh
npm install
npx playwright install chromium   # once: powers the render tool agents use to see their work
npm start -- my-app.forma        # builds, then opens (or creates) the design folder
```

The package is ready for npm as `@freeeranger/forma` (`npm publish -w @freeeranger/forma`); once published, `npx @freeeranger/forma my-app.forma` does the same without a clone.

Open http://localhost:7777, then connect your agent:

```sh
claude mcp add --transport http forma http://localhost:7777/mcp
```

Ask it to design something ("design a pricing page for a note-taking app") and watch the frames appear. Then change anything by hand. The agent sees what you've selected (`get_selection`), so "make this bolder" works.

## Desktop app

The same editor as an app for macOS, Windows and Linux: each design in its own window, a start window with your recent and pinned designs (with thumbnails) and a few examples to start from, the menus you'd expect, and `.forma` folders that open with a double-click. Get it from [Releases](https://github.com/freeeranger/design/releases), or build it yourself (below).

The builds aren't signed (that takes paid certificates), so each system asks once before the first launch:

- **macOS**: open the `.dmg` and drag Forma to Applications. When macOS says it can't check the app, open System Settings → Privacy & Security and click **Open Anyway**. Or, in Terminal: `xattr -dr com.apple.quarantine /Applications/Forma.app`.
- **Windows**: when SmartScreen says "Windows protected your PC", click **More info**, then **Run anyway**.
- **Linux**: install the `.deb` (`sudo apt install ./Forma-*.deb`, then run `forma-desktop` or find Forma in your apps), or run the `.AppImage` (`chmod +x` it first; it needs FUSE 2: `sudo apt install libfuse2t64` on Ubuntu 24.04 and later).

Agents connect to each design at its own address, shown in the editor (on the empty canvas, and in the Design tab when nothing is selected). It stays the same every time you open that design, e.g. `claude mcp add --transport http landing http://localhost:7777/d/3f9a1c20b7e4/mcp`. The built-in chat uses the `claude` from your shell, as in the terminal. The app checks GitHub for a new version once a day and tells you; it doesn't update itself.

```sh
npm run desktop        # build and run the app from source
npm run desktop:dist   # installers for this computer in packages/desktop/release/
```

Installers for every system come from the **Desktop** workflow: run it from the Actions tab for test builds, or push a tag matching `packages/desktop/package.json` (`v0.2.0`) to publish a release.

## What's in it

- **Canvas editing that feels like Figma**: frames, auto layout (flexbox), absolute layers, smart guides, snapping, align and distribute, multi-select, drag to reorder and reparent, inline text editing, a full properties panel, copy/paste as HTML, undo.
- **Layout that's real CSS**: constraints for absolute layers (pin left, right, both, center, or scale), min/max sizes, aspect-ratio lock, rotation, padding per side, sticky positioning, clip or scroll overflow, and CSS grid with column/row tracks and per-layer cells (drawn on the canvas). **Layout guides** (columns, rows, a square grid) sit over frames while you design and snap what you move (Shift+G hides them).
- **Breakpoints and states**: switch the Design tab to **Tablet** or **Phone** and edits apply only at that size (the frame is drawn at its width), or to **Hover**, **Pressed** or **Focus** to style a state, or both (Phone · Hover). They're stored next to the layer (`data-style-phone="flex-direction: column"`) and export as real `@media` and `:hover` rules.
- **Shapes and vectors**: rectangle, ellipse, line, arrow, polygon and star tools, and a **pen** for paths. Edit any vector point by point: drag points and handles, bend segments, add points on curves, switch corner and smooth. Rectangles, ellipses, polygons and stars turn into vectors when you edit their points.
- **Shape tools**: live boolean groups (union, subtract, intersect, exclude) that stay editable, with a preview on the canvas before you apply one; flatten, outline stroke, outline text (real glyph outlines from the font file), divide, and a **shape builder** (drag across overlapping regions to merge them, Alt to delete). **Masks** (alpha, vector outline, or luminance). Live **corner radius** (per point too), **offset** and **simplify** on any vector or boolean, with the original points kept editable. The AI uses all of it through one `shape` tool.
- **Fills and text**: solid, linear, radial and conic gradients (with draggable stops), image fills, several fills stacked, blend modes; paragraphs with paragraph spacing, and a max-lines clamp.
- **Form controls and video**: insert text fields, text areas, dropdowns, checkboxes, radio buttons, toggles, sliders, buttons and videos (uploaded into the design, or by URL). They're the real HTML elements, so they work in preview and export as working code.
- **Export**: frames and layers as PNG, JPG (0.5x to 4x) or PDF from the Design tab (`Mod+Shift+E`), rendered exactly like agents see them; several at once come as a zip.
- **Pages**: group frames into pages; each page keeps its own view.
- **Variables**: design tokens (colors, spacing, radii, type scale, shadows) in `tokens.css`, edited in the Variables panel. Renaming a variable updates every layer that uses it. **Modes** (dark, or any theme) give variables other values; a frame picks its mode under Theme.
- **Components and instances**: make any layer a component, drop instances from the Assets panel. Changing the main updates every instance; edits inside an instance are overrides that survive. Reset or detach instances.
- **Variants and component properties**: "Add variant" turns a component into a set (Size = Small / Large, State = Default / Hover…); an instance switches variant from one select per property and keeps its overrides. Layers inside a main can drive properties (show/hide a layer, a text) that instances set in the properties panel. Plain HTML: `<div data-component-set>` around mains with `data-variant="Size=Large"`, layers with `data-prop-visible` / `data-prop-text`.
- **Assets**: components, 200,000+ open-source icons (Iconify), and the design's images folder.
- **AI, your way**:
  - Any MCP client designs on the canvas live, with tools built for fast, good iteration (see [How agents work](#how-agents-work)).
  - The **built-in chat** runs on your **Claude plan through Claude Code** (no API key: it starts the `claude` installed on your computer, signed in its own way), or on your own key: Anthropic, OpenAI, OpenRouter or a local model (Ollama, LM Studio). Claude Code is offered only when design runs on your own computer, never on a hosted server. Give it **full access** (Settings → AI chat → Access) and it's Claude Code as in your terminal: your files, commands, the web, your `CLAUDE.md`, skills and MCP servers, working in the folder the design is in. It asks in the chat before running commands or editing files, unless you tell it not to.
  - **Comments addressed to the AI**: comment on the canvas with `@ai tighten this spacing`; agents pick it up with `comments`, make the change and reply.
  - **You see what agents do**: their edits are highlighted, a pill over the canvas shows what each agent is working on, and **Undo AI** undoes an agent's whole task (or a chat turn) in one step without touching your edits. Write a **design brief** (`design.md`) and every agent follows it.
- **Prototypes and preview**: link layers to frames; preview frames in a real browser frame at device widths, where `@media` rules apply. On the canvas, a frame's `@media (max-width)` rules respond to the frame's own width.
- **Developer handoff**: the Code tab gives clean HTML with CSS classes, inline styles or **Tailwind CSS v4** classes (the design's tokens as `@theme`, so `var(--color-primary)` reads `bg-primary`); download a frame as an HTML page. Coding agents get the same through `export_code` and MCP resources (`forma://frames/<id>.html`).
- **Import**: capture a live web page into editable layers, with its tablet and phone layouts and its hover, pressed and focus looks (its web fonts are copied into the design, so they keep working), or import a Figma file (pages, auto layout, text, images, vectors, components).
- **Version history**: named versions and autosaves; restore any of them.
- **Plugins**: small web apps that extend the editor through a sandboxed API. Two come built in (contrast checker, placeholder content); see [docs/plugins.md](docs/plugins.md).
- **Hosting for teams (optional)**: `forma serve` adds accounts, shared files, share links, live cursors and selections, and a remote MCP endpoint with OAuth so claude.ai and ChatGPT can connect as connectors. See [docs/hosting.md](docs/hosting.md).

## Connecting agents

| Client                                   | How                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                              | `claude mcp add --transport http forma http://localhost:7777/mcp`                                                         |
| Codex, Cursor, other HTTP MCP clients    | Add `http://localhost:7777/mcp` as a Streamable HTTP server                                                               |
| Claude Desktop, other stdio-only clients | Command `npx`, args `["@freeeranger/forma", "mcp-stdio", "http://localhost:7777/mcp"]` (the Forma server must be running) |
| claude.ai, ChatGPT                       | Host it (`forma serve`), then add `https://<your-server>/mcp` as a custom connector and sign in                           |

### How agents work

The tools are a few big verbs over HTML, designed so an agent can design and iterate quickly and see what it did:

- **`draw`** creates from HTML with inline styles: whole screens (each top-level element is a frame) or layers inside or instead of one. Placeholders reuse what exists: `data-icon="lucide:star"` (icons), `data-instance="<id>"` (components), `data-copy`, `data-move`. Any Google font works by name; it's imported automatically.
- **`edit`** makes many changes to many layers in one call (styles, text, attributes, moves, visibility, component swaps), and `swap` re-brands colors, fonts or radii across a frame or the file. `at` sets styles for a breakpoint or state only (`at: { phone: { "flex-direction": "column" }, hover: { background: "#1d4ed8" } }`), and `render` with `at: "phone"` shows a frame at that width.
- **Every change answers with a picture and a design review**: text cut off or spilling out, layers outside the frame or their parent, overlapping text, low contrast, small text and click targets, broken images, fonts that don't load. `inspect` gives the same for any frame, with real layer sizes; `outline` and `search` find what's there.
- **Variations**: asked for options, `variations` copies a frame (or a layer) side by side as a set; the agent makes each one different, and the person compares them with a bar above the set and keeps one (it takes the original's place) or discards them. "Try 3 variations" in the right-click menu asks the chat for them.
- **Tasks**: calls carry `context` (what the person asked for) and `done`. The editor shows what the agent is working on, a task is one Undo AI step, and `show` brings the result into view.
- **Everything else**: the design brief, tokens with modes, components, pages, comments, photo/icon/font search, versions, export, web and Figma import, and a `guide` with topics (layout, typography, color, components, responsive…). Claude Code also gets prompts: `/mcp__forma__design_screen`, `/mcp__forma__review`, `/mcp__forma__responsive`.

`packages/server/scripts/eval-agent.ts` measures it: real Claude Code does realistic tasks (a landing page, a premium redesign, a mobile version, fixing a broken screen, componentizing, variations, dark mode, a re-brand) and the results are counted and reviewed.

Claude Desktop's `claude_desktop_config.json` (from a clone, use `"command": "node", "args": ["<clone>/packages/server/bin/forma.js", "mcp-stdio", …]` until the package is published):

```json
{ "mcpServers": { "forma": { "command": "npx", "args": ["@freeeranger/forma", "mcp-stdio", "http://localhost:7777/mcp"] } } }
```

## Editing

Selection works like Figma: a click selects the top-level layer, double-click goes one level deeper (or edits text), and Ctrl/Cmd-click selects the deepest layer. Drag layers in auto layout to reorder them, or into other containers to move them. Absolute layers and frames move freely with snapping.

Right-click a layer, a frame, a page or the empty canvas for what applies there (arrange, components, "Select layer" for what's under the pointer, "Move to page", "Copy as HTML", comments). Everything else is in the main menu behind the file name at the top of the left panel, and **Cmd/Ctrl+K** finds any command, page or frame by name. Press **?** for every shortcut. There's no top bar: the tools float at the bottom of the canvas, and comments, AI chat, preview, sharing and zoom sit at the top of the right panel. Side panels resize by dragging their edge and hide with **Cmd/Ctrl+\\** (the file name and those buttons then float over the canvas corners); sizes are remembered.

Working with the AI: start from the empty canvas's prompt (it goes to the chat), or open the chat with **Cmd/Ctrl+L**. To change one part, select it and click **Ask AI** under it (or right-click → Ask AI): the message box then shows that the AI will see your selection. Under each reply, what it did (**Made Landing**, **Changed CTA**) with **Show · Undo** lets you review or revert that turn; **Try again** on the latest reply undoes it and asks again, and a few follow-ups ("Make a mobile version", "Try 3 variations") are one click away. Paste, drop or attach images (screenshots, references) to a message. **New chat** keeps the last conversation under **Past chats** (the clock in the chat header). If Claude Code is installed and signed in, setting up the chat is one click: **Use Claude Code**. The design brief (in the Design tab when nothing is selected) is what steers the AI most: what it's for, the brand, the rules.

The AI chat opens as its own column next to the properties panel, so you can prompt and tweak side by side; when the canvas gets tight, the left panel collapses to a rail of icons whose tabs open as flyouts (View → Collapse left panel does it by hand). **Follow AI** (on by default; toggle it in the chat header, the pill over the canvas while an agent works, or the View menu) moves the view to whatever the AI is changing, on any page; move the view yourself and it pauses for a moment.

**Breakpoints and states**: the switch at the top of the Design tab picks what your edits change: **All sizes**, **Tablet** (1023px and narrower) or **Phone** (767px and narrower), and optionally a state (**Hover**, **Pressed**, **Focus**): Phone with Hover styles the hover look on phones only. While a breakpoint is picked, the frame you're working in is drawn at that width, and dragging and resizing on the canvas change that size only; a dot marks layers that have styles there, and **Reset** clears them. A layer can show in a different order on phones (Order, in its Auto layout item or Grid cell section).

**Vectors**: draw with the pen (**P**): click for corner points, drag for smooth ones, click the first point to close, Esc or Enter to finish. Double-click a vector (or press Enter) to edit its points: drag points and handles (Alt breaks a smooth pair, Shift keeps 45°), click a segment to add a point, drag a segment to bend it, double-click a point to switch corner/smooth, Delete removes points. With one point selected, its X and Y are in the Design tab. Polygons and stars keep their sides and points editable until you edit their points.

**Shape tools**: select two or more shapes and pick an operation from the boolean button in the toolbar (hover to preview it), the right-click menu or Alt+Shift+U / S / I / E. The result is a group: double-click to move or edit the shapes inside, switch the operation in the Design tab, resize it to scale them, Cmd+E to flatten it to one vector. Shift+M starts the shape builder on the selected shapes: click or drag across regions to merge them, hold Alt to delete them, Esc or Enter when done. Cmd+Alt+M uses the bottom layer as a mask for the layers above it. The Shape section of the Design tab sets a corner radius (or, while editing points, a selected point's radius), an offset and simplify: they're live, so the points you drew stay as they were.

The minimap (bottom right; View menu to hide it) shows every frame on the page and where you are: click or drag on it to move, click a frame to zoom to it. It fades away while everything is already in view. Code shows syntax-highlighted everywhere: the Code tab, CSS and attribute fields, tokens.css and chat replies.

The editor works from the keyboard too: Tab moves between layers on the canvas, the Layers panel is an arrow-key tree (F2 renames), menus and tabs follow the usual arrow-key patterns, and Shift+F10 opens the right-click menu for the selection.

| Keys                                                      | Action                                                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| V · H · F · R · O · L · Shift+L · P · T · C · Shift+Cmd+K | Move · Hand · Frame · Rectangle · Ellipse · Line · Arrow · Pen · Text · Comment · Image |
| Space-drag, wheel, Cmd+wheel                              | Pan, scroll, zoom                                                                       |
| Shift+0 · Shift+1 · Shift+2 · Cmd+= / −                   | Zoom to 100% · fit all · fit selection · zoom in / out                                  |
| Enter · Shift+Enter or Esc · Cmd+A                        | Select children (or edit text, or a vector's points) · select parent · select all       |
| Cmd+C / X / V · Cmd+D · Delete                            | Clipboard (HTML) · duplicate · delete                                                   |
| Cmd+G · Shift+Cmd+G · Shift+A                             | Group · ungroup · add auto layout                                                       |
| Cmd+Alt+K · Cmd+Alt+B                                     | Create component · detach instance                                                      |
| Alt+Shift+U / S / I / E · Cmd+E · Cmd+Alt+O               | Union · subtract · intersect · exclude · flatten · outline stroke                       |
| Shift+M · Cmd+Alt+M                                       | Shape builder · use as mask                                                             |
| Arrows (Shift ×10) · Cmd+[ / ]                            | Nudge · move back / forward                                                             |
| Shift+H · Shift+Cmd+L · Shift+G                           | Hide · lock · show or hide layout guides                                                |
| Cmd+Alt+[ / ] · F2                                        | Send to back / bring to front · rename                                                  |
| Cmd+K · ? · Cmd+\\                                        | Quick actions · all shortcuts · hide or show panels                                     |
| Cmd+Alt+Enter · Cmd+L                                     | Preview · AI chat (opens it at the message box)                                         |
| Cmd+Z · Shift+Cmd+Z                                       | Undo · redo (only your own edits; use **Undo AI** for the agent's)                      |
| Shift (resizing) · Ctrl/Cmd (dragging) · Alt (hovering)   | Keep aspect ratio · no snapping · measure distances                                     |
| Shift+Enter (editing text)                                | New paragraph                                                                           |

Drag a number field's label to scrub its value. Images you paste, drop or upload are saved into the design's `assets/` folder.

## How it works

```
┌─ Editor (React) ─────────────────────────────────────────────────┐
│ Pages/Layers/Assets/Variables │ Canvas (shadow roots) │ Design/Proto/Code │ Chat │
└──────────────────────────────┬───────────────────────────────────┘
                               │ Yjs updates + presence (WebSocket)
┌─ Server (one per machine, or hosted) ─┴──────────────────────────┐
│ Yjs doc ◄── tools (MCP endpoint, built-in chat, imports)         │
│   │  └── component sync, agent history, versions                 │
│   └── save / watch ──► my-app.forma/ (plain HTML files)         │
│ render tool: headless Chromium, same shadow-DOM setup             │
└──────────────────────────────────────────────────────────────────┘
```

- **One document, many editors.** Your edits, agent edits, plugin edits and file changes on disk all go through the same operations (`packages/core`) on one Yjs doc, so everything is live and undo is per author.
- **HTML is the format.** Each frame is HTML with inline styles. Flexbox is auto layout, `position:absolute` is free placement (constraints are `left`/`right`/`calc(50% …)`/`%`), CSS variables are tokens, `data-component` / `data-instance` are components, `data-style-tablet` / `-phone` / `-hover` / `-active` / `-focus` (and both together, `-phone-hover`) hold breakpoint and state styles, and lines and vectors are a box with an SVG inside (`data-shape`). Parsing sanitizes: no scripts, no event handlers.
- **Shadow DOM per frame.** Frame CSS can't leak into the editor or other frames. Tokens and web fonts live at page level.
- **The agent can see.** `render` screenshots a frame with the same CSS the editor uses, so agents can check and fix their work.

### Files on disk

```
my-app.forma/
  forma.json         pages, frame order and canvas positions
  tokens.css         design tokens (CSS variables), available in every frame
  comments.json      canvas comments
  frames/home.html   one clean HTML file per frame
  assets/            images, referenced as ../assets/<hash>.png
  plugins/           the design's own plugins (optional)
  .history/          version history (gzipped snapshots)
  .forma-lock.json   while a server has it open (add it to .gitignore)
```

Designs from before the app was called Forma (`Name.design/` with `design.json`) open as they are and become `Name.forma/` with `forma.json`.

Commit it, diff it, branch it. Edit a frame file in your text editor (or let a coding agent do it) and the canvas updates: only what changed in the file is merged in, so edits people are making in the editor at the same time are kept. One server at a time per design: a second `forma` on the same folder refuses to start and points to the one that's running, because two servers would overwrite each other's changes. API keys are never stored in a design: they live in `~/.config/forma/settings.json` (owner-only permissions).

## Development

```sh
npm run dev        # server (auto-restart) + Vite editor at http://localhost:5173, using examples/demo.forma
npm run check      # lint, types, unit tests, build, end-to-end tests in Chromium (what CI runs)
npm run lint       # Biome (npm run fix applies safe fixes)
npm test           # unit tests (core + server)
npm run build      # editor + compiled server in packages/server/dist
npm run test:e2e   # end-to-end tests (Playwright Test, e2e/), each against its own fresh server
npm run test:e2e:browsers   # the cross-browser ones in Firefox and WebKit
npx tsx packages/server/scripts/eval-agent.ts <out-dir> [task …]   # real Claude Code on design tasks, measured (uses your plan)
```

## Packages

| Package                                         | What                                                                                                                                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`                                 | Document model, HTML ⇄ layers, edit operations, pages, tokens, components, comments, code export, Figma conversion, agent guide                                                                    |
| `packages/server` (`@freeeranger/forma` on npm) | CLI, file store and watcher, live sync and presence, tools, MCP server, built-in chat, renderer, URL capture, versions, plugins, hosted mode                                                       |
| `packages/editor`                               | The canvas editor and hosted dashboard (React + Vite): `app/` (shell, floating toolbar, main menu, shortcuts), `canvas/`, `panels/`, `state/` (store, doc sync, change topics), `commands/`, `ui/` |
| `packages/desktop`                              | The desktop app (Electron): one Forma server for every open design, a window per design, the start window, menus, recent designs, installers                                                       |
| `e2e`                                           | End-to-end tests (Playwright Test), each against a fresh Forma server                                                                                                                              |

See [ROADMAP.md](ROADMAP.md) for what's done. MIT licensed.
