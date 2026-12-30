# Building Forma from source

## Run from source

```sh
npm install
npx playwright install chromium   # once: powers the render tool agents use to see their work
npm start -- my-app.forma        # builds, then opens (or creates) the design folder
```

The package is ready for npm as `@freeeranger/forma` (`npm publish -w @freeeranger/forma`); once published, `npx @freeeranger/forma my-app.forma` does the same without a clone.

Open http://localhost:7777, then connect your agent ([more clients](agents.md)):

```sh
claude mcp add --transport http forma http://localhost:7777/mcp
```

Ask it to design something ("design a pricing page for a note-taking app") and watch the frames appear. Then change anything by hand. The agent sees what you've selected (`get_selection`), so "make this bolder" works.

## Desktop app

```sh
npm run desktop        # build and run the app from source
npm run desktop:dist   # installers for this computer in packages/desktop/release/
```

Installers for every system, and the Android app, come from the **Desktop** workflow: run it from the Actions tab for test builds, or push a tag matching `packages/desktop/package.json` (e.g. `v0.3.2`) to publish a release. Every push to `main` that changes the apps publishes the `nightly` pre-release, versioned as the next patch (`0.3.3-nightly.<run>`), so it's always the latest build. Each release carries `forma-update.json` (its files with their sizes and SHA-512), which the apps' updaters read: `packages/desktop/src/updates.ts` and, on Android, `updates/Source.kt`.

## Android app

`packages/android` is a small Kotlin app around the editor that a server serves. It needs JDK 21 and the Android SDK (`ANDROID_HOME`, or `sdk.dir` in `packages/android/local.properties`).

```sh
npm run apk -w @forma/android           # a build to try, in packages/android/app/build/outputs/apk/debug
npm run test:unit -w @forma/android     # unit tests
npm run test:device -w @forma/android   # the release build on a connected phone or emulator, against a server it starts
npm run test:update -w @forma/android   # the app updating itself there, twice, from a stand-in for GitHub
```

An emulator started with `-camera-back imagefile:<png>` can scan a code too: pass the same file with `npm run test:device -w @forma/android -- --camera <png>`.

The editor and the app talk through `packages/editor/src/lib/app.ts` and `web/Bridge.kt`. The **Android** workflow runs all the tests on emulators and keeps the screenshots.

The app is published with the desktop app, under the same version, and updates itself from those releases; a build made anywhere else doesn't. The number Android compares counts the commits. Phones only take updates signed with Forma's key: GitHub has it as a secret that only `main` and release tags can use (the `android-signing` environment), and `scripts/release.mjs` refuses to publish anything signed with another. `signing.lineage` lets that key update the app from before 0.5.0, which had a different one.

## Commands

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

## Packages

| Package                                         | What                                                                                                                                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`                                 | Document model, HTML ⇄ layers, edit operations, pages, tokens, components, comments, code export, Figma conversion, agent guide                                                                    |
| `packages/server` (`@freeeranger/forma` on npm) | CLI, file store and watcher, live sync and presence, tools, MCP server, built-in chat, renderer, URL capture, versions, plugins, hosted mode                                                       |
| `packages/editor`                               | The canvas editor and hosted dashboard (React + Vite): `app/` (shell, floating toolbar, main menu, shortcuts), `canvas/`, `panels/`, `state/` (store, doc sync, change topics), `commands/`, `ui/` |
| `packages/desktop`                              | The desktop app (Electron): one Forma server for every open design, a window per design, the start window, menus, recent designs, installers                                                       |
| `packages/android`                              | The Android app (Kotlin): your server's editor in a web view, with scanning, notifications, sharing, dictation and its own updates                                                                 |
| `e2e`                                           | End-to-end tests (Playwright Test), each against a fresh Forma server                                                                                                                              |

See [ROADMAP.md](../ROADMAP.md) for what's done.
