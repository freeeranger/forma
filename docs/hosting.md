# Hosting for a team

`design serve` turns the local tool into a small multi-user server:

- **Accounts**: email and password (scrypt-hashed), sign-in sessions in HttpOnly cookies.
- **Files**: each person's files and the ones shared with them, on a dashboard.
- **Sharing**: add people by email (can edit / can view), or create links (only the owner sees and manages them). View links work without an account; edit links ask people to sign in and confirm, then add them as editors. Removing someone or deleting a link takes effect immediately, including for people who have the file open.
- **Live collaboration**: everyone in a file sees each other's cursors, selections and which page they're on, and edits merge live.
- **Remote MCP with OAuth**: `https://<server>/mcp` works as a custom connector in claude.ai and ChatGPT (and any remote MCP client). People sign in and approve the app; the connector works on the file they have open, and can list and open their other files. `https://<server>/d/<file id>/mcp` is pinned to one file.
- The built-in chat and Figma import use each person's own keys, stored on the server per person and never sent back to browsers. (Local models aren't offered on a hosted server: they'd mean the server calling into its own network.)

## Running it

```sh
design serve --data /var/lib/design --port 7777 --public-url https://design.example.com
```

| Option                                         |                                                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| `--data <dir>` (or `$DESIGN_DATA`)             | where accounts, files and settings live                                             |
| `--public-url <url>` (or `$DESIGN_PUBLIC_URL`) | the address people use; it's the OAuth issuer and goes into connector URLs          |
| `--port`, `--host`                             | listening address (default `0.0.0.0:7777`)                                          |
| `--no-signup`                                  | only existing accounts can sign in (create them first, then restart with this flag) |

Run it behind HTTPS. With an `https://` public URL, cookies are marked `Secure`, and OAuth requires an HTTPS issuer (only `localhost` is exempt, for testing). The server trusts `X-Forwarded-*` headers from a proxy on the same machine.

Example with Caddy:

```
design.example.com {
  reverse_proxy 127.0.0.1:7777
}
```

Headless Chromium is needed for the `render` tool and URL capture: run `npx playwright install --with-deps chromium` on the server once.

## What's stored

```
data/
  users.json            accounts
  sessions.json         sign-in sessions (token hashes)
  files.json            files, members, share links
  oauth.json            OAuth clients, and codes and tokens (hashes only)
  files/<id>.design/    each file: the same folder format as local designs
  users/<id>/settings.json   each person's AI and Figma keys (mode 600)
```

Back up the data directory. Each file folder can be copied out and opened locally with `design <folder>`.

## Security notes

- Writes from other sites are refused (SameSite cookies plus an Origin check); OAuth endpoints and MCP use bearer tokens instead of cookies.
- OAuth: dynamic client registration, PKCE (S256), consent shown with the app's name and redirect host, single-use codes (10 min), access tokens (1 h), rotating refresh tokens (60 days). People can disconnect apps from the dashboard.
- Viewers' edits are dropped by the server, not just hidden in the UI; view-only members' agents only get read-only tools.
- URLs that agents or people ask the server to fetch (images, pages to capture, resources a frame loads while rendering) must resolve to public addresses: no localhost, private networks or cloud metadata endpoints. Image downloads check the address they actually connect to; the headless browser used for rendering and capture checks hostnames before its own DNS lookup, so a hostile DNS server could still race that check. If that matters for your network, run the server where it can't reach internal services.
- The editor page has a Content-Security-Policy that only allows its own scripts, and design HTML is sanitized when it's read and again when it's written out.
- Sign-in and sign-up are rate limited.
