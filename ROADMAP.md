# Roadmap

Local-first and open source. Each phase ends with something usable.

## Phase 0: Prove the AI loop ✅

An agent designs on the canvas, you watch it live, you edit by hand, and the agent sees your change.

- [x] Document model: HTML + inline CSS in a Yjs doc, with stable layer ids
- [x] Saved as plain files: `design.json`, `tokens.css`, `frames/*.html` (git-friendly)
- [x] Edits on disk (git pull, text editor, coding agent) reload live
- [x] Local server: editor, live sync over WebSocket, MCP endpoint (Streamable HTTP)
- [x] MCP tools: outline, read, selection, create/update frame, insert/replace/move/delete, styles, text, attributes, render (PNG), tokens
- [x] Agent guide sent as MCP instructions
- [x] Canvas: pan/zoom, frames in shadow DOM, hover/selection overlay, layers panel, read-only inspector
- [x] Move frames and absolute layers, resize anything, delete, undo/redo (your edits only)
- [x] Web fonts via `@import`, design tokens as CSS variables

## Phase 1: Manual editing that feels like Figma

- [x] Editable properties panel: auto layout (direction, wrap, gap, padding, 3×3 alignment, space between), size (fixed / hug / fill), position (in layout / absolute), fill, stroke, radius (per corner), typography (with one-click Google Fonts), effects (shadows, blurs), opacity, attributes, raw CSS
- [x] Multi-select (Shift-click) and marquee selection: our own, because Selecto can't see into frame shadow roots
- [x] Smart guides, snapping, size labels and Alt-to-measure spacing: our own overlay instead of Moveable, for the same reason
- [x] Figma selection rules: click selects the top-level layer, double-click goes deeper, Ctrl/Cmd-click selects the deepest layer
- [x] Drag to reorder inside auto layout, and drag layers into and out of containers, with an insertion line
- [x] Inline text editing (double-click, Enter, or the text tool)
- [x] Layers panel: drag and drop, rename, hide/lock, range select. Native drag and drop, not react-arborist
- [x] Copy/paste (as HTML, so pasting into other tools works too), duplicate, group/ungroup, auto layout wrap (Shift+A), arrow-key nudge, reorder (Ctrl+[ / ])
- [x] Tools: frame, rectangle, text, image (upload, paste or drop; saved to `assets/`)
- [x] Compiled build: `npm pack` produces a package that runs on plain Node (`design my-app.design`)
- [ ] Publish to npm: needs a package name (`design` is taken), then `npx <name>` works

## Phase 2: Design systems and deeper AI

- [ ] Variables panel for tokens (colors, spacing, radii, type scale)
- [ ] Components and instances (with overrides)
- [ ] Icon search (Iconify) and an `assets/` folder for images
- [ ] Comments on the canvas addressed to the AI ("@ai tighten this spacing")
- [ ] Built-in chat panel using your own API key (Anthropic, OpenAI, OpenRouter, local models)
- [ ] Highlight AI edits; undo the agent's last change
- [ ] Pages within a file; stdio MCP bridge for clients that need it

## Phase 3: Cloud and collaboration (optional hosting)

- [ ] Accounts and hosted files
- [ ] Multiplayer: cursors and presence (Yjs is already in place)
- [ ] Remote MCP with OAuth, so claude.ai and ChatGPT can connect as connectors
- [ ] Version history and share links

## Phase 4: Things only an HTML canvas can do

- [ ] Responsive preview at real breakpoints (iframe), media/container queries
- [ ] Capture a URL into editable layers
- [ ] Figma import
- [ ] Prototype links between frames
- [ ] Developer handoff: "copy as HTML/CSS", and coding agents reading designs over MCP
- [ ] Plugin API
