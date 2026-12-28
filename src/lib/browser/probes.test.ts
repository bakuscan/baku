import { describe, expect, it } from "vitest";

import { isSetupRead, judgeGoogleResponse, loginsFromLabels, screenReacted } from "./probes";

describe("Google sign-in verdict", () => {
  it("treats Google's OAuth error page as broken and decodes the reason", () => {
    // Real redirect for an unknown client id: authError is base64 of a protobuf holding "invalid_client".
    const authError = Buffer.from("\n\x0einvalid_client\x12\x1fThe OAuth client was not found.").toString("base64");
    const v = judgeGoogleResponse(`https://accounts.google.com/signin/oauth/error?authError=${authError}&client_id=x`, "<html></html>", 200);
    expect(v.works).toBe(false);
    expect(v.error).toMatch(/invalid_client/);
  });

  it("accepts a sign-in page as working", () => {
    expect(judgeGoogleResponse("https://accounts.google.com/v3/signin/identifier?flowName=GeneralOAuthFlow", "", 200)).toEqual({ works: true, error: null });
    expect(judgeGoogleResponse("https://accounts.google.com/x", "<title>Sign in - Google Accounts</title>", 200).works).toBe(true);
  });

  it("flags redirect mismatches and HTTP errors", () => {
    expect(judgeGoogleResponse("https://accounts.google.com/x", "Error 400: redirect_uri_mismatch", 400).error).toMatch(/redirect_uri_mismatch/);
    expect(judgeGoogleResponse("https://accounts.google.com/x", "", 500)).toEqual({ works: false, error: "Google answered HTTP 500" });
  });

  it("is undecided when nothing is recognisable", () => {
    expect(judgeGoogleResponse("https://accounts.google.com/x", "<html>?</html>", 200)).toEqual({ works: null, error: null });
  });
});

describe("sign-in methods from button labels", () => {
  it("recognises wallet, Google and other providers, including bare provider names", () => {
    const l = loginsFromLabels(["Connect Wallet", "Google", "Continue with Discord", "Apple", "Buy now"]);
    expect(l.wallet).toBe(true);
    expect(l.google).toBe(true);
    expect(l.others).toEqual(expect.arrayContaining(["Discord", "Apple"]));
  });

  it("does not mistake unrelated buttons for sign-in", () => {
    const l = loginsFromLabels(["Google Play", "Docs", "Swap"]);
    expect(l).toMatchObject({ wallet: false, google: false, others: [] });
  });
});

describe("wallet sign-in", () => {
  const config = "https://authproxy.turnkey.com/v1/wallet_kit_config";
  const screen = { url: "https://a.io/", lines: ["Sign in", "$1.02"], dialogs: 0 };

  it("lets through only empty reads of known login settings", () => {
    expect(isSetupRead("POST", config, null)).toBe(true);
    expect(isSetupRead("POST", config, '{"email":"a@b.c"}')).toBe(false);
    expect(isSetupRead("POST", `${config}?x=1`, null)).toBe(false);
    expect(isSetupRead("PUT", config, null)).toBe(false);
    expect(isSetupRead("POST", "https://authproxy.turnkey.com/v1/signup", null)).toBe(false);
  });

  it("calls a button dead only when nothing a person would notice changed", () => {
    expect(screenReacted(screen, { ...screen, lines: ["Sign in", "$1.03"] })).toBe(false);
    expect(screenReacted(screen, { ...screen, dialogs: 1 })).toBe(true);
    expect(screenReacted(screen, { ...screen, lines: [...screen.lines, "Continue with a wallet"] })).toBe(true);
    expect(screenReacted(screen, { ...screen, url: "https://a.io/login" })).toBe(true);
  });
});
