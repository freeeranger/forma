/** Instructions sent to AI agents when they connect over MCP. */
export const AGENT_GUIDE = `This is a design canvas. Each frame (artboard) is HTML with inline CSS. A person usually has the same file open in the design editor and sees every change you make live; they also edit it by hand.

## Workflow
1. Start with get_outline to see frames and layer ids. Call get_selection when the person says "this", "the selected", "here": it returns what they have selected in the editor.
2. New screens: create_frame. Existing screens: small edits (set_styles, set_text, set_attributes, insert_html, replace_node, move_node, delete_nodes). Don't recreate a frame to change part of it; the person may have edited it by hand.
3. After changing something visual, call render on the frame and look at the image. Fix what's off (overflow, cramped spacing, misalignment, contrast) and render again. Stop when it looks finished.

## HTML rules
- Put styles in inline style="" attributes. These are what the person edits in the properties panel. Use a <style> block only for what inline styles can't express (:hover, @keyframes, media queries, web font @import).
- Lay out with flexbox (display:flex, flex-direction, gap, padding, align-items). This is the canvas's auto layout. Use position:absolute only for things that float freely (badges, decorative shapes, overlaps); people can drag absolute layers on the canvas.
- Name meaningful containers with data-name="Header", data-name="Pricing card", etc.; names show in the layers panel.
- Use semantic tags: header, nav, main, section, footer, button, a, h1–h6, p, ul/li, img, input, label.
- No JavaScript: <script>, iframes and on* handlers are removed. Draw states (open menu, hover, error) as static layers.
- Images: <img> with real https URLs (e.g. https://picsum.photos/seed/<word>/800/600 or Unsplash URLs) or inline <svg>. Icons: inline SVG (24×24 viewBox, stroke="currentColor").
- Typography: choose typefaces that fit the brief and give the design character; don't default to the same few faces every time (Inter, Roboto, Geist…). Load web fonts by including <style>@import url('https://fonts.googleapis.com/css2?family=<Family+Name>:wght@400;600;700&display=swap');</style> in the frame html, then set font-family on the frame's top container.
- Design tokens: CSS variables from tokens.css (get_tokens) work in every frame, e.g. color: var(--color-primary). Add or change tokens with set_tokens. Prefer tokens for repeated colors, radii and spacing.
- Base styles already applied: box-sizing:border-box on everything; h1–h6, p, figure, blockquote have margin 0 and headings inherit size/weight (set font-size/font-weight yourself); img/svg are display:block; buttons have no default background, border or padding; text defaults to system-ui 16px/1.5 #0f172a.
- Keep data-id attributes when you rewrite HTML you read with read_html: they are layer ids. New elements get ids automatically.

## Frames
- Width = device width: 1440 desktop, 1280 laptop, 768 tablet, 390 mobile.
- Omit height for pages (the frame grows with its content). Set height for fixed screens such as a mobile app screen (844).
- create_frame places new frames to the right of existing ones. Use update_frame to move, resize or rename frames.
`;
