# design: notes for coding agents

An HTML-based design canvas (like Figma) with an MCP server. Monorepo: `packages/core` (document model, shared by browser and server), `packages/server` (published as `@freeeranger/forma`), `packages/editor` (React + Vite).

## Architecture rules

- Every change to a design goes through `packages/core` operations on the Yjs doc, in one `doc.transact(…, origin)`. Origins matter:
  - editor: `LOCAL` (per-person undo), server: `DISK` (file reloads, never saved back), `COMPONENTS` (instance sync), `RESTORE` (versions),
  - agents: an `AgentOrigin` instance (`server/src/agent.ts`) so edits are highlighted and land on the "Undo AI" stack.
- Tools live once in `server/src/tools/` (registry and call handling in `registry.ts`, one module per group) and serve MCP, the built-in chat and imports. Add capabilities there, not in `mcp.ts`. The tool surface is a few big verbs (`draw`, `edit`) whose answers include a picture and the design review (`view.ts` + `inspector.ts`); prefer extending those over adding small tools, and keep answers short and actionable (ids, problems, next step). Agent guidance lives in `core/src/guide.ts` (short guide + topics). Measure changes with `scripts/eval-agent.ts`.
- Designs are plain files (`forma.json` v2 with pages, `tokens.css`, `comments.json`, `frames/*.html`, `assets/`). Keep the format readable and diffable; never store secrets in a design folder.
- Components are plain attributes (`data-component`, `data-instance`, `data-ref`); `ComponentSync` (server-side only) propagates main changes to instances with a three-way merge. Variants are mains inside a `data-component-set` container with `data-variant="Size=Large"`; component properties are `data-prop-visible` / `data-prop-text` on the layers they drive (`core/src/variants.ts`).
- Breakpoint and state styles are attributes too: `data-style-tablet|phone|hover|active|focus` hold declarations over the inline style (`core/src/overrides.ts`); the canvas renders them as `!important` rules by `data-id`, exports as classes with `@media` / `:hover`. In the editor, style writes go through `state/styleTarget.ts` (`writeStyles` for the panel, `writeGeometry` for gestures), never `setStyles` directly.
- Lines and vectors are a box (`data-shape="line" | "vector" | "polygon" | "star"`) with an SVG inside; their paint is CSS on the box (`stroke`, `fill`). Path editing works in path units and `commit` (`editor/canvas/vector.ts`) renormalizes so the box hugs the path. Paragraphs in text are `<span data-p>` (made by `setText` from line breaks). Ids inside inline SVGs (clipPath, gradients, symbols…) are made unique whenever layers are added (`core/svgids.ts`, from `draw`, `pasteHTML`, `insertHTML`), with their `url(#…)` / `href` references.
- Shape geometry is `core/geometry/` (Skia PathOps through pathkit-wasm, loaded with `initGeometry`: `loadGeometry()` from `@forma/core/node` on the server and in tests, `editor/state/geometry.ts` in the browser; CSP needs `'wasm-unsafe-eval'`). Generated layers are recomputed by `watchGenerated(doc)` after every local transaction, in a nested transaction with the same origin (one undo step): a boolean group (`data-shape="boolean" data-op`, first child `<svg data-result>`, operands after it, hidden by RESET_CSS) hugs its result; vector modifiers (`data-radius`, `data-radii="si:ni=r,…"`, `data-offset`, `data-offset-join`, `data-simplify`) keep the drawn points in `data-source` and the output in `d` (`readVector`/`writeVector` handle it); a mask group (`data-mask`, first element child is the mask) gets a generated `clip-path` / `mask-image`. Text used as a shape needs `data-outline` + `data-outline-box` (glyphs from fontkit, measured where it's rendered: the editor, or the server's headless browser via `textoutline.ts`). `cleanReader` exports only the results.
- Anything fetched for a person or agent goes through `server/src/net.ts` (`assertPublicUrl` / `fetchPublic`); hosted mode never allows private addresses.
- The "Claude Code" chat provider runs the person's own `claude` CLI and must never read, store or pass Claude credentials (Anthropic's terms allow the unmodified binary on the person's own login, not apps handling subscription credentials). Local mode only. Its MCP calls carry a per-turn header so they count as the chat turn.
- Sync safety: one server per design folder (`lock.ts`). Files changed on disk are merged three-way against what the store last wrote (`reloadFrame` with a base), never by replacing whole frames, and the store checks for such changes before each save. The editor never merges its doc into a restarted server's (new session): it reloads, and offers edits it couldn't send on the clipboard.
- Local mode only accepts localhost Host/Origin; hosted mode checks Origin on cookie-authenticated writes and uses bearer tokens for MCP.

## Style

Concise TypeScript (strict, ESM). Each module starts with a short doc comment saying what it is for; comments explain why, not what. UI copy is plain and short. The editor supports light and dark (`--of-*` tokens in `editor/src/styles/index.css`).

## Verify changes

```sh
npm run check          # all of it: lint, types, unit tests, build, end-to-end in Chromium
npm run lint           # Biome: lint + format check (`npm run fix` applies safe fixes, `npm run format` formats)
npm run typecheck      # every package, plus e2e/
npm test               # unit tests (node:test) in core and server
npm run build          # the editor and the compiled server (end-to-end tests run against it)
npm run test:e2e       # Playwright Test, e2e/*.spec.ts, Chromium (`npx playwright test e2e/vector.spec.ts` for one)
npm run test:e2e:browsers  # the @browsers specs in Firefox and WebKit
```

End-to-end specs live in `e2e/`, one scenario per file, each against its own fresh server (fixtures in
`e2e/support/`: `server`, `mcp`/`call`, `editor`, and `check` / `eventually` / `settle`). Wait with
`settle(page)` (the editor and server agree, the view stopped moving: `window.__formaSettled`) or
`eventually`, never with sleeps; reads like `count()` or `allTextContents()` don't wait by themselves.
Servers in tests always get a fake `claude` (`e2e/fixtures/fake-claude.mjs`) and their own config folder.
CI (`.github/workflows/ci.yml`) runs the same on every push and pull request.
Not pass/fail: `packages/server/scripts/perf-large.ts` (timings on a generated 10k-layer design) and
`scripts/eval-agent.ts` (real Claude Code on design tasks; it uses the person's plan, so run it deliberately).

## Editor UI conventions

- Styling is Tailwind v4 utilities (`cn()` from `@/lib/utils`) with the theme in `editor/src/styles/index.css`: theme colors only (`bg-background`, `text-muted-foreground`, `bg-primary`, `text-primary-text`, `bg-ai-soft`, …, never raw hex), the one radius scale in its header (xs 2 marks, sm 4 inner parts, md 6 controls, lg 8 floating surfaces, xl 12 dialogs and panels), and the type scale (`text-2xs` 11, `text-xs` 12 body). Focus: `focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring` (`outline-none`/`outline-hidden` alone would cancel the outline style). `focus-visible:` is ours: it's off after a finger (`lib/touch.ts`), so write `keys:has-[…:focus-visible]:` where the pseudo-class is spelled out. No new CSS files; plain CSS only for what utilities can't express (body gesture classes, keyframes, `hl-*`).
- Components are shadcn (style base-mira, on Base UI `@base-ui/react`) copied into `editor/src/ui/` (lowercase files: button, input, textarea, native-select, checkbox, popover, collapsible, badge, kbd, label, segmented); add more with `npx shadcn@latest add <name>` from `packages/editor` and keep them compact. Keep class names that tests or code select on (`.layer-row`, `.chat-msg`, …) as hooks next to the utilities.
- Commands live once in `editor/src/actions.ts` (label, shortcut, icon, when it applies). Menus, the right-click menu, quick actions and the shortcuts sheet read it; key handling is in `App.tsx`. Write shortcuts as `Mod+Shift+K` and show them with `formatKeys`.
- Give controls a `title`: `ui/Tooltip.tsx` shows it as the editor's own tooltip (a trailing "(Ctrl+K)" becomes a key cap; none on a phone), never the browser's. Show code with `Code` / `highlight` from `ui/highlight.tsx` (and `CodeEditor` for editable code), not plain `<code>`.
- The AI chat (`panels/chat/`, lazy-loaded) follows Vercel AI Elements patterns on our own store: replies render with Streamdown (`markdown.tsx`; code blocks use our `Code` highlighter), the transcript scrolls with use-stick-to-bottom, thinking and tool steps fold themselves away when done (`elements/`). Tool steps are named in plain words on the server (`server/src/chat/steps.ts`, the same for every provider; give a new tool a case there); what a turn changed and its follow-ups come from `panels/chat/turn.ts`. A turn sent with layers selected is scoped to them (`server/src/chat/scope.ts`): the message carries the selection's HTML and the rule, reviews report problems there only, and writes that touch the person's existing layers outside it come back with a note (what the turn adds itself never counts).
- Use `ui/Menu.tsx` for menus, `ui/Tabs.tsx` for tabs, `dialogs/Dialog.tsx` for modals, and `confirmDialog` / `promptDialog` (`dialogs/ask.tsx`) instead of `confirm()` / `prompt()`. Toasts can carry one action: `notify(text, { label, run })`.
- Text colors must pass 4.5:1 in light and dark; use `--of-accent-text` (not `--of-accent`) for accent-colored text and `text-destructive-text` (not `text-destructive`) for red text. `a11y.ts` checks this. The render tool needs `npx playwright install chromium`.
