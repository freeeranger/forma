# Hosting

Two ways to run Forma on a server: [your own](#your-own-server), for you and your devices, or [for a team](#for-a-team), with accounts.

## Your own server

`forma serve --personal` keeps your designs and your Claude Code on one computer that stays on, and you use both from your phone and your other computers.

```sh
forma serve --personal --tailscale
```

With `--tailscale` it's on your [Tailscale](https://tailscale.com) network and nowhere else. On your phone, open [the Android app](#the-android-app), type the computer's name and press Connect. In a browser, open `http://<name>:7777`. Your own devices need no code, as Tailscale tells the server whose they are.

Any other device needs a code: a tagged one, someone else's, or any at all without `--tailscale` or with `--full-access`. Settings › Devices shows one, and so does `forma pair` on the server, both with a QR code to scan. Codes work once, for ten minutes.

A device stays connected for a year. Remove it in Settings › Devices and it's cut off right away. If you lost it, remove it from your Tailscale network too: while it's there it can connect again.

On a phone the editor has a layout of its own: look around, ask the AI, comment, and change colors, sizes and text. A reply goes on when you lock the phone or lose the connection, and every device shows the same chats.

The chat runs the server's `claude`, so install Claude Code there and sign in once. When a newer version is out, any connected device can update it in Settings › AI chat. The chat can only change the design. Start the server with `--full-access` if you also want to be able to give it the server's files and commands (Settings › AI chat › Access): then every connected device can use them. Claude Code's environment variables need it too, as they decide what it runs; you can always remove one.

| Option                            |                                                                  |
| --------------------------------- | ---------------------------------------------------------------- |
| `--tailscale`                     | puts the server on your Tailscale network, and nowhere else      |
| `--full-access`                   | lets you give the chat's Claude Code full access in Settings     |
| `--data <dir>` (or `$FORMA_DATA`) | where designs and settings live (default `~/.local/share/forma`) |
| `--port`                          | port on the server itself (default `7777`)                       |

`--tailscale` needs nothing set up. The address is plain `http`, which Tailscale encrypts between your devices. A browser gives such a page less, though: pasting takes the keyboard (Ctrl or Cmd+V), not the menu. For `https`, turn on MagicDNS and HTTPS certificates in [Tailscale's DNS settings](https://login.tailscale.com/admin/dns), and on Linux allow `tailscale serve` (`sudo tailscale set --operator=$USER`); Forma uses it from its next start. HTTPS certificates are listed publicly, so the server's name in Tailscale becomes public; the server doesn't.

Over `https` the server hears who's asking from `tailscale serve` on the same computer, so another account on that computer could pass for one of your devices. If you share the computer, stay with `http`.

Without Tailscale, put your own HTTPS proxy in front and set `--public-url`, as for a team.

View links work without a code, for anyone who can reach the server. Nobody but you can edit or use the chat.

### The Android app

It's the same editor, plus what a page in a browser can't do: it scans the server's code, keeps several servers, tells you when the AI is done or needs an answer, takes pictures and links shared from other apps, and lets you dictate. It needs Android 12 or later.

Get the [nightly build](https://github.com/freeeranger/forma/releases/download/nightly/Forma-android.apk) and open it on the phone; Android asks once to allow installing it. After that the app updates itself (Settings › Updates).

With `--tailscale`, the phone needs the Tailscale app, signed in as you and turned on. When it's off, Forma says so, offers to turn it on, and connects once it is.

### Keep it running

On Linux, as `~/.config/systemd/user/forma.service`:

```ini
[Unit]
Description=Forma

[Service]
# The folders with node and claude: a service doesn't get your shell's PATH.
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env forma serve --personal --tailscale
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now forma
sudo loginctl enable-linger $USER   # start it at boot, and keep it after you log out
```

From a clone of the repository, use `node <clone>/packages/server/bin/forma.js` in place of `forma`.

## For a team

`forma serve` with a data folder is a small multi-user server:

- **Accounts**: email and password (scrypt-hashed), sign-in sessions in HttpOnly cookies.
- **Files**: each person's files and the ones shared with them, on a dashboard.
- **Sharing**: add people by email (can edit / can view), or create links (only the owner sees and manages them). View links work without an account; edit links ask people to sign in and confirm, then add them as editors. Removing someone or deleting a link takes effect immediately, including for people who have the file open.
- **Live collaboration**: everyone in a file sees each other's cursors, selections and which page they're on, and edits merge live.
- **Remote MCP with OAuth**: `https://<server>/mcp` works as a custom connector in claude.ai and ChatGPT (and any remote MCP client). People sign in and approve the app; the connector works on the file they have open, and can list and open their other files. `https://<server>/d/<file id>/mcp` is pinned to one file.
- The built-in chat and Figma import use each person's own keys, stored on the server per person and never sent back to browsers. (Local models aren't offered on a hosted server: they'd mean the server calling into its own network.)

### Running it

```sh
forma serve --data /var/lib/forma --port 7777 --public-url https://forma.example.com
```

| Option                                        |                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `--data <dir>` (or `$FORMA_DATA`)             | where accounts, files and settings live                                             |
| `--public-url <url>` (or `$FORMA_PUBLIC_URL`) | the address people use; it's the OAuth issuer and goes into connector URLs          |
| `--port`, `--host`                            | listening address (default `0.0.0.0:7777`)                                          |
| `--no-signup`                                 | only existing accounts can sign in (create them first, then restart with this flag) |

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
  sessions.json         sign-in sessions, or your devices (token hashes)
  pairing.json          codes for new devices (hashes only), on a personal server
  files.json            files, members, share links
  oauth.json            OAuth clients, and codes and tokens (hashes only)
  files/<id>.forma/    each file: the same folder format as local designs
  users/<id>/settings.json   each person's AI and Figma keys (mode 600)
  users/<id>/chats/     their chats with the AI, by file
```

Back up the data directory. Each file folder can be copied out and opened locally with `forma <folder>`.

## Security notes

- Writes from other sites are refused (SameSite cookies plus an Origin check); OAuth endpoints and MCP use bearer tokens instead of cookies.
- OAuth: dynamic client registration, PKCE (S256), consent shown with the app's name and redirect host, single-use codes (10 min), access tokens (1 h), rotating refresh tokens (60 days). People can disconnect apps from the dashboard.
- Viewers' edits are dropped by the server, not just hidden in the UI; view-only members' agents only get read-only tools.
- URLs that agents or people ask the server to fetch (images, pages to capture, resources a frame loads while rendering) must resolve to public addresses: no localhost, private networks or cloud metadata endpoints. Image downloads check the address they actually connect to; the headless browser used for rendering and capture checks hostnames before its own DNS lookup, so a hostile DNS server could still race that check. If that matters for your network, run the server where it can't reach internal services.
- The editor page has a Content-Security-Policy that only allows its own scripts, and design HTML is sanitized when it's read and again when it's written out.
- Sign-in, sign-up and pairing codes are rate limited.
- A personal server listens on `127.0.0.1` only, unless you set `--host`. Its chat may reach local models and private addresses, since the person asking owns the machine.
