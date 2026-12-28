/**
 * Static (no network) URL safety checks for outbound investigation requests.
 *
 * This is the first SSRF layer. The second layer lives in `safe-fetch.ts`,
 * which re-validates every resolved IP at connect time so DNS rebinding and
 * redirects to internal hosts are also blocked.
 */
import { blockedIpReason, parseIPv4, parseIPv6 } from "./ip";

export const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
export const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home.arpa",
  ".corp",
];

export class UnsafeUrlError extends Error {
  constructor(
    message: string,
    public readonly reason: string,
  ) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string; message: string };

/** Hostname as it appears in URL.hostname, with IPv6 brackets removed. */
export function bareHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function checkUrl(input: string | URL): UrlCheck {
  let url: URL;
  try {
    url = typeof input === "string" ? new URL(input) : new URL(input.href);
  } catch {
    return { ok: false, reason: "invalid-url", message: "That doesn't look like a valid URL." };
  }

  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    return { ok: false, reason: "protocol", message: `Only http and https URLs can be scanned (got ${url.protocol}).` };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "credentials", message: "URLs containing credentials are not allowed." };
  }
  if (!ALLOWED_PORTS.has(url.port)) {
    return { ok: false, reason: "port", message: `Port ${url.port} is not allowed. Use 80, 443, 8080 or 8443.` };
  }

  const host = bareHostname(url).replace(/\.$/, "");
  if (!host) return { ok: false, reason: "invalid-url", message: "The URL has no hostname." };

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, reason: "internal-host", message: "Internal or local hostnames cannot be scanned." };
  }

  if (parseIPv4(host) || parseIPv6(host)) {
    const reason = blockedIpReason(host);
    if (reason) {
      return { ok: false, reason: "private-ip", message: `This address is not publicly routable (${reason}).` };
    }
  } else if (!host.includes(".")) {
    // Single-label names resolve via local search domains; never public sites.
    return { ok: false, reason: "internal-host", message: "Single-label hostnames cannot be scanned." };
  }

  return { ok: true, url };
}

export function assertSafeUrl(input: string | URL): URL {
  const result = checkUrl(input);
  if (!result.ok) throw new UnsafeUrlError(result.message, result.reason);
  return result.url;
}
