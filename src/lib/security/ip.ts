/**
 * Isomorphic IP address parsing and classification.
 *
 * Used by the SSRF guard to decide whether an address is safe to connect to.
 * Written without `node:net` so the same rules run in the browser (form
 * validation) and on the server (fetch-time enforcement).
 */

export type IpVersion = 4 | 6;

export function parseIPv4(input: string): number[] | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    // Strict dotted-decimal only. Legacy forms (octal, hex, shorthand) are
    // normalised away by the WHATWG URL parser before reaching this point.
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    octets.push(n);
  }
  return octets;
}

/** Parses an IPv6 address into eight 16-bit groups. Zone IDs are rejected. */
export function parseIPv6(input: string): number[] | null {
  let addr = input;
  if (addr.startsWith("[") && addr.endsWith("]")) addr = addr.slice(1, -1);
  if (addr.includes("%")) return null;
  if (!/^[0-9a-fA-F:.]+$/.test(addr)) return null;

  // Embedded IPv4 tail (e.g. ::ffff:127.0.0.1) is rewritten as two hex groups.
  const lastColon = addr.lastIndexOf(":");
  if (lastColon === -1) return null;
  const maybeV4 = addr.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    const v4 = parseIPv4(maybeV4);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColon = addr.split("::");
  if (doubleColon.length > 2) return null;

  const parseGroups = (s: string): number[] | null => {
    if (s === "") return [];
    const groups = s.split(":");
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  const needed = 8;
  let groups: number[];
  if (doubleColon.length === 2) {
    const head = parseGroups(doubleColon[0]);
    const rest = parseGroups(doubleColon[1]);
    if (!head || !rest) return null;
    const fill = needed - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...new Array(fill).fill(0), ...rest];
  } else {
    const all = parseGroups(addr);
    if (!all || all.length !== needed) return null;
    groups = all;
  }
  return groups;
}

export function ipVersion(input: string): IpVersion | null {
  if (parseIPv4(input)) return 4;
  if (parseIPv6(input)) return 6;
  return null;
}

function inV4Range(o: number[], base: [number, number, number, number], bits: number): boolean {
  const ip = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const b = ((base[0] << 24) | (base[1] << 16) | (base[2] << 8) | base[3]) >>> 0;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (b & mask);
}

/** Non-public IPv4 ranges (RFC 6890 special-purpose registry and friends). */
const BLOCKED_V4: Array<[[number, number, number, number], number, string]> = [
  [[0, 0, 0, 0], 8, "this-network"],
  [[10, 0, 0, 0], 8, "private"],
  [[100, 64, 0, 0], 10, "carrier-grade-nat"],
  [[127, 0, 0, 0], 8, "loopback"],
  [[169, 254, 0, 0], 16, "link-local / cloud metadata"],
  [[172, 16, 0, 0], 12, "private"],
  [[192, 0, 0, 0], 24, "ietf-protocol"],
  [[192, 0, 2, 0], 24, "documentation"],
  [[192, 88, 99, 0], 24, "6to4-relay"],
  [[192, 168, 0, 0], 16, "private"],
  [[198, 18, 0, 0], 15, "benchmarking"],
  [[198, 51, 100, 0], 24, "documentation"],
  [[203, 0, 113, 0], 24, "documentation"],
  [[224, 0, 0, 0], 4, "multicast"],
  [[240, 0, 0, 0], 4, "reserved"],
];

export function classifyIPv4(octets: number[]): string | null {
  for (const [base, bits, label] of BLOCKED_V4) {
    if (inV4Range(octets, base, bits)) return label;
  }
  return null;
}

export function classifyIPv6(groups: number[]): string | null {
  const allZeroUntil = (n: number) => groups.slice(0, n).every((g) => g === 0);
  if (groups.every((g) => g === 0)) return "unspecified";
  if (allZeroUntil(7) && groups[7] === 1) return "loopback";
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d
  if (allZeroUntil(5) && (groups[5] === 0xffff || groups[5] === 0)) {
    const v4 = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
    return classifyIPv4(v4) ?? (groups[5] === 0 ? "ipv4-compatible" : null);
  }
  // NAT64 64:ff9b::/96 embeds an IPv4 address.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    const v4 = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
    return classifyIPv4(v4) ? "nat64-embedded-private" : null;
  }
  // 6to4 2002::/16 embeds an IPv4 address in groups 1-2.
  if (groups[0] === 0x2002) {
    const v4 = [groups[1] >> 8, groups[1] & 0xff, groups[2] >> 8, groups[2] & 0xff];
    return classifyIPv4(v4) ? "6to4-embedded-private" : null;
  }
  if ((groups[0] & 0xfe00) === 0xfc00) return "unique-local";
  if ((groups[0] & 0xffc0) === 0xfe80) return "link-local";
  if ((groups[0] & 0xffc0) === 0xfec0) return "site-local";
  if ((groups[0] & 0xff00) === 0xff00) return "multicast";
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return "documentation";
  if (groups[0] === 0x0100 && groups.slice(1, 4).every((g) => g === 0)) return "discard";
  return null;
}

/**
 * Returns a reason string if the IP must not be contacted, or null when it is
 * a public unicast address. Unparseable input is treated as blocked.
 */
export function blockedIpReason(ip: string): string | null {
  const v4 = parseIPv4(ip);
  if (v4) return classifyIPv4(v4);
  const v6 = parseIPv6(ip);
  if (v6) return classifyIPv6(v6);
  return "unparseable-ip";
}

export function isPublicIp(ip: string): boolean {
  return blockedIpReason(ip) === null;
}
