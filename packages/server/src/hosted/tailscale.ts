/**
 * `forma serve --tailscale`: the server on the person's own Tailscale network. Only their devices reach it;
 * nothing is opened to the internet, and Tailscale encrypts what goes over it.
 *
 * It needs nothing set up: the server listens on this machine's Tailscale address. If the network has HTTPS
 * certificates (and lets us use them) it's at an https address too, through `tailscale serve`.
 *
 * Tailscale also knows whose device is asking, so the owner's own devices connect without a code.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

/** The Mac App Store app keeps its command line inside the bundle. */
const MAC_APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
/** The first of these that nothing else uses. */
const PORTS = [443, 8443, 10000];

type Status = {
  BackendState?: string;
  Self?: { DNSName?: string; HostName?: string; TailscaleIPs?: string[] | null; UserID?: number; Tags?: string[] | null };
  CertDomains?: string[] | null;
  CurrentTailnet?: { MagicDNSEnabled?: boolean } | null;
};
type ServeConfig = { Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>; TCP?: Record<string, unknown> };
type Whois = { Node?: { User?: number; Tags?: string[] | null } };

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

export type Tailnet = {
  /** Where to open the server. */
  url: string;
  /** What to type on a phone: this machine's name, or its address if the network has no names. */
  name: string;
  /** This machine's address on the network. */
  address: string;
  /** The addresses the server answers to itself, over plain http: by name and by number. */
  origins: string[];
  /** Whether `url` is https. If not, why. */
  https: boolean;
  why?: string;
  /** Whether the device at this address is signed in to Tailscale as whoever runs this machine. */
  mine: (ip: string | undefined) => Promise<boolean>;
};

/** This machine's place on the tailnet, for a server on `port`. */
export async function joinTailnet(port: number): Promise<Tailnet> {
  const status = JSON.parse(await run(["status", "--json"])) as Status;
  const self = status.Self;
  const address = self?.TailscaleIPs?.find((ip) => ip.includes("."));
  if (status.BackendState !== "Running" || !self || !address)
    throw new Error("Tailscale isn't connected. Run `tailscale up`, then try again.");
  const host = status.CurrentTailnet?.MagicDNSEnabled === false ? "" : (self.DNSName ?? "").replace(/\.$/, "");
  const name = host.split(".")[0] || address;
  const origins = [...new Set([host, name, address])].filter(Boolean).map((h) => `http://${h}:${port}`);
  const secure = await serve(status, host, port);
  return {
    url: secure.url ?? origins[0],
    name,
    address,
    origins,
    https: !!secure.url,
    why: secure.why,
    mine: async (ip) => {
      // A tagged machine belongs to nobody. This machine itself doesn't count: anyone with an account on it could ask.
      if (!ip || !self.UserID || self.Tags?.length || self.TailscaleIPs?.includes(ip)) return false;
      try {
        const { Node } = JSON.parse(await run(["whois", "--json", ip])) as Whois;
        return Node?.User === self.UserID && !Node.Tags?.length;
      } catch {
        return false; // not a device on this network
      }
    },
  };
}

/** Serve 127.0.0.1:<port> over HTTPS on the tailnet, if that's possible here. */
async function serve(status: Status, host: string, port: number): Promise<{ url?: string; why?: string }> {
  // Without certificates `tailscale serve` would wait for someone to visit a page.
  if (!host || !status.CertDomains?.length) return { why: "turn on HTTPS Certificates at https://login.tailscale.com/admin/dns" };
  const target = `http://127.0.0.1:${port}`;
  try {
    const chosen = choosePort(JSON.parse((await run(["serve", "status", "--json"])) || "{}") as ServeConfig, host, target);
    if (!chosen) return { why: `ports ${PORTS.join(", ")} already serve something else (tailscale serve status)` };
    if (!chosen.ready) await run(["serve", "--bg", `--https=${chosen.port}`, target]);
    return { url: `https://${host}${chosen.port === 443 ? "" : `:${chosen.port}`}` };
  } catch (e) {
    const text = (e as Error).message;
    return { why: /access denied|permission/i.test(text) ? "run `sudo tailscale set --operator=$USER` once" : text.split("\n")[0] };
  }
}
