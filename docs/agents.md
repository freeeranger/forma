# Connecting agents

Any MCP client can design in Forma: it sees the canvas, draws and edits layers, and checks its work with a picture after every change.

In the desktop app, each design has its own address, and it stays the same every time you open that design. Settings → Agents has one action per client (copy the command or config, or open Cursor or VS Code to add it) and shows which agents have connected. Each design gets its own server name, so adding a second design doesn't replace the first, e.g. `claude mcp add --transport http forma-landing http://localhost:7777/d/3f9a1c20b7e4/mcp`.

With the server from the command line (see [Building Forma from source](development.md)), the address is `http://localhost:7777/mcp`:

| Client                                   | How                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                              | `claude mcp add --transport http forma http://localhost:7777/mcp`                                                         |
| Codex                                    | `codex mcp add forma --url http://localhost:7777/mcp`                                                                     |
| Cursor, VS Code, other HTTP MCP clients  | Add `http://localhost:7777/mcp` as a Streamable HTTP server                                                               |
| Claude Desktop, other stdio-only clients | Command `npx`, args `["@freeeranger/forma", "mcp-stdio", "http://localhost:7777/mcp"]` (the Forma server must be running) |
| claude.ai, ChatGPT                       | Host it (`forma serve`), then add `https://<your-server>/mcp` as a custom connector and sign in                           |

Claude Desktop's `claude_desktop_config.json` (from a clone, use `"command": "node", "args": ["<clone>/packages/server/bin/forma.js", "mcp-stdio", …]` until the package is published):

```json
{ "mcpServers": { "forma": { "command": "npx", "args": ["@freeeranger/forma", "mcp-stdio", "http://localhost:7777/mcp"] } } }
```

## How agents work

The tools are a few big verbs over HTML, designed so an agent can design and iterate quickly and see what it did:

- **`draw`** creates from HTML with inline styles: whole screens (each top-level element is a frame) or layers inside or instead of one. Placeholders reuse what exists: `data-icon="lucide:star"` (icons), `data-instance="<id>"` (components), `data-copy`, `data-move`. Any Google font works by name; it's imported automatically.
- **`edit`** makes many changes to many layers in one call (styles, text, attributes, moves, visibility, component swaps), and `swap` re-brands colors, fonts or radii across a frame or the file. `at` sets styles for a breakpoint or state only (`at: { phone: { "flex-direction": "column" }, hover: { background: "#1d4ed8" } }`), and `render` with `at: "phone"` shows a frame at that width.
- **Every change answers with a picture and a design review**: text cut off or spilling out, layers outside the frame or their parent, overlapping text, low contrast, small text and click targets, broken images, fonts that don't load. `inspect` gives the same for any frame, with real layer sizes; `outline` and `search` find what's there.
- **Variations**: asked for options, `variations` copies a frame (or a layer) side by side as a set; the agent makes each one different, and the person compares them with a bar above the set and keeps one (it takes the original's place) or discards them. "Try 3 variations" in the right-click menu asks the chat for them.
- **Tasks**: calls carry `context` (what the person asked for) and `done`. The editor shows what the agent is working on, a task is one Undo AI step, and `show` brings the result into view.
- **Everything else**: the design brief, tokens with modes, components, pages, comments, photo/icon/font search, versions, export, web and Figma import, and a `guide` with topics (layout, typography, color, components, responsive…). Claude Code also gets prompts: `/mcp__forma__design_screen`, `/mcp__forma__review`, `/mcp__forma__responsive`.

`packages/server/scripts/eval-agent.ts` measures it: real Claude Code does realistic tasks (a landing page, a premium redesign, a mobile version, fixing a broken screen, componentizing, variations, dark mode, a re-brand) and the results are counted and reviewed.
