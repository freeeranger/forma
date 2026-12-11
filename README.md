# design

An open-source, local-first design canvas, like Figma, built on HTML. Design by hand, or let an AI agent design through MCP **using your own AI subscription**: Claude Code, Claude Desktop, claude.ai, ChatGPT, Codex, Cursor or any MCP client. Or use the built-in chat with your own API key.

## Quick start

```sh
npm install
npx playwright install chromium   # once: powers the render tool agents use to see their work
npm start -- my-app.design        # builds, then opens (or creates) the design folder
```

The package is ready for npm as `designhtml` (`npm publish -w designhtml`); once published, `npx designhtml my-app.design` does the same without a clone.

Open http://localhost:7777, then connect your agent:

```sh
claude mcp add --transport http design http://localhost:7777/mcp
```

Ask it to design something ("design a pricing page for a note-taking app") and watch the frames appear. Then change anything by hand. The agent sees what you've selected (`get_selection`), so "make this bolder" works.

## What's in it

- **Canvas editing that feels like Figma**: frames, auto layout (flexbox), absolute layers, smart guides, snapping, multi-select, drag to reorder and reparent, inline text editing, a full properties panel, copy/paste as HTML, undo.
- **Pages**: group frames into pages; each page keeps its own view.
- **Variables**: design tokens (colors, spacing, radii, type scale, shadows) in `tokens.css`, edited in the Variables panel. Renaming a variable updates every layer that uses it.
- **Components and instances**: make any layer a component, drop instances from the Assets panel. Changing the main updates every instance; edits inside an instance are overrides that survive. Reset or detach instances.
- **Assets**: components, 200,000+ open-source icons (Iconify), and the design's images folder.
- **AI, your way**:
  - Any MCP client edits the canvas live (38 tools: outline, read, create, style, components, tokens, comments, icons, render…).
  - The **built-in chat** uses your own key: Anthropic, OpenAI, OpenRouter or a local model (Ollama, LM Studio).
  - **Comments addressed to the AI**: comment on the canvas with `@ai tighten this spacing`; agents pick it up with `get_comments`, make the change and reply.
  - **AI edits are highlighted**, and **Undo AI** undoes the agent's last change (a whole chat turn is one step) without touching yours.
- **Prototypes and preview**: link layers to frames; preview frames in a real browser frame at device widths, where `@media` rules apply. On the canvas, a frame's `@media (max-width)` rules respond to the frame's own width.
- **Developer handoff**: the Code tab gives clean HTML with inline styles or with CSS classes; download a frame as an HTML page. Coding agents get the same through `export_code` and MCP resources (`design://frames/<id>.html`).
- **Import**: capture a live web page into editable layers, or import a Figma file (pages, auto layout, text, images, vectors, components).
- **Version history**: named versions and autosaves; restore any of them.
- **Plugins**: small web apps that extend the editor through a sandboxed API. Two come built in (contrast checker, placeholder content); see [docs/plugins.md](docs/plugins.md).
- **Hosting for teams (optional)**: `design serve` adds accounts, shared files, share links, live cursors and selections, and a remote MCP endpoint with OAuth so claude.ai and ChatGPT can connect as connectors. See [docs/hosting.md](docs/hosting.md).

## Connecting agents

| Client | How |
|---|---|
| Claude Code | `claude mcp add --transport http design http://localhost:7777/mcp` |
| Codex, Cursor, other HTTP MCP clients | Add `http://localhost:7777/mcp` as a Streamable HTTP server |
| Claude Desktop, other stdio-only clients | Command `npx`, args `["designhtml", "mcp-stdio", "http://localhost:7777/mcp"]` (the design server must be running) |
| claude.ai, ChatGPT | Host it (`design serve`), then add `https://<your-server>/mcp` as a custom connector and sign in |

Claude Desktop's `claude_desktop_config.json` (from a clone, use `"command": "node", "args": ["<clone>/packages/server/bin/design.js", "mcp-stdio", …]` until the package is published):

```json
{ "mcpServers": { "design": { "command": "npx", "args": ["designhtml", "mcp-stdio", "http://localhost:7777/mcp"] } } }
```

## Editing

Selection works like Figma: a click selects the top-level layer, double-click goes one level deeper (or edits text), and Ctrl/Cmd-click selects the deepest layer. Drag layers in auto layout to reorder them, or into other containers to move them. Absolute layers and frames move freely with snapping.

Right-click a layer, a frame, a page or the empty canvas for what applies there (arrange, components, "Select layer" for what's under the pointer, "Move to page", "Copy as HTML", comments). Everything else is in the main menu behind the file name, and **Cmd/Ctrl+K** finds any command, page or frame by name. Press **?** for every shortcut. Side panels resize by dragging their edge and hide with **Cmd/Ctrl+\\**; sizes are remembered.

The editor works from the keyboard too: Tab moves between layers on the canvas, the Layers panel is an arrow-key tree (F2 renames), menus and tabs follow the usual arrow-key patterns, and Shift+F10 opens the right-click menu for the selection.

| Keys | Action |
|---|---|
| V · H · F · R · T · C · Shift+Cmd+K | Move · Hand · Frame · Rectangle · Text · Comment · Image |
| Space-drag, wheel, Cmd+wheel | Pan, scroll, zoom |
| Shift+0 · Shift+1 · Shift+2 · Cmd+= / − | Zoom to 100% · fit all · fit selection · zoom in / out |
| Enter · Shift+Enter or Esc · Cmd+A | Select children (or edit text) · select parent · select all |
| Cmd+C / X / V · Cmd+D · Delete | Clipboard (HTML) · duplicate · delete |
| Cmd+G · Shift+Cmd+G · Shift+A | Group · ungroup · add auto layout |
| Cmd+Alt+K · Cmd+Alt+B | Create component · detach instance |
| Arrows (Shift ×10) · Cmd+[ / ] | Nudge · move back / forward |
| Shift+H · Shift+Cmd+L | Hide · lock |
| Cmd+Alt+[ / ] · F2 | Send to back / bring to front · rename |
| Cmd+K · ? · Cmd+\\ | Quick actions · all shortcuts · hide or show panels |
| Cmd+Alt+Enter | Preview |
| Cmd+Z · Shift+Cmd+Z | Undo · redo (only your own edits; use **Undo AI** for the agent's) |
| Shift (resizing) · Ctrl/Cmd (dragging) · Alt (hovering) | Keep aspect ratio · no snapping · measure distances |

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
│   └── save / watch ──► my-app.design/ (plain HTML files)         │
│ render tool: headless Chromium, same shadow-DOM setup             │
└──────────────────────────────────────────────────────────────────┘
```

- **One document, many editors.** Your edits, agent edits, plugin edits and file changes on disk all go through the same operations (`packages/core`) on one Yjs doc, so everything is live and undo is per author.
- **HTML is the format.** Each frame is HTML with inline styles. Flexbox is auto layout, `position:absolute` is free placement, CSS variables are tokens, `data-component` / `data-instance` are components. Parsing sanitizes: no scripts, no event handlers.
- **Shadow DOM per frame.** Frame CSS can't leak into the editor or other frames. Tokens and web fonts live at page level.
- **The agent can see.** `render` screenshots a frame with the same CSS the editor uses, so agents can check and fix their work.

### Files on disk

```
my-app.design/
  design.json        pages, frame order and canvas positions
  tokens.css         design tokens (CSS variables), available in every frame
  comments.json      canvas comments
  frames/home.html   one clean HTML file per frame
  assets/            images, referenced as ../assets/<hash>.png
  plugins/           the design's own plugins (optional)
  .history/          version history (gzipped snapshots)
```

Commit it, diff it, branch it. Edit a frame file in your text editor and the canvas updates. API keys are never stored in a design: they live in `~/.config/design/settings.json` (owner-only permissions).

## Development

```sh
npm run dev        # server (auto-restart) + Vite editor at http://localhost:5173, using examples/demo.design
npm test           # unit tests (core + server)
npm run typecheck
npm run build      # editor + compiled server in packages/server/dist

# End-to-end, against a server on a fresh design (smoke first):
npx tsx packages/server/scripts/smoke.ts 7777
npx tsx packages/server/scripts/e2e-editor.ts 7777 <design-dir> <out-dir>     # canvas editing
npx tsx packages/server/scripts/e2e-features.ts 7777 <design-dir> <out-dir>   # pages, variables, components, comments, chat, preview, versions, plugins
npx tsx packages/server/scripts/e2e-ui.ts 7777 <design-dir> <out-dir>         # menus, right-click, panels, shortcuts, quick actions, keyboard use
npx tsx packages/server/scripts/a11y.ts 7777 <design-dir> <out-dir>           # axe-core audit of the editor chrome, light and dark
npx tsx packages/server/scripts/e2e-hosted.ts 7900 <data-dir> <out-dir>       # starts its own hosted server: accounts, sharing, dashboard, OAuth
npx tsx packages/server/scripts/capture-test.ts <out-dir>                    # URL capture fidelity
npx tsx packages/server/scripts/figma-test.ts                                # Figma import pipeline (mocked API)
```

## Packages

| Package | What |
|---|---|
| `packages/core` | Document model, HTML ⇄ layers, edit operations, pages, tokens, components, comments, code export, Figma conversion, agent guide |
| `packages/server` (`designhtml` on npm) | CLI, file store and watcher, live sync and presence, tools, MCP server, built-in chat, renderer, URL capture, versions, plugins, hosted mode |
| `packages/editor` | The canvas editor and hosted dashboard (React + Vite) |

See [ROADMAP.md](ROADMAP.md) for what's done. MIT licensed.
