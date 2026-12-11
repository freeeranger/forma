/** Server-rendered pages for signing in and approving connectors (plain HTML forms, no JavaScript). */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CSS = `
:root { --bg: #f4f4f5; --card: #fff; --text: #18181b; --muted: #71717a; --border: #e4e4e7; --accent: #0d7cf2; --danger: #dc2626; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #09090b; --card: #18181b; --text: #fafafa; --muted: #a1a1aa; --border: #27272a; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--text);
  font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { width: min(380px, 100%); background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 28px; }
h1 { margin: 0 0 4px; font-size: 20px; } p { margin: 0 0 18px; color: var(--muted); }
label { display: block; margin: 0 0 12px; font-weight: 500; }
input { display: block; width: 100%; margin-top: 4px; height: 38px; padding: 0 10px; border: 1px solid var(--border); border-radius: 8px;
  background: transparent; color: inherit; font: inherit; }
input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
button { width: 100%; height: 38px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
button.secondary { background: transparent; color: var(--text); border: 1px solid var(--border); margin-top: 8px; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.error { color: var(--danger); margin: 0 0 14px; } .alt { margin: 16px 0 0; text-align: center; } a { color: var(--accent); }
.brand { font-weight: 700; margin-bottom: 18px; display: block; } .client { color: var(--text); font-weight: 600; overflow-wrap: anywhere; }
ul { margin: 0 0 18px; padding-left: 18px; color: var(--muted); }
`;

export function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body><main><span class="brand">design</span>${body}</main></body></html>`;
}

export function loginPage(opts: { next: string; error?: string; email?: string; allowSignup: boolean }): string {
  return page("Sign in", `<h1>Sign in</h1><p>Open your files and connect your AI.</p>
${opts.error ? `<p class="error" role="alert">${esc(opts.error)}</p>` : ""}
<form method="post" action="/login">
<input type="hidden" name="next" value="${esc(opts.next)}">
<label>Email<input name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? "")}" autofocus></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button></form>
${opts.allowSignup ? `<p class="alt">New here? <a href="/signup?next=${encodeURIComponent(opts.next)}">Create an account</a></p>` : ""}`);
}

export function signupPage(opts: { next: string; error?: string; email?: string; name?: string }): string {
  return page("Create account", `<h1>Create an account</h1><p>Your designs, shared with your team.</p>
${opts.error ? `<p class="error" role="alert">${esc(opts.error)}</p>` : ""}
<form method="post" action="/signup">
<input type="hidden" name="next" value="${esc(opts.next)}">
<label>Name<input name="name" autocomplete="name" required value="${esc(opts.name ?? "")}" autofocus></label>
<label>Email<input name="email" type="email" autocomplete="email" required value="${esc(opts.email ?? "")}"></label>
<label>Password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
<button>Create account</button></form>
<p class="alt">Have an account? <a href="/login?next=${encodeURIComponent(opts.next)}">Sign in</a></p>`);
}

export function consentPage(opts: { request: string; client: string; redirectHost: string; user: string }): string {
  return page("Connect", `<h1>Connect an app</h1>
<p><span class="client">${esc(opts.client)}</span> wants to use your designs as <strong>${esc(opts.user)}</strong>. It will be able to:</p>
<ul><li>see your files and their layers</li><li>create and edit designs</li><li>read and reply to comments</li></ul>
<p>You'll be sent back to <span class="client">${esc(opts.redirectHost)}</span>. Only allow apps you trust.</p>
<form method="post" action="/oauth/consent">
<input type="hidden" name="request" value="${esc(opts.request)}">
<button name="decision" value="allow">Allow</button>
<button name="decision" value="deny" class="secondary">Deny</button></form>`);
}

export function joinPage(opts: { token: string; file: string; owner: string }): string {
  return page("Join file", `<h1>Join “${esc(opts.file)}”</h1>
<p>${esc(opts.owner)} shared this file with an edit link. Joining adds it to your files and lets you edit it.</p>
<form method="post" action="/s/${encodeURIComponent(opts.token)}"><button>Join and open</button></form>
<p class="alt"><a href="/">Not now</a></p>`);
}

export function messagePage(title: string, text: string): string {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p><p class="alt"><a href="/">Go to your files</a></p>`);
}

/** Only same-site paths are valid places to return to after signing in. */
export function safeNext(next: unknown): string {
  const n = typeof next === "string" ? next : "/";
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}
