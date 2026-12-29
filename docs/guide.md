# Using Forma

## Editing

A click selects the top-level layer, double-click goes one level deeper (or edits text), and Ctrl/Cmd-click selects the deepest layer. Drag layers in auto layout to reorder them, or into other containers to move them. Absolute layers and frames move freely with snapping.

Right-click a layer, a frame, a page or the empty canvas for what applies there (arrange, components, "Select layer" for what's under the pointer, "Move to page", "Copy as HTML", comments). Everything else is in the menus (on Linux and Windows, the menu bar and the design's name at the top; on a Mac and in a browser, the menu behind the design's name), and **Cmd/Ctrl+K** finds any command, page or frame by name. Press **?** for every shortcut. There's no top bar: the tools float at the bottom of the canvas, and comments, AI chat, preview, sharing and zoom sit at the top of the right panel. Side panels resize by dragging their edge and hide with **Cmd/Ctrl+\\** (the file name and those buttons then float over the canvas corners); sizes are remembered.

Working with the AI: start from the empty canvas's prompt (it goes to the chat), or open and close the chat with **Cmd/Ctrl+L**. To change one part, select it and click **Ask AI** under it (or right-click → Ask AI): the message box then shows that the AI will see your selection. Under each reply, what it did (**Made Landing**, **Changed CTA**) with **Show · Undo** lets you review or revert that turn; **Try again** on the latest reply undoes it and asks again, and a few follow-ups ("Make a mobile version", "Try 3 variations") are one click away. Paste, drop or attach images (screenshots, references) to a message. The model's name in the message box is where you switch to another one: it goes on with the chat, which marks where it took over, and the latest message can be tried with it. **New chat** keeps the last conversation under **Past chats** (the clock in the chat header), with anything you hadn't sent there yet. If Claude Code is installed and signed in, setting up the chat is one click: **Use Claude Code**. The design brief (the page icon in the chat header, or the design's menu) is what steers the AI most: what it's for, the brand, the rules.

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
| Cmd+Alt+Enter · Cmd+L                                     | Preview · open or close the AI chat                                                     |
| Cmd+Z · Shift+Cmd+Z                                       | Undo · redo (only your own edits; use **Undo AI** for the agent's)                      |
| Shift (resizing) · Ctrl/Cmd (dragging) · Alt (hovering)   | Keep aspect ratio · no snapping · measure distances                                     |
| Shift+Enter (editing text)                                | New paragraph                                                                           |

Drag a number field's label to scrub its value. Images you paste, drop or upload are saved into the design's `assets/` folder.

## Your design is a folder

```
my-app.forma/
  forma.json         pages, frame order and canvas positions
  tokens.css         design tokens (CSS variables), available in every frame
  comments.json      canvas comments
  frames/home.html   one clean HTML file per frame
  assets/            images, referenced as ../assets/<hash>.png
  plugins/           the design's own plugins (optional)
  .history/          version history (gzipped snapshots)
  .forma-lock.json   while Forma has it open (add it to .gitignore)
```

Designs from before the app was called Forma (`Name.design/` with `design.json`) open as they are and become `Name.forma/` with `forma.json`.

Commit it, diff it, branch it. Edit a frame file in your text editor (or let a coding agent do it) and the canvas updates: only what changed in the file is merged in, so edits people are making in the editor at the same time are kept. One server at a time per design: a second `forma` on the same folder refuses to start and points to the one that's running, because two servers would overwrite each other's changes. API keys are never stored in a design: they live in `~/.config/forma/settings.json` (owner-only permissions).
