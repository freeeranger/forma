# design: notes for coding agents

An HTML-based design canvas (like Figma) with an MCP server. Monorepo: `packages/core` (document model, shared by browser and server), `packages/server` (published as `designhtml`), `packages/editor` (React + Vite).

## Architecture rules

- Every change to a design goes through `packages/core` operations on the Yjs doc, in one `doc.transact(…, origin)`. Origins matter:
  - editor: `LOCAL` (per-person undo), server: `DISK` (file reloads, never saved back), `COMPONENTS` (instance sync), `RESTORE` (versions),
  - agents: an `AgentOrigin` instance (`server/src/agent.ts`) so edits are highlighted and land on the "Undo AI" stack.
- Tools live once in `server/src/tools.ts` and serve MCP, the built-in chat and imports. Add capabilities there, not in `mcp.ts`. The tool surface is a few big verbs (`draw`, `edit`) whose answers include a picture and the design review (`view.ts` + `inspector.ts`); prefer extending those over adding small tools, and keep answers short and actionable (ids, problems, next step). Agent guidance lives in `core/src/guide.ts` (short guide + topics). Measure changes with `scripts/eval-agent.ts`.
- Designs are plain files (`design.json` v2 with pages, `tokens.css`, `comments.json`, `frames/*.html`, `assets/`). Keep the format readable and diffable; never store secrets in a design folder.
- Components are plain attributes (`data-component`, `data-instance`, `data-ref`); `ComponentSync` (server-side only) propagates main changes to instances with a three-way merge. Variants are mains inside a `data-component-set` container with `data-variant="Size=Large"`; component properties are `data-prop-visible` / `data-prop-text` on the layers they drive (`core/src/variants.ts`).
- Breakpoint and state styles are attributes too: `data-style-tablet|phone|hover|active|focus` hold declarations over the inline style (`core/src/overrides.ts`); the canvas renders them as `!important` rules by `data-id`, exports as classes with `@media` / `:hover`. In the editor, style writes go through `styleTarget.ts` (`writeStyles` for the panel, `writeGeometry` for gestures), never `setStyles` directly.
- Lines and vectors are a box (`data-shape="line" | "vector" | "polygon" | "star"`) with an SVG inside; their paint is CSS on the box (`stroke`, `fill`). Path editing works in path units and `commit` (`editor/canvas/vector.ts`) renormalizes so the box hugs the path. Paragraphs in text are `<span data-p>` (made by `setText` from line breaks).
- Anything fetched for a person or agent goes through `server/src/net.ts` (`assertPublicUrl` / `fetchPublic`); hosted mode never allows private addresses.
- The "Claude Code" chat provider runs the person's own `claude` CLI and must never read, store or pass Claude credentials (Anthropic's terms allow the unmodified binary on the person's own login, not apps handling subscription credentials). Local mode only. Its MCP calls carry a per-turn header so they count as the chat turn.
- Sync safety: one server per design folder (`lock.ts`). Files changed on disk are merged three-way against what the store last wrote (`reloadFrame` with a base), never by replacing whole frames, and the store checks for such changes before each save. The editor never merges its doc into a restarted server's (new session): it reloads, and offers edits it couldn't send on the clipboard.
- Local mode only accepts localhost Host/Origin; hosted mode checks Origin on cookie-authenticated writes and uses bearer tokens for MCP.

## Style

Concise TypeScript (strict, ESM). Each module starts with a short doc comment saying what it is for; comments explain why, not what. UI copy is plain and short. The editor supports light and dark (`--of-*` tokens in `editor/src/styles/index.css`).

## Verify changes

```sh
npm run typecheck && npm test && npm run build
# end to end (fresh design dir per run; smoke first):
npx tsx packages/server/scripts/smoke.ts <port>
npx tsx packages/server/scripts/e2e-editor.ts <port> <design-dir> <out-dir>
npx tsx packages/server/scripts/e2e-features.ts <port> <design-dir> <out-dir>
npx tsx packages/server/scripts/e2e-ui.ts <port> <design-dir> <out-dir>      # fresh design, no smoke needed
npx tsx packages/server/scripts/a11y.ts <port> <design-dir> <out-dir>        # fails on serious axe violations
npx tsx packages/server/scripts/e2e-details.ts <port> <design-dir> <out-dir>  # minimap, tooltips, highlighting, smooth scroll
npx tsx packages/server/scripts/e2e-layout.ts <port> <design-dir> <out-dir>   # chat + properties together, left rail, Follow AI
npx tsx packages/server/scripts/e2e-canvas.ts <port> <design-dir> <out-dir>   # fresh design: align/distribute, export (PNG/JPG/PDF)
npx tsx packages/server/scripts/e2e-claude-code.ts <port> <scratch> <out>   # starts its own servers, fake `claude`
npx tsx packages/server/scripts/e2e-sync.ts <port> <scratch> <out>          # starts and restarts its own server
npx tsx packages/server/scripts/e2e-agents.ts <port> <design-dir> <out-dir>  # fresh design; server with DESIGN_CONFIG_DIR
npx tsx packages/server/scripts/e2e-components.ts <port> <design-dir> <out-dir>  # fresh design: variants and component properties
npx tsx packages/server/scripts/e2e-variations.ts <port> <design-dir> <out-dir>  # fresh design: options side by side, compare bar, keep / discard
npx tsx packages/server/scripts/e2e-hosted.ts <port> <data-dir> <out-dir>
npx tsx packages/server/scripts/e2e-responsive.ts <port> <design-dir> <out-dir>  # constraints, min/max, grid, breakpoints, states
npx tsx packages/server/scripts/e2e-shapes.ts <port> <design-dir> <out-dir>      # ellipse/line/arrow, fill editor, blend modes
npx tsx packages/server/scripts/e2e-vector.ts <port> <design-dir> <out-dir>      # pen, point editing, polygons, stars
npx tsx packages/server/scripts/e2e-elements.ts <port> <design-dir> <out-dir>    # form controls, video, sticky, overflow, order, guides, paragraphs
npx tsx packages/server/scripts/e2e-capture.ts <port> <scratch> <out>     # starts its own server + fixture site (port+1): capture copies fonts
npx tsx packages/server/scripts/perf-large.ts <port> <scratch> [out]      # not pass/fail e2e: timings on a generated 200-frame, 10k-layer design (gen-large.ts), generous budgets
```

Set `DESIGN_CONFIG_DIR` to a scratch folder when running servers for tests, so they don't touch `~/.config/design`. `DESIGN_EDITOR_DIST` serves another editor build (e.g. `vite build --outDir <dir>`), so parallel work doesn't fight over `packages/editor/dist`.
`BROWSER=firefox` or `BROWSER=webkit` (Safari's engine) runs e2e-ui, -editor, -details, -layout, -canvas, -components, -variations, -features, -responsive, -shapes, -vector and -elements in that engine instead of Chromium (`npx playwright install firefox webkit`).

## Editor UI conventions

- Styling is Tailwind v4 utilities (`cn()` from `@/lib/utils`) with the theme in `editor/src/styles/index.css`: theme colors only (`bg-background`, `text-muted-foreground`, `bg-primary`, `text-primary-text`, `bg-ai-soft`, …, never raw hex), the one radius scale in its header (xs 2 marks, sm 4 inner parts, md 6 controls, lg 8 floating surfaces, xl 12 dialogs and panels), and the type scale (`text-2xs` 11, `text-xs` 12 body). Focus: `focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring` (`outline-none`/`outline-hidden` alone would cancel the outline style). No new CSS files; plain CSS only for what utilities can't express (body gesture classes, keyframes, `hl-*`).
- Components are shadcn (style base-mira, on Base UI `@base-ui/react`) copied into `editor/src/ui/` (lowercase files: button, input, textarea, native-select, checkbox, popover, collapsible, badge, kbd, label, segmented); add more with `npx shadcn@latest add <name>` from `packages/editor` and keep them compact. Keep class names that tests or code select on (`.layer-row`, `.chat-msg`, …) as hooks next to the utilities.
- Commands live once in `editor/src/actions.ts` (label, shortcut, icon, when it applies). Menus, the right-click menu, quick actions and the shortcuts sheet read it; key handling is in `App.tsx`. Write shortcuts as `Mod+Shift+K` and show them with `formatKeys`.
- Give controls a `title`: `ui/Tooltip.tsx` shows it as the editor's own tooltip (a trailing "(Ctrl+K)" becomes a key cap), never the browser's. Show code with `Code` / `highlight` from `ui/highlight.tsx` (and `CodeEditor` for editable code), not plain `<code>`.
- The AI chat (`panels/chat/`, lazy-loaded) follows Vercel AI Elements patterns on our own store: replies render with Streamdown (`markdown.tsx`; code blocks use our `Code` highlighter), the transcript scrolls with use-stick-to-bottom, thinking and tool steps fold themselves away when done (`elements/`). Tool steps are named in plain words on the server (`server/src/chat/steps.ts`, the same for every provider; give a new tool a case there); what a turn changed and its follow-ups come from `panels/chat/turn.ts`.
- Use `ui/Menu.tsx` for menus, `ui/Tabs.tsx` for tabs, `dialogs/Dialog.tsx` for modals, and `confirmDialog` / `promptDialog` (`dialogs/ask.tsx`) instead of `confirm()` / `prompt()`. Toasts can carry one action: `notify(text, { label, run })`.
- Text colors must pass 4.5:1 in light and dark; use `--of-accent-text` (not `--of-accent`) for accent-colored text and `text-destructive-text` (not `text-destructive`) for red text. `a11y.ts` checks this. The render tool needs `npx playwright install chromium`.
