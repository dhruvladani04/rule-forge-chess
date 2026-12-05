import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * SSRF guard for user-supplied endpoints in proxy mode (13): HTTPS only, no credentials, and every
 * address the host resolves to must be public. Pass as `Runtime.urlGuard`; requests in proxy mode
 * also never follow redirects (http.ts). Server-only (Node built-ins), exported as @rf/ai/server.
 */
export class BlockedUrlError extends Error {
  constructor(reason: string) {
    super(`This endpoint is not allowed: ${reason}.`);
    this.name = "BlockedUrlError";
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}

const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata (169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

export function isPrivateIPv6(ip: string): boolean {
  const a = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (a === "::" || a === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped?.[1]) return isPrivateIPv4(mapped[1]);
  const first = parseInt(a.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (a.startsWith("64:ff9b:") || a.startsWith("2001:db8:")) return true; // NAT64, documentation
  return false;
}

export const isPrivateIp = (ip: string) =>
  isIP(ip) === 4 ? isPrivateIPv4(ip) : isIP(ip) === 6 ? isPrivateIPv6(ip) : true;

export type Resolver = (host: string) => Promise<{ address: string }[]>;

const defaultResolver: Resolver = (host) => lookup(host, { all: true, verbatim: true });

/** Build a urlGuard; inject a resolver in tests. */
export function makeUrlGuard(resolve: Resolver = defaultResolver) {
  return async function assertPublicUrl(raw: string): Promise<void> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new BlockedUrlError("invalid URL");
    }
    if (url.protocol !== "https:") throw new BlockedUrlError("only https is allowed");
    if (url.username || url.password) throw new BlockedUrlError("credentials in URL");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (/^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host))
      throw new BlockedUrlError("internal host name");
    const addrs = isIP(host) ? [{ address: host }] : await resolve(host).catch(() => []);
    if (addrs.length === 0) throw new BlockedUrlError("host does not resolve");
    // Every resolved address must be public (defeats DNS answers that mix in a private IP).
    if (addrs.some((a) => isPrivateIp(a.address)))
      throw new BlockedUrlError("private or reserved address");
  };
}

export const assertPublicUrl = makeUrlGuard();
