import { describe, expect, it } from "vitest";

import { classifyTarget } from "./classify";

const kindOf = (s: string) => {
  const r = classifyTarget(s);
  return r.ok ? r.target.kind : `error:${r.error}`;
};

describe("classifyTarget", () => {
  it("detects websites and normalizes them", () => {
    const r = classifyTarget("Example.COM/about#team");
    expect(r.ok && r.target).toMatchObject({ kind: "website", normalized: "https://example.com/about" });
    expect(kindOf("https://docs.uniswap.org")).toBe("website");
    const http = classifyTarget("http://example.com");
    expect(http.ok && http.target.warnings[0]).toMatch(/HTTP/);
  });

  it("detects X profiles and posts on both domains", () => {
    expect(classifyTarget("https://twitter.com/VitalikButerin")).toMatchObject({
      ok: true,
      target: { kind: "x_profile", normalized: "https://x.com/VitalikButerin", x: { handle: "VitalikButerin" } },
    });
    expect(classifyTarget("x.com/solana/status/1234567890123?s=20")).toMatchObject({
      ok: true,
      target: { kind: "x_post", x: { handle: "solana", postId: "1234567890123" } },
    });
    expect(kindOf("https://x.com/explore")).toMatch(/^error:/);
  });

  it("detects GitHub repos and owners", () => {
    expect(classifyTarget("https://github.com/ethereum/go-ethereum.git")).toMatchObject({
      ok: true,
      target: { kind: "github_repo", github: { owner: "ethereum", repo: "go-ethereum" } },
    });
    expect(kindOf("github.com/solana-labs")).toBe("github_owner");
    expect(kindOf("https://github.com/settings/profile")).toMatch(/^error:/);
  });

  it("detects contract addresses", () => {
    expect(kindOf("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe("contract_address");
    expect(kindOf("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe("contract_address");
    expect(kindOf("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB4B")).toMatch(/checksum/);
    expect(kindOf("0x1234")).toMatch(/not a valid address length/);
  });

  it("detects token symbols and project names", () => {
    expect(classifyTarget("$pepe")).toMatchObject({ ok: true, target: { kind: "token_symbol", normalized: "$PEPE" } });
    expect(kindOf("ETH")).toBe("token_symbol");
    expect(kindOf("Uniswap Labs")).toBe("project_name");
  });

  it("rejects unsafe or invalid input", () => {
    expect(kindOf("")).toMatch(/^error:/);
    expect(kindOf("a".repeat(600))).toMatch(/too long/);
    expect(kindOf("http://169.254.169.254/latest")).toMatch(/not publicly routable/);
    expect(kindOf("http://localhost")).toMatch(/^error:/);
    expect(kindOf("ftp://example.com")).toMatch(/^error:/);
    expect(kindOf("<script>alert(1)</script>")).toMatch(/^error:/);
    expect(kindOf("abc\u0000def")).toMatch(/control/);
  });
});
