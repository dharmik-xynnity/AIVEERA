import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/**
 * Outbound requests to addresses an organization types in (LMS key sets and APIs, AV-79) must not reach the
 * server's own network: loopback, private ranges, link-local (cloud metadata at 169.254.169.254) and the like.
 * Outside production these are allowed, so a local Moodle or a test double works in development.
 */

export class BlockedHostError extends Error {}

export const privateNetworkAllowed = () => process.env.NODE_ENV !== "production";

function ipv4Private(ip: string): boolean {
  const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 // this network, private, loopback, multicast and reserved
    || (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    || (a === 169 && b === 254) // link-local, cloud metadata
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2)) // IETF protocol assignments, TEST-NET-1
    || (a === 198 && (b === 18 || b === 19)) // benchmarking
    || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113); // TEST-NET-2/3
}

/** The IPv4 address an IPv6 address carries (mapped ::ffff:a.b.c.d, NAT64 64:ff9b::), if any. */
function embeddedIpv4(ip: string): string | null {
  const m = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(ip);
  if (!m) return null;
  if (m[1]) return m[1];
  const hi = Number.parseInt(m[2]!, 16);
  const lo = Number.parseInt(m[3]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** True for addresses that are not on the public internet. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const kind = net.isIP(ip);
  if (kind === 4) return ipv4Private(ip);
  if (kind !== 6) return true; // not an address at all: refuse
  const v4 = embeddedIpv4(ip);
  if (v4) return ipv4Private(v4);
  return ip === "::" || ip === "::1"
    || /^f[cd]/.test(ip) // unique local fc00::/7
    || /^fe[89ab]/.test(ip) // link-local fe80::/10
    || /^ff/.test(ip) // multicast
    || /^2001:db8:/.test(ip); // documentation
}

/** True when a URL's host name is itself a private address or a local-only name. */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (net.isIP(host)) return isPrivateAddress(host);
  return !host || host === "localhost" || /\.(localhost|local|internal|intranet|lan|home\.arpa)$/.test(host) || !host.includes(".");
}

const blocked = (host: string) => new BlockedHostError(`The address ${host} is on a private network, which is not allowed.`);

const checked = new Map<string, number>();
const CHECK_TTL_MS = 5 * 60_000;

/**
 * Throws BlockedHostError unless the URL's host is public: the name itself, and every address it resolves to.
 * Results are cached for a few minutes. Does nothing outside production.
 */
export async function assertPublicUrl(url: string | URL): Promise<void> {
  if (privateNetworkAllowed()) return;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new BlockedHostError("The address is not a valid URL.");
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateHostname(host)) throw blocked(host);
  if (net.isIP(host)) return;
  if ((checked.get(host) ?? 0) > Date.now()) return;
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch {
    throw new BlockedHostError(`The address ${host} could not be found.`);
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw blocked(host);
  if (checked.size > 500) checked.clear();
  checked.set(host, Date.now() + CHECK_TTL_MS);
}

/** A DNS lookup that refuses private addresses, for http(s) agents: checked at connect time, so a name cannot change its answer after the check. */
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as dns.LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return callback(blocked(hostname), "", 4);
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

let agents: { http: http.Agent; https: https.Agent } | null = null;

/** An agent for node:http(s) requests to `url` that cannot connect to private addresses; undefined outside production. */
export function publicAgent(url: URL): http.Agent | undefined {
  if (privateNetworkAllowed()) return undefined;
  agents ??= { http: new http.Agent({ lookup: guardedLookup }), https: new https.Agent({ lookup: guardedLookup }) };
  return url.protocol === "http:" ? agents.http : agents.https;
}
