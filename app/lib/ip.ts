/**
 * IP addresses and home-network entries (IPv4, IPv6, CIDR ranges) on top of
 * ipaddr.js, shared by the request guard and the settings forms.
 *
 * The house rules on top of the library:
 * - IPv4 must be the usual dotted quad (no "1.2.3" or hex shorthands).
 * - IPv4-mapped IPv6 (::ffff:192.0.2.1) counts as the IPv4 address.
 * - Zone ids (fe80::1%eth0) never appear in public addresses: rejected.
 * - Invalid entries never match anything.
 */
import ipaddr from "ipaddr.js";

export type IpAddress = ipaddr.IPv4 | ipaddr.IPv6;
type Range = [IpAddress, number];

const PREFIX = /^\d{1,3}$/;

/** One address, or null. Accepts IPv6 in brackets. */
export function parseIp(input: string): IpAddress | null {
  const value = input.trim().replace(/^\[(.*)\]$/, "$1");
  if (ipaddr.IPv4.isValidFourPartDecimal(value)) return ipaddr.IPv4.parse(value);
  if (value.includes("%") || !ipaddr.IPv6.isValid(value)) return null;
  return ipaddr.process(value);
}

const bitsOf = (address: IpAddress) => (address.kind() === "ipv4" ? 32 : 128);

/** An address or a CIDR range as [network, prefix length], or null. */
function parseRange(entry: string): Range | null {
  const [addressPart, prefixPart, ...extra] = entry.trim().split("/");
  if (addressPart === undefined || extra.length > 0) return null;
  const address = parseIp(addressPart);
  if (!address) return null;
  if (prefixPart === undefined) return [address, bitsOf(address)];
  const prefix = Number(prefixPart.trim());
  if (!PREFIX.test(prefixPart.trim()) || prefix > bitsOf(address)) return null;
  return [address, prefix];
}

/** Splits a comma-separated list (the old ALLOWED_IPS format) into trimmed entries. */
export function splitAllowList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** True when a client address falls inside any of the entries. */
export function matchesAllowList(address: string, entries: readonly string[]): boolean {
  const client = parseIp(address);
  if (!client) return false;
  return entries.some((entry) => {
    const range = parseRange(entry);
    return range !== null && range[0].kind() === client.kind() && client.match(range);
  });
}

function networkOf([address, prefix]: Range): IpAddress {
  const cidr = `${address.toString()}/${prefix}`;
  return address.kind() === "ipv4" ? ipaddr.IPv4.networkAddressFromCIDR(cidr) : ipaddr.IPv6.networkAddressFromCIDR(cidr);
}

/**
 * The canonical spelling of an entry: an address (IPv6 compressed, lowercase)
 * or `network/prefix`, so one network can't be saved twice in two spellings.
 */
export function normalizeEntry(entry: string): string | null {
  const range = parseRange(entry);
  if (!range) return null;
  const [address, prefix] = range;
  if (prefix === bitsOf(address)) return address.toString();
  return `${networkOf(range).toString()}/${prefix}`;
}

/**
 * The entry for "this is my home network", from the visitor's address. IPv4
 * as-is. IPv6 as its /64: home routers hand each device its own address
 * inside one /64, and devices rotate them.
 */
export function homeNetworkFor(address: string): string | null {
  const client = parseIp(address);
  if (!client) return null;
  if (client.kind() === "ipv4") return client.toString();
  return `${networkOf([client, 64]).toString()}/64`;
}
