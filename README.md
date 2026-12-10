# design

An open-source, local-first design canvas, like Figma, built on HTML. Design by hand, or let an AI agent design through MCP **using your own AI subscription**: Claude Code, Claude Desktop, Codex, Cursor or any MCP client.


## Quick start

```sh
npm install
npx playwright install chromium   # once: powers the render tool agents use to see their work
npm start -- my-app.design        # builds, then opens (or creates) the design folder
```

Not on npm yet. `npm pack -w @design/server` makes an installable package with a `design` command.

Open http://localhost:7777, then connect your agent:

```sh
claude mcp add --transport http design http://localhost:7777/mcp
```

Ask it to design something ("design a pricing page for a note-taking app") and watch the frames appear. Then change anything by hand. The agent sees what you've selected (`get_selection`), so "make this bolder" works.

## Editing

Selection works like Figma: a click selects the top-level layer, double-click goes one level deeper (or edits text), and Ctrl/Cmd-click selects the deepest layer. Drag layers in auto layout to reorder them, or into other containers to move them. Absolute layers and frames move freely with snapping.

| Keys | Action |
|---|---|
| V · H · F · R · T · Shift+Cmd+K | Move · Hand · Frame · Rectangle · Text · Image |
| Space-drag, wheel, Cmd+wheel | Pan, scroll, zoom |
| Shift+0 · Shift+1 · Shift+2 · Cmd+= / − | Zoom to 100% · fit all · fit selection · zoom in / out |
| Enter · Shift+Enter or Esc · Cmd+A | Select children (or edit text) · select parent · select all |
| Cmd+C / X / V · Cmd+D · Delete | Clipboard (HTML) · duplicate · delete |
| Cmd+G · Shift+Cmd+G · Shift+A | Group · ungroup · add auto layout |
| Arrows (Shift ×10) · Cmd+[ / ] | Nudge · move back / forward |
| Shift+H · Shift+Cmd+L | Hide · lock |
| Cmd+Z · Shift+Cmd+Z | Undo · redo (only your own edits, not the agent's) |
| Shift (resizing) · Ctrl/Cmd (dragging) · Alt (hovering) | Keep aspect ratio · no snapping · measure distances |

Drag a number field's label to scrub its value. Images you paste, drop or upload are saved into the design's `assets/` folder.

### Development

```sh
npm run dev        # server (auto-restart) + Vite editor at http://localhost:5173, using examples/demo.design
npm test           # core unit tests
npm run typecheck
npx tsx packages/server/scripts/smoke.ts 7777            # MCP end-to-end against a running server
npx tsx packages/server/scripts/e2e-editor.ts 7777 <design-dir> <out-dir>   # editor e2e (after smoke, on a fresh design)
npm run build      # editor + compiled server in packages/server/dist
```

Once `packages/server/dist` exists, `bin/design.js` runs the compiled server. `npm run dev` always runs the source.

## How it works

```
┌─ Editor (React) ──────────────────────────────────────────┐
│ Layers │ Canvas: frames in shadow roots + overlay │ Props  │
└────────────────────────┬──────────────────────────────────┘
                         │ Yjs updates + selection (WebSocket)
┌─ Local server ─────────┴──────────────────────────────────┐
│ Yjs doc  ◄── MCP endpoint (/mcp) ◄── your AI agent         │
│    │                                                      │
│    └── save / watch ──► my-app.design/ (plain HTML files) │
│ render tool: headless Chromium, same shadow-DOM setup     │
└───────────────────────────────────────────────────────────┘
```

- **One document, many editors.** Your edits, agent edits (MCP) and file changes on disk all go through the same operations (`packages/core/src/ops.ts`) on one Yjs doc, so everything is live and undo is per author.
- **HTML is the format.** Each frame is HTML with inline styles. Flexbox is auto layout, `position:absolute` is free placement, CSS variables are tokens. Parsing sanitizes: no scripts, no event handlers.
- **Shadow DOM per frame.** Frame CSS can't leak into the editor or other frames. Tokens and web fonts live at page level.
- **The agent can see.** `render` screenshots a frame with the same CSS the editor uses, so agents can check and fix their work.

### Files on disk

```
my-app.design/
  design.json        frame order and canvas positions
  tokens.css         CSS variables, available in every frame
  frames/home.html   one clean HTML file per frame
  assets/            images, referenced as ../assets/<hash>.png
```

Commit it, diff it, branch it. Edit a frame file in your text editor and the canvas updates.

### MCP tools

`get_outline`, `read_html`, `get_selection`, `create_frame`, `update_frame`, `insert_html`, `replace_node`, `set_styles`, `set_text`, `set_attributes`, `move_node`, `delete_nodes`, `render`, `get_tokens`, `set_tokens`. The agent guide sent on connect is in `packages/core/src/guide.ts`.

## Packages

| Package | What |
|---|---|
| `packages/core` | Document model, HTML ⇄ layers, edit operations, render CSS, agent guide |
| `packages/server` | CLI, file store and watcher, live sync, MCP server, renderer |
| `packages/editor` | The canvas editor (React + Vite) |

See [ROADMAP.md](ROADMAP.md) for phases. MIT licensed.
