# Roadmap

Local-first and open source. Each phase ends with something usable.

## Phase 0: Prove the AI loop ✅

An agent designs on the canvas, you watch it live, you edit by hand, and the agent sees your change.

- [x] Document model: HTML + inline CSS in a Yjs doc, with stable layer ids
- [x] Saved as plain files: `forma.json`, `tokens.css`, `frames/*.html` (git-friendly)
- [x] Edits on disk (git pull, text editor, coding agent) reload live
- [x] Local server: editor, live sync over WebSocket, MCP endpoint (Streamable HTTP)
- [x] MCP tools: outline, read, selection, create/update frame, insert/replace/move/delete, styles, text, attributes, render (PNG), tokens
- [x] Agent guide sent as MCP instructions
- [x] Canvas: pan/zoom, frames in shadow DOM, hover/selection overlay, layers panel, read-only inspector
- [x] Move frames and absolute layers, resize anything, delete, undo/redo (your edits only)
- [x] Web fonts via `@import`, design tokens as CSS variables

## Phase 1: Manual editing that feels like Figma ✅

- [x] Editable properties panel: auto layout (direction, wrap, gap, padding, 3×3 alignment, space between), size (fixed / hug / fill), position (in layout / absolute), fill, stroke, radius (per corner), typography (with one-click Google Fonts), effects (shadows, blurs), opacity, attributes, raw CSS
- [x] Multi-select (Shift-click) and marquee selection: our own, because Selecto can't see into frame shadow roots
- [x] Smart guides, snapping, size labels and Alt-to-measure spacing: our own overlay instead of Moveable, for the same reason
- [x] Figma selection rules: click selects the top-level layer, double-click goes deeper, Ctrl/Cmd-click selects the deepest layer
- [x] Drag to reorder inside auto layout, and drag layers into and out of containers, with an insertion line
- [x] Inline text editing (double-click, Enter, or the text tool)
- [x] Layers panel: drag and drop, rename, hide/lock, range select. Native drag and drop, not react-arborist
- [x] Copy/paste (as HTML, so pasting into other tools works too), duplicate, group/ungroup, auto layout wrap (Shift+A), arrow-key nudge, reorder (Ctrl+[ / ])
- [x] Tools: frame, rectangle, text, image (upload, paste or drop; saved to `assets/`)
- [x] Compiled build: `npm pack` produces a package that runs on plain Node (`forma my-app.forma`)
- [x] npm package name: `@freeeranger/forma` (`npm publish -w @freeeranger/forma`, then `npx @freeeranger/forma` works). README and LICENSE ship in the package

## Phase 2: Design systems and deeper AI ✅

- [x] Variables panel for tokens (colors, spacing, radii, type scale, shadows): in-place edits that keep the rest of `tokens.css` as written, rename-everywhere, usage counts, raw CSS mode. Tokens are a shared `Y.Text`, so edits merge live (`core/tokens.ts`, `editor/panels/VariablesPanel.tsx`)
- [x] Components and instances (with overrides): `data-component` / `data-instance` / `data-ref` in plain HTML; a three-way merge pushes main changes to instances and keeps overrides; nested instances; reset and detach (`core/components.ts`)
- [x] Icon search (Iconify) and an `assets/` folder for images: Assets panel with components, icons and images, click or drag to insert; `search_icons`, `insert_icon`, `list_assets`, `add_image` tools
- [x] Comments on the canvas addressed to the AI ("@ai tighten this spacing"): pins on frames, threads, resolve, comments panel; agents use `get_comments` / `reply_to_comment`, and "Ask AI" hands a thread to the built-in chat (`core/comments.ts`, `comments.json`)
- [x] Built-in chat panel using your own API key (Anthropic, OpenAI, OpenRouter, local models): same tools as MCP, streaming, thinking summaries, one undo step per turn; keys stay server-side (`server/chat/`)
- [x] Highlight AI edits; undo the agent's last change: changes carry an agent origin, editors highlight what an agent touched, and **Undo AI / Redo** works on a separate stack (`server/agent.ts`)
- [x] Pages within a file (`core/pages.ts`, `forma.json` v2, older designs migrate); stdio MCP bridge for clients that need it (`forma mcp-stdio`)

## Phase 3: Cloud and collaboration (optional hosting) ✅

- [x] Accounts and hosted files: `forma serve --data <dir>`, email/password accounts, files dashboard, members by email (`server/hosted/`)
- [x] Multiplayer: cursors and presence: live cursors, selections, pages and avatars; view-only enforcement on the server
- [x] Remote MCP with OAuth, so claude.ai and ChatGPT can connect as connectors: OAuth 2.1 with discovery, dynamic client registration, PKCE, consent, refresh rotation; account-level `/mcp` (works on your open file, can switch files) and per-file `/d/<id>/mcp`
- [x] Version history and share links: named versions and autosaves with restore (local and hosted, `.history/`); view and edit share links

## Phase 4: Things only an HTML canvas can do ✅

- [x] Responsive preview at real breakpoints (iframe), media/container queries: preview at device widths with real `@media`; on the canvas, fixed-width frames are CSS containers and their width-based `@media` rules run as container queries
- [x] Capture a URL into editable layers: headless Chromium, computed styles diffed against defaults, fonts, pseudo-elements, canvases; private networks blocked on hosted servers (`server/capture.ts`)
- [x] Figma import: REST API with a personal access token; pages, auto layout, constraints-free absolute layout, text runs, fills, gradients, images, effects, vectors as SVG, components and instances (`core/figma.ts`, `server/figma.ts`)
- [x] Prototype links between frames: `data-link` with transitions, arrows on the canvas, click-through in preview
- [x] Developer handoff: "copy as HTML/CSS" (inline or classes, tokens included), HTML download, and coding agents reading designs over MCP (`export_code`, `forma://frames/<id>.html` resources)
- [x] Plugin API: sandboxed iframe plugins with a postMessage API and SDK; per-design `plugins/` and two built-ins ([docs/plugins.md](docs/plugins.md))

## Phase 5: Pro editing and working with the AI ✅

- [x] The editor on Tailwind v4 and shadcn components (Base UI): one look for controls, themed tooltips and menus, a clean accessibility audit
- [x] AI flow: chat beside the properties panel, prompt-first empty canvas, Ask AI on the selection, Follow AI, per-turn changes with Show/Undo, retry, past chats, images, one-click Claude Code
- [x] Align and distribute, export (PNG, JPG, PDF), minimap, component variants and properties, AI variations with a compare bar
- [x] Layout as real CSS: constraints, min/max, aspect-ratio lock, rotation, padding per side, sticky, overflow scroll, CSS order, grid tracks and cells, layout guides (`editor/canvas/constraints.ts`, `editor/canvas/guides.ts`)
- [x] Breakpoints (Tablet, Phone) and states (hover, pressed, focus) as `data-style-*` overrides, drawn on the canvas and exported as `@media` / `:hover` rules (`core/overrides.ts`, `editor/styleTarget.ts`)
- [x] Shapes and vectors: ellipse, line, arrow, polygon, star, the pen, and point-by-point vector editing (`core/shapes.ts`, `core/vector.ts`, `editor/canvas/vector.ts`)
- [x] Fill editor (gradients with stops, image fills, several fills), blend modes, paragraph spacing, max lines
- [x] Form controls and video as real HTML elements (`editor/insert.ts`); videos upload and stream from `assets/`
- [x] Firefox and WebKit pass the editor's end-to-end suites; large designs stay smooth (virtualized layers, incremental saves)
- [x] Shape tools: live boolean groups with a hover preview, flatten, outline stroke, outline text (fontkit glyphs), divide, the shape builder, masks (alpha, vector, luminance), live corner radius (per point), offset and simplify; one `shape` tool for agents (`core/geometry/`, Skia PathOps via pathkit-wasm, path-bool, fit-curve)
- [x] A breakpoint and a state together (Phone · Hover, `data-style-phone-hover`), and URL capture that brings a page's tablet and phone layouts and its hover, pressed and focus looks as overrides (`server/capture.ts`: width passes, and states forced through the DevTools protocol)
- [x] Touch and pen on the canvas: pinch to zoom, one finger on empty canvas pans, long press for the menu, double tap to edit, bigger handles for fingers (`editor/canvas/touch.ts`)
- [x] No top bar: tools (the comment tool among them) float at the bottom of the canvas, the main menu and status head the left panel, people, Undo AI, preview, the AI toggle, share and zoom head the right panel, and agent status floats over the canvas; with a panel hidden, its header floats in the corner
- [x] The AI chat is a column of its own beside the Design panel, comment mode (C) puts the comments in the right panel in place of Design / Prototype / Code, and a quick ask under the selection (Mod+Enter) sends to the AI without opening it (`editor/canvas/QuickAsk.tsx`)
- [x] Free layers: text, shapes, lines and pictures right on the canvas, outside any frame (`data-free`)
- [x] Forma: the app's name and mark, all the way through: `.forma` folders with `forma.json`, the `forma` command, the `@freeeranger/forma` package and the `forma` MCP server; the desktop app has its own title bar, theme and interface scale, and the start window renames, duplicates and trashes designs
- [x] Phones: your own server for your devices (`forma serve --personal`), chats kept on the server so a reply goes on without you, a layout of the editor's own for phones (`editor/app/phone/`), and an Android app that updates itself (`packages/android`)

## Next

- Real-world checks: the chat against live provider keys, a real Figma file, claude.ai and Claude Desktop connectors, Firefox and Safari, and very large designs

- Publish `@freeeranger/forma` to npm (needs the maintainer's npm account)
- Instance swap as a component property
- Figma import onto the new model: constraints, editable vectors, breakpoints
- A real database backend for large hosted installs (the JSON store suits teams)
