/**
 * What agents are told: a short guide sent when they connect (and used by the
 * built-in chat), and topics they read when they need more (the guide tool).
 */

export const AGENT_GUIDE = `This is a design canvas where every frame is real HTML and CSS. The person usually has it open and sees your changes live; they also edit by hand, so build on what's there.

## How to work
1. Orient with outline: pages, frames and layers with ids and real sizes, what the person has selected ("this", "the selected"), and whether there's a design brief. Read the brief (brief) and the tokens before styling anything. When the person has layers selected, that is what they're asking about: change those layers and what's inside them, not the rest of the frame or the design, unless they clearly ask for more.
2. Create with draw: a whole screen, or several sections, in one call. It's HTML with inline styles; each top-level element becomes a frame (data-name names it, style width sizes it), or with data-free a lone layer on the canvas (a note, an arrow), no frame. parent or replace draws inside a layer or instead of one.
3. Change with edit: many changes in one call (styles, text, attributes, names, moves, visibility, component swaps), plus swap to re-brand colors, fonts or radii everywhere at once. Don't redraw a frame to change part of it.
4. Every draw and edit answers with a picture and the problems it finds: text cut off or spilling out, overlaps, low contrast, tiny text or targets, broken images, fonts that don't load. Look at the picture, fix what's off, and stop when it's right. look: false skips the picture on quick intermediate steps (the problems still come back). render shows any layer up close; inspect reviews a whole frame. When you finish, the frames you changed are reviewed once more.
5. Give context on every call (one sentence: what the person asked for, the same for the whole task). It shows the person what you're doing and makes the task one "Undo AI" step. On your last change pass done: true (or call finish), then show the person the result with show.

## Essentials
- Lay out with flexbox or grid (display: flex, gap, padding); position: absolute only for things that float (badges, decorations, deliberate overlaps).
- Name meaningful layers with data-name ("Header", "Plan card"); names come back with their ids so you can edit them next.
- Use tokens (color: var(--color-primary)) for repeated colors, spacing, radii and type, and components for repeated UI (make_component, then <div data-instance="<id>"> in draw).
- Real content: real copy, photos (find_images, or any https image URL), icons as <span data-icon="lucide:arrow-right"></span> (find_icons). Any Google font works by name in font-family; it's imported for you (find_fonts lists them).
- No JavaScript: scripts, iframes and on* handlers are removed. Hover, pressed and focus looks are attributes: data-style-hover="background: #1d4ed8" (data-style-active, data-style-focus), or edit's at. Bigger states (open menu, error) are separate layers or frames.
- One frame can be responsive: data-style-tablet / data-style-phone hold the styles for 1023px / 767px and narrower (or edit's at: { phone: {…} }). guide responsive.
- Frame widths: 1440 desktop, 1280 laptop, 768 tablet, 390 phone. Leave out height for pages that scroll; set it for fixed screens (844 on a phone).
- Asked for options or variations ("give me 3 versions")? variations makes copies side by side as a set the person compares and keeps one of. Make each one genuinely different, then say how they differ (guide variations).
- Logos, icons, cut-out and combined shapes: live booleans, rounded corners, offsets, masks (shape tool, guide vectors).
- More: guide with a topic: html, layout, vectors, typography, color, imagery, components, tokens, responsive, prototypes, variations, review, handoff.`;

export const GUIDE_TOPICS: Record<string, string> = {
  html: `# Writing HTML for draw
- Inline styles (style="") are what the person edits in the properties panel: put design styles there. Use a <style> block only for what inline styles can't express: :hover, ::before, @keyframes, @media, nth-child.
- Base styles are already applied: box-sizing: border-box everywhere; h1–h6, p, figure, blockquote have no margins and headings inherit size and weight (set font-size and font-weight yourself); img and svg are display: block; buttons have no default background, border or padding; text is system-ui 16px/1.5 #0f172a unless you set it.
- Semantic tags: header, nav, main, section, article, aside, footer, h1–h6, p, a, button, ul/li, img, figure, form, label, input.
- data-name="…" names a layer in the layers panel. Name sections, cards and anything you'll edit again.
- Placeholders that draw resolves:
  - <span data-icon="lucide:check" style="width: 20px; color: #16a34a"></span>: an inline SVG icon (size from width/height/font-size or data-size; it uses currentColor).
  - <div data-instance="<component id>" style="flex: 1"></div>: an instance of a component (the style places it).
  - <div data-copy="<layer id>"></div>: a copy of an existing layer (a component becomes an instance).
  - <div data-move="<layer id>"></div>: moves an existing layer here. Wrap layers in a new container by drawing the container with data-move children.
- read returns a layer's HTML with data-id attributes (layer ids). When you replace a layer, keep data-id on parts you keep, so their ids survive.
- data-style-<breakpoint or state>="css declarations": styles that apply only at a size or in a state, over the inline style. Breakpoints: tablet (≤1023px), phone (≤767px). States: hover, active (pressed), focus (keyboard focus). A state at a size joins them: data-style-phone-hover is the hover look on phones. They become real @media and :hover rules in preview and export, and the person edits them with the Design tab's size and state switch. Example: <a style="background: #2563eb; color: #fff" data-style-hover="background: #1d4ed8">.
- Shapes are plain CSS: an ellipse is a box with border-radius: 50%; a divider is a 1px-tall box with a background (or <hr>).
- Vector shapes the person can edit point by point (logos, blobs, illustrations): <div data-shape="vector" style="width: 120px; height: 80px; fill: #7c3aed; stroke: #1e1e1e; stroke-width: 0px"><svg viewBox="0 0 120 80" preserveAspectRatio="none" style="display: block; width: 100%; height: 100%; overflow: visible"><path d="M0 80 C30 0 90 0 120 80 Z" vector-effect="non-scaling-stroke"></path></svg></div>. Paint is CSS on the box (fill, stroke, stroke-width). Plain inline <svg> works too but is edited as a whole.
- Illustrations as inline <svg> (several parts, gradients, clipping): let SVG do the geometry instead of computing coordinates.
  - data-name on the parts you'll change (<path data-name="Left strip">, <g data-name="Peeler">): they come back with ids by name, not as an anonymous "path".
  - <defs><symbol id="mango" viewBox="…">…</symbol></defs> once per frame, then <use href="#mango" x y width height> for each copy (scaled, moved, transform="rotate(…)").
  - Arrows: <marker id="arrow" orient="auto-start-reverse" …> and marker-end="url(#arrow)" on the line or path: the head follows the line's angle.
  - Part of a shape (only the top of a fruit, a strip cut at a wavy edge): clip it with <clipPath> or <mask> holding the edge, instead of working out where curves cross.
  - Ids inside SVGs (clipPath, gradients, symbols, markers) are made unique when layers are drawn, copied (data-copy) or duplicated: the result says what was renamed. outline shows each id="…" and what uses #…; search attr: { name: "id", value } and references: "<id>" find them.
- Forms are real controls, styled inline: <label> with <input type="email" placeholder="…">, <textarea>, <select> with <option>s, checkbox and radio inputs (accent-color), <input type="range">, <button>. Video: <video src="…" poster="…" controls muted playsinline style="object-fit: cover">.
- Text: a line break in text (edit text with \n) makes paragraphs; --paragraph-spacing: 12px on the text layer spaces them. Clamp long text to N lines with display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden.
- Sticky headers: position: sticky; top: 0 (with a background and z-index); scrolling areas: overflow: hidden auto on a box with a fixed height. Both work in preview.
- Removed for safety: <script>, iframes, on* attributes, javascript: URLs.`,

  layout: `# Layout
- Flexbox is the canvas's auto layout: display: flex; flex-direction: column; gap: 24px; padding: 48px 64px; align-items / justify-content. Nest flex containers for rows inside columns.
- Fill vs hug: flex: 1 (or width: 100%) fills the space; no width hugs the content. Use max-width (e.g. 720px) to keep text measures readable.
- Grid for card grids and galleries: display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px.
- position: absolute (inside a position: relative parent) only for things that float: badges, decorative shapes, overlapping media. Pin it the way it should move when the parent resizes; the person sees these as constraints: left/top (default), right/bottom (pinned to that side), left + right without width (stretches), left: calc(50% + Npx) (stays centered), left/width in % (scales).
- Grid cells: a child spans with grid-column: span 2 (or "2 / span 2" to start in column 2); grid-template-rows for fixed rows; row-gap and column-gap separately.
- min-width / max-width / min-height / max-height bound fill and hug sizes; aspect-ratio: 16 / 9 with no height keeps the shape as the width changes.
- order on a flex or grid child changes where it shows without moving the layer: mostly at a breakpoint (data-style-phone="order: -1" puts the picture first on phones).
- Spacing: pick a scale (4, 8, 12, 16, 24, 32, 48, 64, 96, 128) and use it consistently; group related things tighter than unrelated ones. Generous outer padding reads as premium.
- Frames: width is the device width; frames without a height grow with their content.
- Pictures and the outline show real sizes: use them to check alignment and rhythm.`,

  vectors: `# Vector shapes, booleans and masks
- Shapes to combine are ordinary layers placed with position: absolute: boxes (border-radius, 50% for an ellipse), lines, vectors (data-shape="vector" with an svg path), polygons, stars, even text (it counts as its glyphs).
- Boolean groups are live: shape { action: "union" | "subtract" | "intersect" | "exclude", ids } wraps layers that share a parent; the bottom one (first in the layers panel order) is the base. The shapes stay inside, editable: move or resize one and the result follows. Switch the operation with edit attrs { "data-op": "intersect" }. Subtract takes the bottom layer's paint, the others the top layer's; paint the group with fill / stroke.
- Or draw one directly (its result is computed for you):
  <div data-name="Ring" data-shape="boolean" data-op="subtract" style="position: absolute; left: 40px; top: 40px; width: 120px; height: 120px; fill: #7c3aed">
    <div data-name="Outer" style="position: absolute; left: 0; top: 0; width: 120px; height: 120px; border-radius: 50%"></div>
    <div data-name="Hole" style="position: absolute; left: 30px; top: 30px; width: 60px; height: 60px; border-radius: 50%"></div>
  </div>
  The shapes are positioned inside the group; its box always hugs the result (it moves itself if the result grows left or up). Resizing the group scales the shapes.
- Live modifiers (attributes; vectors, polygons, stars and boolean groups): data-radius="12" rounds every corner; data-radii="0:2=8 0:5=16" rounds some points (subpath:point, see render { points: true }); data-offset="6" grows the outline (negative shrinks; data-offset-join="round" | "bevel", default miter); data-simplify="40" (0–100) smooths a busy path to fewer points. The points stay as drawn; edit the attributes to change or remove them.
- shape flatten: bake anything (a boolean, modifiers, transforms, several layers) into one plain vector. outline_stroke: strokes and borders become filled shapes. outline_text: text into its glyph outlines. divide: overlapping shapes (not text: outline it first) cut into separate pieces (then remove or union pieces: a quick shape builder).
- Masks: shape { action: "mask", ids } makes the bottom layer mask the ones above it (one id: everything above it in its parent). mask_type alpha (default: its outline, and an image or gradient on it masks by transparency), vector (outline only), luminance. Or draw <div data-mask="alpha" style="position: absolute; …"> with the mask first, then the content, all absolute inside. release undoes it.
- Look closely with render { id, points: true, scale: 2 }: path outlines, the shapes inside groups (dashed), numbered points.
- For complex illustrations, an inline <svg> is still fine (guide html); use these when the person should be able to edit the shapes on the canvas.`,

  typography: `# Typography
- Choose typefaces that fit the brand and give it character: a distinctive display face for headings with a quiet, legible text face is a reliable pairing. Don't default to the same few faces every time.
- Any Google font works by name: font-family: "Fraunces", serif. It's imported automatically with all its weights. find_fonts searches by name or category (serif, sans-serif, display, handwriting, monospace) in order of popularity.
- Scale: set clear steps (e.g. 14 / 16 / 20 / 28 / 40 / 56 / 72px). Headings: tighter line-height (1.05–1.2) and slight negative letter-spacing at large sizes; body text 1.5–1.7 line-height, 60–75 characters per line.
- Hierarchy comes from size, weight, color and space together; one clear focal point per section.
- Text below 12px is hard to read; the review flags it.
- Keep type in tokens when it repeats (--font-display, --text-lg), so the person can restyle it in one place.`,

  color: `# Color
- Build a small palette: one or two brand colors, an accent, neutrals for text and surfaces, and status colors only when needed. Put them in tokens and use var(--…) everywhere.
- Contrast: body text needs 4.5:1 against its background, large text (24px+, or 18.66px+ bold) 3:1. The review checks text on flat backgrounds; check text on photos yourself in the picture.
- Surfaces: layer backgrounds subtly (white, off-white, tinted) rather than using borders everywhere; use one strong color block for emphasis.
- Dark mode and other themes: give tokens values per mode (set_tokens with mode: "dark"), then set theme: "dark" on a frame with edit (or data-theme="dark" in draw). One set of layers, several themes.
- Re-brand quickly with edit's swap: { colors: { "#2563eb": "var(--color-primary)" } } replaces a color in every style, in any spelling.`,

  imagery: `# Images and icons
- find_images searches openly licensed photos (Openverse): it returns direct URLs with sizes and credit. Any https image URL works in <img src>. add_image saves one into the design (works offline, survives the source going away).
- Use object-fit: cover with a fixed aspect ratio (aspect-ratio: 4 / 3, or width and height) so photos crop cleanly.
- Give images alt text that says what they show (alt="" for decorative ones).
- Icons: find_icons searches 200,000+ open-source icons; in draw, <span data-icon="lucide:arrow-right" style="width: 20px"></span> becomes the icon. Stick to one icon set per design for consistency. Icons use currentColor: set color on them or a parent.
- assets lists images people uploaded to the design.`,

  components: `# Components
- Repeated UI (buttons, cards, nav items, list rows) should be a component: build one, make_component on it, then place instances: <div data-instance="<id>"></div> in draw, or edit { id, instance_of: "<id>" } to turn an existing layer into one.
- Editing the main component updates every instance. Changes made inside an instance (text, colors, images) are overrides and survive main changes.
- An instance's inner layers aren't listed in the outline: outline the instance's id to see them, then edit them (e.g. a button's label).
- edit { id, reset: true } drops an instance's overrides; { detach: true } turns it into ordinary layers.
- Keep mains together, e.g. on a "Components" page (edit_pages), so they're easy to find; components lists them with instance counts.
- Variants (sizes, states) are one component set, not separate components: draw each variant, then make_component { variants: { "<id>": "Size=Small, State=Default", "<id2>": "Size=Large, State=Default" }, name: "Button" }, or make_component { id: <main>, add_variants: ["State=Hover"] } to copy one, or draw it directly: <div data-component-set data-name="Tag"><span data-component data-variant="Tone=Info">…</span>…</div>. Place the set's id (its first variant is the default); switch with edit { id: <instance>, props: { Size: "Large" } }. Overrides carry over where layer names match.
- Component properties: edit { id: <layer in the main>, bind: { text: "Label" } } or { visible: "Show icon" } (it applies to every variant). Then set them per instance: edit { id: <instance>, props: { Label: "Buy", "Show icon": false } }, instead of editing inner layers. outline shows an instance's variant and property values.`,

  tokens: `# Design tokens
- tokens.css holds CSS variables used by every frame: tokens lists them with their values per mode.
- set_tokens: set [{ name: "--color-primary", value: "#7c3aed" }], remove ["--old"], or replace the whole file with css. Changing a token restyles everything that uses it.
- Name by role, not value: --color-primary, --color-surface, --color-text-muted, --space-4, --radius-md, --font-display, --text-xl.
- Modes: set a token with mode: "dark" (or any name) to give it a different value in that mode; layers with theme "dark" (edit) and everything inside them use those values.
- The person sees and edits tokens in the Variables panel.`,

  responsive: `# Responsive design
- Best: one responsive frame. Put the desktop styles inline and the changes for smaller screens in data-style-tablet (≤1023px) and data-style-phone (≤767px) on the layers that change, e.g. a row: style="display: flex; gap: 32px" data-style-phone="flex-direction: column; gap: 16px". With edit: { id, at: { phone: { "flex-direction": "column" } } }. See it with render { id, at: "phone" }; the person checks it with the Design tab's Tablet / Phone switch (the frame is drawn at that width), and export_code turns it into @media rules. Phone styles win over tablet ones at phone width. A hover look that differs on phones: data-style-phone-hover (at: { "phone-hover": {…} }).
- Or design each breakpoint as its own frame (1440 desktop, 768 tablet, 390 phone), side by side. duplicate the desktop frame, then adapt the copy with edit and draw: stack columns, shrink type, simplify navigation, enlarge tap targets.
- Hand-written @media (max-width: …) rules in a <style> block work too (they respond to the frame's own width on the canvas), but the person can't edit those in the Design tab.
- On phones: 16–24px side padding, body text at least 16px, targets at least 44px tall.`,

  prototypes: `# Prototypes
- edit { id, link: { to: "<frame id>", transition: "dissolve" } } makes a layer navigate to another frame when clicked in preview (transitions: instant, dissolve, slide-left, slide-right, slide-up). link: { to: null } removes it.
- Link the main flow end to end; the person plays it with Preview in the editor.`,

  variations: `# Variations (options to pick from)
- When the person asks for options, alternatives or "a few versions" of a frame or section: variations { id, count } (default 3). It copies the frame (or a layer, each copy in its own frame) side by side to the right, names them "<name> — Option A/B/C" and marks them data-variation-of="<original id>". The answer lists each option's layer ids.
- Make the options genuinely different, each a distinct direction: a different layout or composition, a different type pairing or scale, a different color approach or imagery. Not three shades of the same button. Keep the content and brand rules unless asked.
- Work through them one at a time (edit, or draw { replace: "<option id>" } to redo one whole), look at each picture, then finish with one sentence per option on how they differ ("A: split hero with photo; B: big type, no image; C: dark, centered").
- The person compares them with the bar above the set and keeps one: it takes the original's place, id and name; the rest go. If they pick in chat, variations { keep: "<option id>" }; to drop all options, variations { discard: "<original id>" }. Don't delete the original yourself.`,

  review: `# Reviewing and polishing
- Every draw and edit lists problems; inspect lists them for any frame, with each layer's size and the fonts in use. Fix errors first: cut-off or spilling text, layers outside the frame, overlaps, contrast, broken images, fonts that don't load.
- Then look at the picture like a designer: one clear focal point per section; consistent spacing rhythm and alignment edges; type hierarchy you can read at a glance; enough contrast and whitespace; nothing cramped or orphaned; consistent radii, shadows and icon style.
- Check every state the task implies (empty, loading, error, long text).
- Iterate in small edit batches and look again; stop when it's right, not when it's merely changed.
- Before a big rewrite, save_version so the person can go back.`,

  handoff: `# Handoff to code
- export_code gives clean HTML and CSS for a frame or layer, without editor ids: mode classes (styles moved into named classes), inline (as designed) or tailwind (Tailwind CSS v4 classes, with an @theme for the tokens), with the tokens it uses. Use the mode that matches the codebase.
- Frames are also MCP resources (design://frames/<id>.html) and tokens are design://tokens.css, for coding agents.
- Name layers well before handoff: names become class names.`,
};

export const GUIDE_TOPIC_NAMES = Object.keys(GUIDE_TOPICS);
