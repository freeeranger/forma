/**
 * Fetching URLs that agents or people give us (images, pages to capture).
 * On a hosted server those requests must not reach private networks, so
 * hosts are resolved and private, loopback and link-local addresses are
 * refused unless private access is explicitly allowed (local mode).
 *
 * fetchPublic checks the address it actually connects to. Headless Chromium
 * (render, capture) can only check before its own lookup, so a hostile DNS
 * server could still race those checks (a known, documented limit).
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";

/** Loopback, private, link-local, CGNAT, unspecified and multicast ranges (v4 and v6, incl. IPv4-mapped). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v6 = ip.toLowerCase().replace(/%.*$/, "");
  const embedded = /^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (embedded) return isPrivateAddress(embedded[1]);
  // new URL() normalizes [::ffff:127.0.0.1] to ::ffff:7f00:1, so the hex form matters.
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (v6 === "::" || v6 === "::1") return true;
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) can wrap any IPv4 address: refuse them outright.
  if (v6.startsWith("64:ff9b:") || /^2002:/.test(v6)) return true;
  const first = parseInt(v6.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00;
}

/** Does a hostname resolve only to public addresses? (false when it doesn't resolve) */
export async function isPublicHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  try {
    const addrs = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
    return addrs.length > 0 && !addrs.some(isPrivateAddress);
  } catch {
    return false;
  }
}

/** Throw unless `raw` is an http(s) URL whose host resolves only to public addresses. */
export async function assertPublicUrl(raw: string, allowPrivate = false): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${raw}" isn't a valid URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http(s) URLs are allowed.");
  if (!allowPrivate && !(await isPublicHost(url.hostname))) {
    throw new Error(`Refusing to fetch ${url.hostname}: it resolves to a private or local network address.`);
  }
  return url;
}

/**
 * A DNS lookup that refuses private addresses. Used for the actual
 * connection, so a hostname can't pass the check with one answer and then
 * connect to another (DNS rebinding).
 */
function guardedLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, "", 0);
      const list = addresses as LookupAddress[];
      if (!allowPrivate && (!list.length || list.some((a) => isPrivateAddress(a.address)))) {
        return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: "EPRIVATE" }), "", 0);
      }
      if (options.all) (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      else callback(null, list[0].address, list[0].family);
    });
  };
}

/** GET a URL (following redirects safely) with a size limit. */
export async function fetchPublic(
  raw: string,
  opts: { allowPrivate?: boolean; maxBytes?: number; accept?: string; timeoutMs?: number; referer?: string } = {},
): Promise<{ data: Buffer; contentType: string; url: string }> {
  const max = opts.maxBytes ?? 25 * 1024 * 1024;
  const allowPrivate = !!opts.allowPrivate;
  let current = raw;
  for (let hop = 0; hop < 5; hop++) {
    const url = await assertPublicUrl(current, allowPrivate);
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        url,
        {
          // Referer: some sites serve fonts and images only to their own pages.
          headers: { accept: opts.accept ?? "*/*", "user-agent": "design-canvas", ...(opts.referer ? { referer: opts.referer } : {}) },
          lookup: guardedLookup(allowPrivate),
          timeout: opts.timeoutMs ?? 20_000,
        },
        resolve,
      );
      req.on("timeout", () => req.destroy(new Error(`${url.host} took too long to answer.`)));
      req.on("error", (e: NodeJS.ErrnoException) =>
        reject(
          e.code === "EPRIVATE" ? new Error(`Refusing to fetch ${url.hostname}: it resolves to a private or local network address.`) : e,
        ),
      );
      req.end();
    });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, url).href;
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      throw new Error(`${url.host} answered ${status} ${res.statusMessage ?? ""}.`.trim());
    }
    if (Number(res.headers["content-length"] ?? 0) > max) {
      res.destroy();
      throw new Error(`The file is larger than ${Math.round(max / 1024 / 1024)} MB.`);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += (chunk as Buffer).length;
      if (size > max) {
        res.destroy();
        throw new Error(`The file is larger than ${Math.round(max / 1024 / 1024)} MB.`);
      }
      chunks.push(chunk as Buffer);
    }
    return { data: Buffer.concat(chunks), contentType: String(res.headers["content-type"] ?? ""), url: url.href };
  }
  throw new Error("Too many redirects.");
}
