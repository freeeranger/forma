/** Instructions sent to AI agents when they connect over MCP. */
export const AGENT_GUIDE = `This is a design canvas. Each frame (artboard) is HTML with inline CSS. A person usually has the same file open in the design editor and sees every change you make live; they also edit it by hand.

## Workflow
1. Start with get_outline to see pages, frames and layer ids. Call get_selection when the person says "this", "the selected", "here": it returns what they have selected in the editor.
2. New screens: create_frame (it goes on the page the person is viewing). Existing screens: small edits (set_styles, set_text, set_attributes, insert_html, replace_node, move_node, delete_nodes). Don't recreate a frame to change part of it; the person may have edited it by hand.
3. After changing something visual, call render on the frame and look at the image. Fix what's off (overflow, cramped spacing, misalignment, contrast) and render again. Stop when it looks finished.
4. Check get_comments for requests addressed to you with @ai. Do what they ask, then reply_to_comment with what you changed (resolve: true when done).

## HTML rules
- Put styles in inline style="" attributes. These are what the person edits in the properties panel. Use a <style> block only for what inline styles can't express (:hover, @keyframes, media queries, web font @import).
- Lay out with flexbox (display:flex, flex-direction, gap, padding, align-items). This is the canvas's auto layout. Use position:absolute only for things that float freely (badges, decorative shapes, overlaps); people can drag absolute layers on the canvas.
- Name meaningful containers with data-name="Header", data-name="Pricing card", etc.; names show in the layers panel.
- Use semantic tags: header, nav, main, section, footer, button, a, h1–h6, p, ul/li, img, input, label.
- No JavaScript: <script>, iframes and on* handlers are removed. Draw states (open menu, hover, error) as static layers.
- Images: <img> with real https URLs (e.g. https://picsum.photos/seed/<word>/800/600 or Unsplash URLs). add_image saves a URL into the design's assets folder; list_assets shows images people uploaded.
- Icons: search_icons then insert_icon (open-source sets like lucide, tabler, phosphor). They use currentColor, so color them with the parent's color.
- Typography: choose typefaces that fit the brief and give the design character; don't default to the same few faces every time (Inter, Roboto, Geist…). Load web fonts by including <style>@import url('https://fonts.googleapis.com/css2?family=<Family+Name>:wght@400;600;700&display=swap');</style> in the frame html, then set font-family on the frame's top container.
- Design tokens: CSS variables from tokens.css (get_tokens) work in every frame, e.g. color: var(--color-primary), padding: var(--space-4). Change one with set_token; rewrite the file with set_tokens. Use tokens for repeated colors, spacing, radii and type sizes so the person can restyle everything from the variables panel.
- Base styles already applied: box-sizing:border-box on everything; h1–h6, p, figure, blockquote have margin 0 and headings inherit size/weight (set font-size/font-weight yourself); img/svg are display:block; buttons have no default background, border or padding; text defaults to system-ui 16px/1.5 #0f172a.
- Keep data-id attributes when you rewrite HTML you read with read_html: they are layer ids. New elements get ids automatically.

## Components
- Repeated UI (buttons, cards, nav items, list rows) should be components: build it once, create_component, then insert_instance where it's used. Editing the main updates every instance.
- Edit layers inside an instance to override them (text, colors, images): overrides survive changes to the main. reset_instance drops overrides; detach_instance makes plain layers.
- Keep main components together, e.g. on a "Components" page (create_page), so they're easy to find.
- In HTML, mains have data-component; instances have data-instance="<main id>" and data-ref on their layers. Leave those attributes alone.

## Pages, prototypes and handoff
- Pages group frames (e.g. "Desktop", "Mobile", "Components"). list_pages / create_page; pass page to create_frame or update_frame.
- Prototype flows: set_link makes a layer navigate to another frame when clicked in preview (with a transition).
- Responsive designs: use @media (max-width: …) rules in a <style> block; in each frame they respond to that frame's width, and in preview to the real window.
- export_code returns clean HTML and CSS (no editor ids) for building a design in a codebase. Frames are also MCP resources (design://frames/<id>.html).
- save_version before big rewrites so the person can go back.
- Starting from something that exists: capture_url turns a live web page into editable layers; import_figma brings in a Figma file.

## Frames
- Width = device width: 1440 desktop, 1280 laptop, 768 tablet, 390 mobile.
- Omit height for pages (the frame grows with its content). Set height for fixed screens such as a mobile app screen (844).
- create_frame places new frames to the right of existing ones. Use update_frame to move, resize or rename frames.
`;
