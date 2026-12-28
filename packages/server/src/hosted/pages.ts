/** Server-rendered pages for signing in and approving connectors (plain HTML forms, no JavaScript). */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The editor's look in plain CSS (the server has no Tailwind build): the --of-* colors,
 * system font, type scale and radius scale from editor/src/styles/index.css, its filled
 * inputs (muted fill, border on hover, accent border on focus) and buttons. Keep in step.
 */
const CSS = `
:root {
  --bg: #ffffff; --canvas: #ececec; --border: #e3e3e3; --text: #1e1e1e; --muted: #696969; --fill: #f2f2f2;
  --accent: #0969da; --accent-hover: #0757b8; --accent-text: #0969da; --danger-text: #d92d20;
  --shadow: 0 0 0 1px rgb(0 0 0 / 0.04), 0 8px 24px rgb(0 0 0 / 0.08);
  --font: system-ui, ui-sans-serif, sans-serif;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1f1f22; --canvas: #141416; --border: #303035; --text: #ececf0; --muted: #9a9aa3; --fill: #2a2a2f;
    --accent-text: #5aa9ff; --danger-text: #ff8a80;
    --shadow: 0 0 0 1px rgb(255 255 255 / 0.04), 0 8px 24px rgb(0 0 0 / 0.4);
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
html { background: var(--canvas); }
body {
  margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px;
  background: var(--canvas); color: var(--text); font: 13px/20px var(--font); -webkit-font-smoothing: antialiased;
}
main {
  width: min(360px, 100%); display: flex; flex-direction: column; gap: 16px; padding: 24px;
  background: var(--bg); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow);
}
.brand { display: flex; align-items: center; gap: 8px; font-size: 14px; line-height: 20px; font-weight: 600; letter-spacing: -0.01em; }
.brand svg { flex: none; width: auto; height: 20px; }
.brand svg + svg { width: auto; height: 12px; fill: currentColor; }
html { -webkit-tap-highlight-color: transparent; }
.head { display: flex; flex-direction: column; gap: 4px; }
h1 { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
p, ul { margin: 0; color: var(--muted); }
ul { padding-left: 18px; }
strong, .client { color: var(--text); font-weight: 600; overflow-wrap: anywhere; }
form { display: flex; flex-direction: column; gap: 12px; margin: 0; }
label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; line-height: 16px; font-weight: 500; }
input {
  width: 100%; min-width: 0; height: 32px; padding: 0 10px; margin: 0;
  border: 1px solid transparent; border-radius: 6px; background: var(--fill); color: var(--text);
  font: 400 13px/20px var(--font); outline: none; transition: border-color 0.1s, background-color 0.1s;
}
input::placeholder { color: var(--muted); opacity: 1; }
input:focus-visible, input:focus { border-color: var(--accent); background: var(--bg); }
input[aria-invalid="true"]:not(:focus) { border-color: var(--danger-text); }
.stack { display: flex; flex-direction: column; gap: 6px; }
form.actions { flex-direction: row; gap: 8px; margin-top: 4px; }
.actions button { flex: 1; }
button {
  display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 12px; margin-top: 4px;
  border: 1px solid transparent; border-radius: 6px; background: var(--accent); color: #fff;
  font: 500 13px/20px var(--font); cursor: pointer; transition: background-color 0.1s;
}
.actions button { margin-top: 0; }
button.secondary { background: var(--bg); color: var(--text); border-color: var(--border); }
a.button {
  display: flex; align-items: center; justify-content: center; height: 44px; margin-top: -4px; border: 1px solid var(--border); border-radius: 6px;
  color: var(--text); font-weight: 500; text-decoration: none;
}
a.button:active { translate: 0 1px; }
button:active:not(:disabled) { translate: 0 1px; }
button:disabled { opacity: 0.5; cursor: default; }
button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
a { color: var(--accent-text); text-underline-offset: 2px; border-radius: 4px; }
@media (hover: hover) and (pointer: fine) {
  input:hover:not(:focus) { border-color: var(--border); }
  button:hover:not(:disabled) { background: var(--accent-hover); }
  button.secondary:hover:not(:disabled) { background: var(--fill); }
}
/* Phones zoom into inputs set smaller than 16px; fingers need bigger buttons. */
@media (pointer: coarse) { input { font-size: 16px; } input, button { height: 44px; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
input.code { height: 44px; text-align: center; font: 500 20px/28px ui-monospace, monospace; letter-spacing: 0.08em; text-transform: uppercase; }
code { color: var(--text); font: 12px/18px ui-monospace, monospace; overflow-wrap: anywhere; }
.error { color: var(--danger-text); }
.alt { text-align: center; }
`;

/** Forma's mark (packages/editor/src/ui/brand.tsx): the F in the text colour, the dot in the brand's blue. */
const MARK = `<svg viewBox="0 0 168 184" aria-hidden="true"><path fill="currentColor" d="M14 0H154A14 14 0 0 1 168 14V48A14 14 0 0 1 154 62H75A7 7 0 0 0 68 69V170A14 14 0 0 1 54 184H14A14 14 0 0 1 0 170V14A14 14 0 0 1 14 0Z"/><path fill="#3391f5" d="M76 109A39 39 0 1 1 154 109A39 39 0 1 1 76 109Z"/></svg>`;

const WORDMARK = `<svg viewBox="0 0 498 137" role="img" aria-label="Forma"><path d="M0 0H20V136H0Z"/><path d="M0 0H74V20H0Z"/><path d="M0 62H62V82H0Z"/><path fill-rule="evenodd" d="M77 86A51.5 51.5 0 1 1 180 86A51.5 51.5 0 1 1 77 86ZM97.5 86A31 31 0 1 0 159.5 86A31 31 0 1 0 97.5 86Z"/><path d="M193 36H213V136H193Z"/><path d="M193 74A38 38 0 0 1 231 36V56A18 18 0 0 0 213 74Z"/><path d="M230 36H243V56H230Z"/><path d="M254 36H274V136H254Z"/><path d="M254 73.5A37.5 37.5 0 0 1 329 73.5H309A17.5 17.5 0 0 0 274 73.5Z"/><path d="M309 72.5H329V136H309Z"/><path d="M309 73.5A37.5 37.5 0 0 1 384 73.5H364A17.5 17.5 0 0 0 329 73.5Z"/><path d="M364 72.5H384V136H364Z"/><path fill-rule="evenodd" d="M397 86A50.5 50.5 0 1 1 498 86A50.5 50.5 0 1 1 397 86ZM417.5 86A30 30 0 1 0 477.5 86A30 30 0 1 0 417.5 86Z"/><path d="M478 35.5H498V136H478Z"/></svg>`;

export function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><main><span class="brand">${MARK}${WORDMARK}</span>${body}</main></body></html>`;
}

const head = (title: string, text?: string) => `<div class="head"><h1>${title}</h1>${text ? `<p>${text}</p>` : ""}</div>`;
const error = (text?: string) => (text ? `<p class="error" id="form-error" role="alert">${esc(text)}</p>` : "");
/** Inputs point at the form's error, so it's read out with the field. */
const invalid = (text?: string) => (text ? ` aria-invalid="true" aria-describedby="form-error"` : "");

export function loginPage(opts: { next: string; error?: string; email?: string; allowSignup: boolean }): string {
  return page(
    "Sign in",
    `${head("Sign in", "Open your files and connect your AI.")}
${error(opts.error)}
<form method="post" action="/login">
<input type="hidden" name="next" value="${esc(opts.next)}">
<label>Email<input name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? "")}" autofocus${invalid(opts.error)}></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required${invalid(opts.error)}></label>
<button>Sign in</button></form>
${opts.allowSignup ? `<p class="alt">New here? <a href="/signup?next=${encodeURIComponent(opts.next)}">Create an account</a></p>` : ""}`,
  );
}

/**
 * A personal server: a code signs this device in (hosted/pairing.ts), filled in from a link or QR code. `mine`: Tailscale
 * says it's the owner's device, so one press does.
 */
export function pairPage(opts: { next: string; code?: string; error?: string; app?: string; mine?: boolean }): string {
  // `app`: the link, for the Android app (packages/android); without the app the phone comes back here.
  const q = (s: string) => encodeURIComponent(s);
  const open =
    opts.app &&
    `intent://pair?link=${q(opts.app)}#Intent;scheme=forma;package=dev.freeranger.forma;S.browser_fallback_url=${q(`${opts.app}?app=no`)};end`;
  const ready = opts.mine || (opts.code && !opts.error);
  return page(
    "Connect this device",
    `${head("Connect this device", ready ? "It gets your designs and the AI on your server." : "Enter the code your Forma server shows.")}
${error(opts.error)}
<form method="post" action="/pair">
<input type="hidden" name="next" value="${esc(opts.next)}">
${
  opts.mine
    ? `<input type="hidden" name="code" value="${esc(opts.code ?? "")}">`
    : `<label>Code<input class="code" name="code" required maxlength="20" placeholder="ABCD-EFGH" autocomplete="one-time-code" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" value="${esc(opts.code ?? "")}"${ready ? "" : " autofocus"}${invalid(opts.error)}></label>`
}
<button>Connect</button></form>
${open ? `<a class="button" href="${esc(open)}">Open in the app</a>` : ""}
${opts.mine ? "" : `<p class="alt">No code? Run <code>forma pair</code> on the server, or open Settings › Devices where you're already connected.</p>`}`,
  );
}

export function signupPage(opts: { next: string; error?: string; email?: string; name?: string }): string {
  return page(
    "Create account",
    `${head("Create an account", "Your designs, shared with your team.")}
${error(opts.error)}
<form method="post" action="/signup">
<input type="hidden" name="next" value="${esc(opts.next)}">
<label>Name<input name="name" autocomplete="name" required value="${esc(opts.name ?? "")}" autofocus></label>
<label>Email<input name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? "")}"${invalid(opts.error)}></label>
<label>Password<input name="password" type="password" autocomplete="new-password" minlength="8" required${invalid(opts.error)}></label>
<button>Create account</button></form>
<p class="alt">Have an account? <a href="/login?next=${encodeURIComponent(opts.next)}">Sign in</a></p>`,
  );
}

/** `user`: whose they are; empty on a personal server, where they're all yours. */
export function consentPage(opts: { request: string; client: string; redirectHost: string; user: string }): string {
  return page(
    "Connect",
    `${head("Connect an app")}
<div class="stack"><p><span class="client">${esc(opts.client)}</span> wants to use your designs${opts.user && ` as <strong>${esc(opts.user)}</strong>`}. It will be able to:</p>
<ul><li>see your files and their layers</li><li>create and edit designs</li><li>read and reply to comments</li></ul></div>
<p>You'll be sent back to <span class="client">${esc(opts.redirectHost)}</span>. Only allow apps you trust.</p>
<form method="post" action="/oauth/consent" class="actions">
<input type="hidden" name="request" value="${esc(opts.request)}">
<button name="decision" value="deny" class="secondary">Deny</button>
<button name="decision" value="allow">Allow</button></form>`,
  );
}

export function joinPage(opts: { token: string; file: string; owner: string }): string {
  return page(
    "Join file",
    `${head(`Join “${esc(opts.file)}”`, `${esc(opts.owner)} shared this file with an edit link. Joining adds it to your files and lets you edit it.`)}
<form method="post" action="/s/${encodeURIComponent(opts.token)}"><button>Join and open</button></form>
<p class="alt"><a href="/">Not now</a></p>`,
  );
}

export function messagePage(title: string, text: string): string {
  return page(title, `${head(esc(title), esc(text))}<p class="alt"><a href="/">Go to your files</a></p>`);
}

/** Only same-site paths are valid places to return to after signing in. */
export function safeNext(next: unknown): string {
  const n = typeof next === "string" ? next : "/";
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}
