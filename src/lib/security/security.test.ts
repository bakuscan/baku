import { describe, expect, it } from "vitest";

import { blockedIpReason, isPublicIp, parseIPv6 } from "./ip";
import { createGuardedLookup, safeFetch } from "./safe-fetch";
import { checkUrl } from "./url-guard";

describe("ip classification", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "2002:c0a8:0101::1",
    "[::1]",
  ])("blocks %s", (ip) => {
    expect(blockedIpReason(ip)).not.toBeNull();
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });

  it("treats garbage as blocked", () => {
    expect(isPublicIp("not-an-ip")).toBe(false);
    expect(isPublicIp("1.2.3")).toBe(false);
    expect(isPublicIp("01.2.3.4")).toBe(false);
  });

  it("parses IPv6 forms", () => {
    expect(parseIPv6("2001:db8::1")).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(parseIPv6("1:2:3:4:5:6:7:8:9")).toBeNull();
    expect(parseIPv6("1::2::3")).toBeNull();
    expect(parseIPv6("fe80::1%eth0")).toBeNull();
  });
});

describe("checkUrl", () => {
  it.each([
    ["ftp://example.com", "protocol"],
    ["file:///etc/passwd", "protocol"],
    ["javascript:alert(1)", "protocol"],
    ["http://user:pass@example.com", "credentials"],
    ["http://localhost:3000", "port"],
    ["http://localhost", "internal-host"],
    ["http://foo.localhost", "internal-host"],
    ["http://metadata.google.internal", "internal-host"],
    ["http://169.254.169.254/latest/meta-data", "private-ip"],
    ["http://127.0.0.1", "private-ip"],
    ["http://2130706433", "private-ip"], // decimal form of 127.0.0.1
    ["http://0x7f.1", "private-ip"], // hex shorthand
    ["http://[::1]/", "private-ip"],
    ["http://[::ffff:169.254.169.254]/", "private-ip"],
    ["http://intranet", "internal-host"],
    ["https://example.com:22", "port"],
  ])("rejects %s (%s)", (url, reason) => {
    const r = checkUrl(url);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });

  it.each(["https://example.com", "http://example.com:8080/path?q=1", "https://8.8.8.8/"])("accepts %s", (url) => {
    expect(checkUrl(url).ok).toBe(true);
  });
});

describe("guarded DNS lookup", () => {
  const run = (addresses: { address: string; family: number }[], all = false) =>
    new Promise<{ err: Error | null; result: unknown }>((resolve) => {
      const lookup = createGuardedLookup(async () => addresses);
      lookup("example.com", { all }, (err, address) => resolve({ err, result: address }));
    });

  it("passes public addresses through", async () => {
    const { err, result } = await run([{ address: "93.184.216.34", family: 4 }]);
    expect(err).toBeNull();
    expect(result).toBe("93.184.216.34");
  });

  it("rejects when any resolved address is private (rebinding defence)", async () => {
    const { err } = await run(
      [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
      true,
    );
    expect(err?.name).toBe("UnsafeUrlError");
  });
});

describe("safeFetch", () => {
  it("refuses private literals before any network access", async () => {
    await expect(safeFetch("http://127.0.0.1/")).rejects.toThrow(/not publicly routable/);
  });

  it("refuses hostnames resolving to private addresses at connect time", async () => {
    const resolver = async () => [{ address: "192.168.0.10", family: 4 }];
    const err = await safeFetch("http://rebind.example.com/", { resolver, timeoutMs: 5000 }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    const chain = [err, err.cause, err.cause?.cause].filter(Boolean).map((e: Error) => e.message).join(" | ");
    expect(chain).toMatch(/non-public address/);
  });
});
