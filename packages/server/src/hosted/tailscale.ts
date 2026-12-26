/**
 * `forma serve --tailscale`: put the server on the person's own Tailscale network, over HTTPS, with
 * `tailscale serve`. Only their devices reach it; nothing is opened to the internet. The server itself
 * listens on 127.0.0.1 and Tailscale passes requests on.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

/** The Mac App Store app keeps its command line inside the bundle. */
const MAC_APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
/** The first of these that nothing else uses. */
const PORTS = [443, 8443, 10000];

type Status = { BackendState?: string; Self?: { DNSName?: string }; CertDomains?: string[] | null };
type ServeConfig = { Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>; TCP?: Record<string, unknown> };

const command = () => process.env.FORMA_TAILSCALE_BIN ?? (process.platform === "darwin" && existsSync(MAC_APP) ? MAC_APP : "tailscale");

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command(), args, { timeout: 20_000 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        return reject(new Error("Tailscale isn't installed on this computer. Get it at https://tailscale.com/download, then try again."));
      reject(new Error((stderr || stdout || err.message).trim()));
    });
  });
}

/** Which HTTPS port to serve on: the one that already points at us, else a free one. Never one that serves something else. */
export function choosePort(config: ServeConfig, host: string, target: string): { port: number; ready: boolean } | null {
  const root = (port: number) => config.Web?.[`${host}:${port}`]?.Handlers;
  const ours = PORTS.find((p) => root(p)?.["/"]?.Proxy === target);
  if (ours) return { port: ours, ready: true };
  const free = PORTS.find((p) => !root(p) && !config.TCP?.[p]);
  return free ? { port: free, ready: false } : null;
}

/** Serve 127.0.0.1:<port> on the tailnet. Resolves with the address to open, or says what's missing. */
export async function serveOnTailnet(port: number): Promise<string> {
  const status = JSON.parse(await run(["status", "--json"])) as Status;
  const host = status.Self?.DNSName?.replace(/\.$/, "");
  if (status.BackendState !== "Running" || !host) throw new Error("Tailscale isn't connected. Run `tailscale up`, then try again.");
  // Without certificates `tailscale serve` would wait for someone to visit a page: say so instead.
  if (!status.CertDomains?.length)
    throw new Error(
      "Your Tailscale network has no HTTPS certificates yet. Turn on MagicDNS and HTTPS Certificates at https://login.tailscale.com/admin/dns, then try again.",
    );
  const target = `http://127.0.0.1:${port}`;
  const chosen = choosePort(JSON.parse((await run(["serve", "status", "--json"])) || "{}") as ServeConfig, host, target);
  if (!chosen) throw new Error(`Tailscale already serves something else on ports ${PORTS.join(", ")}. See \`tailscale serve status\`.`);
  if (!chosen.ready) {
    try {
      await run(["serve", "--bg", `--https=${chosen.port}`, target]);
    } catch (e) {
      const text = (e as Error).message;
      if (/access denied|permission/i.test(text))
        throw new Error("Tailscale needs your permission once. Run `sudo tailscale set --operator=$USER`, then try again.");
      throw new Error(`Tailscale couldn't serve Forma: ${text}`);
    }
  }
  return `https://${host}${chosen.port === 443 ? "" : `:${chosen.port}`}`;
}
