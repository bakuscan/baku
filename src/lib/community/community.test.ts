import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { freshDb } from "../../../tests/db";
import type { Database } from "../db/client";
import { HttpError } from "../http/client";
import type { XUser } from "../providers/social";
import { collectMentions, hideCommunityCall, listCommunityCalls, runBotOnce, sendReplies, startScans } from "./bot";
import { POST_LIMIT, composeFailure, composeReply, postLength, safeTarget } from "./reply";
import { targetOf } from "./target";
import { BotLoginError, botCredentials, botSession, type TokenFetch } from "./x-auth";
import type { BotApi, MentionBatch, MentionPost } from "./x-client";

const BOT = "999";
const user = (id: string, username: string, url?: string): XUser => ({ id, username, name: username.toUpperCase(), url });
const post = (id: string, text: string, extra: Partial<MentionPost> = {}): MentionPost => ({ id, text, author_id: "1", created_at: new Date().toISOString(), conversation_id: id, ...extra });
const link = (url: string) => ({ urls: [{ expanded_url: url }] });
const batch = (posts: MentionPost[], related: MentionPost[] = [], users: XUser[] = [user("1", "alice")]): MentionBatch => ({
  posts,
  related: new Map(related.map((r) => [r.id, r])),
  users: new Map(users.map((u) => [u.id, u])),
});

describe("targetOf", () => {
  const at = (p: MentionPost, related: MentionPost[] = [], users?: XUser[], inThread = false) => targetOf(p, batch([p], related, users), { id: BOT, handle: "bakubots", inThread });
  const project = user("2", "coolcoin", "https://t.co/x");
  const person = user("3", "bob");
  const under = (author: string, text: string, extra: Partial<MentionPost> = {}) => post("5", text, { author_id: author, ...extra });
  const reply = (text: string, extra: Partial<MentionPost> = {}) => post("6", text, { referenced_tweets: [{ type: "replied_to", id: "5" }], ...extra });

  it("prefers a contract, then a link, then a symbol", () => {
    const address = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";
    expect(at(post("1", `@bakubots $UNI https://t.co/a (${address})?`, { entities: link("https://uniswap.org/") }))).toBe(address);
    expect(at(post("1", "@bakubots $UNI https://t.co/a", { entities: link("https://uniswap.org/") }))).toBe("https://uniswap.org/");
    expect(at(post("1", "@bakubots is $UNI ok, it cost $100"))).toBe("$UNI");
    expect(at(post("1", "@bakubots check scam[.]site please"))).toBe("https://scam.site/");
  });

  it("ignores internal addresses, chat links and attached media", () => {
    expect(at(post("1", "@bakubots https://t.co/a", { entities: link("http://169.254.169.254/latest") }))).toBeNull();
    expect(at(post("1", "@bakubots https://t.co/a", { entities: link("https://t.me/group") }))).toBeNull();
    expect(at(post("1", "@bakubots https://t.co/a", { entities: link("https://x.com/alice/status/1/photo/1") }))).toBeNull();
  });

  it("reads the post it was called under, then that post's author", () => {
    expect(at(reply("@coolcoin @bakubots"), [under("2", "Mint now", { entities: link("https://coolcoin.xyz/") })], [user("1", "alice"), project])).toBe("https://coolcoin.xyz/");
    expect(at(reply("@coolcoin @bakubots real?"), [under("2", "gm")], [user("1", "alice"), project])).toBe("https://x.com/coolcoin");
  });

  it("does not score private people", () => {
    expect(at(reply("@bob @bakubots"), [under("3", "gm")], [user("1", "alice"), person])).toBeNull();
    expect(at(post("1", "@bakubots check @bob"), [], [user("1", "alice"), person])).toBeNull();
    expect(at(post("1", "@bakubots check @coolcoin"), [], [user("1", "alice"), project])).toBe("https://x.com/coolcoin");
  });

  it("stays out of chatter in threads it has already answered", () => {
    const related = [under("2", "gm")];
    const users = [user("1", "alice"), project];
    expect(at(reply("@coolcoin @bakubots lol told you"), related, users, true)).toBeNull();
    expect(at(reply("@coolcoin @bakubots hey @bakubots again"), related, users, true)).toBe("https://x.com/coolcoin");
    expect(at(reply("@bakubots thanks"), [under(BOT, "site.com 60/100")], users)).toBeNull();
  });
});

describe("replies", () => {
  it("fits the limit and drops the least important lines first", () => {
    const text = composeReply({
      target: "https://example.com/x?ref=1", score: 41.6, verdict: "LIKELY LARP", asked: 3,
      findings: [...Array.from({ length: 5 }, (_, i) => ({ title: `${i} ${"long ".repeat(30)}`, severity: "high" })), { title: "Good", severity: "positive" }],
      reportUrl: `https://baku.example/report/${"a".repeat(36)}?token=${"b".repeat(32)}`,
    });
    expect(postLength(text)).toBeLessThanOrEqual(POST_LIMIT);
    expect(text).toContain("example[.]com");
    expect(text).toContain("Likely LARP, 42/100.");
    expect(text).not.toContain("long"); // a title with no wording of its own is left out
    expect(text).toContain("What I found: https://baku.example/report/");
  });

  it("carries no mentions, tags or live links out of a hostile report", () => {
    const text = composeReply({ target: "$RUG", score: null, verdict: "UNCLEAR", asked: 1, reportUrl: null, findings: [{ title: "Contradicted claim: \"@elonmusk backs $RUG #moon https://scam.site\"", severity: "high" }] });
    expect(text).not.toMatch(/[@#$]\w|https?:|scam\.site/);
    expect(text).toContain("not enough evidence");
  });

  it("never writes a contract address or a ticker", () => {
    const evm = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";
    const sol = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    expect(safeTarget(evm)).toBe("this contract");
    expect(safeTarget(sol)).toBe("this contract");
    expect(safeTarget("$UNI")).toBe("this token");
    expect(safeTarget(`https://pump.fun/coin/${sol}`)).toBe("pump[.]fun");
    for (const target of [evm, sol, "$UNI", `https://dex.example/${evm}`]) {
      const text = composeReply({
        target, score: 50, verdict: "PARTLY REAL", asked: 2, reportUrl: null,
        findings: [{ title: `Claim: buy $UNI at ${evm}`, severity: "high" }, { title: `Paid by ${sol}`, severity: "high" }, { title: "Owner 0x1f98…F984 raised $5M", severity: "medium" }],
      });
      for (const s of [text, composeFailure(target)]) expect(s).not.toMatch(/\$|UNI|0x|1f98|F984|JUP|DvCN/i);
      expect(text).toContain("Partly real, 50/100.");
    }
  });

  it("tells what it saw, and fits even with every finding", () => {
    const base = { target: "https://larpcheck.app/c/kN4Y/partly-real", score: 56.9, verdict: "PARTLY REAL", coverage: 0.5, asked: 1, seed: "a", reportUrl: `https://baku.bot/report/${"a".repeat(36)}?token=${"b".repeat(32)}` };
    const text = composeReply({ ...base, findings: [{ title: "X account is less than a day old", severity: "medium" }, { title: "All 39 pages checked load and show real content", severity: "positive" }] });
    expect(text).toMatch(/39 pages of larpcheck\[\.\]app\. Every page loads fine\. But its X account is less than a day old\. I could only check 50%/);
    expect(text).toContain("Partly real, 57/100.");
    const titles = ["Honeypot: selling is blocked (confirmed by two sources)", "Deployer launched 14 other tokens; 12 now have almost no liquidity", "Asks for a transaction right after connecting a wallet"];
    for (const verdict of ["REAL", "LIKELY REAL", "PARTLY REAL", "LIKELY LARP", "LARP", "SCAM", "UNCLEAR"])
      for (const seed of ["a", "b", "c"]) {
        const t = composeReply({ ...base, verdict, seed, asked: 120, findings: [...titles.map((title) => ({ title, severity: "high" })), { title: "X profile and website link to each other", severity: "positive" }] });
        expect(postLength(t)).toBeLessThanOrEqual(POST_LIMIT);
        expect(t).toContain("you can buy but not sell".slice(1));
      }
  });

  it("counts length the way X does", () => {
    expect(postLength("a https://example.com/very/long/path/that/goes/on")).toBe(25);
    expect(postLength("日本😀")).toBe(6);
  });
});

describe("login", () => {
  const env = { X_BOT_CLIENT_ID: "id", X_BOT_CLIENT_SECRET: "secret", X_BOT_REFRESH_TOKEN: "r0" };
  const creds = botCredentials(env)!;
  let db: Database;
  let username = "BakuBots";
  let refreshes: string[] = [];
  /** Like X: every refresh token works once. */
  const x: TokenFetch = async (url, o) => {
    const reply = (status: number, data: unknown) => ({ status, body: new TextEncoder().encode(JSON.stringify(data)) });
    if (url.endsWith("/users/me")) return reply(200, { data: { id: "999", username } });
    const token = new URLSearchParams(o.body).get("refresh_token")!;
    if (refreshes.includes(token) || token === "bad") return reply(400, { error: "invalid_request", error_description: "Value passed for the token was invalid." });
    refreshes.push(token);
    return reply(200, { access_token: `a${refreshes.length}`, refresh_token: `r${refreshes.length}`, expires_in: 7200 });
  };

  beforeAll(async () => {
    db = await freshDb();
  }, 30_000);
  afterAll(() => db.close());
  beforeEach(async () => {
    await db.exec("DELETE FROM x_bot_auth");
    refreshes = [];
    username = "BakuBots";
  });

  it("needs all three keys and respects the off switch", () => {
    expect(creds).toEqual({ clientId: "id", clientSecret: "secret", refreshToken: "r0" });
    expect(botCredentials({ ...env, X_BOT_REFRESH_TOKEN: " " })).toBeNull();
    expect(botCredentials({ ...env, X_BOT_ENABLED: "off" })).toBeNull();
  });

  it("reuses the access token, then refreshes with the newest refresh token", async () => {
    expect(await botSession(creds, x)).toEqual({ accessToken: "a1", accountId: "999" });
    expect(await botSession(creds, x)).toEqual({ accessToken: "a1", accountId: "999" });
    await db.query("UPDATE x_bot_auth SET expires_at = now()");
    expect((await botSession(creds, x)).accessToken).toBe("a2");
    expect(refreshes).toEqual(["r0", "r1"]);
    // Nothing readable is left in the database.
    expect(JSON.stringify((await db.query("SELECT refresh_token, access_token FROM x_bot_auth")).rows)).not.toMatch(/"(r|a)\d"/);
  });

  it("starts over after a new login, and says what to do when X refuses", async () => {
    await botSession(creds, x);
    expect((await botSession({ ...creds, refreshToken: "new" }, x)).accessToken).toBe("a2");
    await expect(botSession({ ...creds, refreshToken: "bad" }, x)).rejects.toThrow(/npm run bot:connect/);
  });

  it("refuses to run as another account", async () => {
    username = "someoneelse";
    await expect(botSession(creds, x)).rejects.toThrow(BotLoginError);
  });
});

describe("bot", () => {
  let db: Database;
  let inbox: MentionBatch;
  let asked: { sinceId?: string | null; startTime?: string }[];
  let sent: { to: string; text: string }[];
  let fail: Error | null;
  let gone: string[];
  let looked: string[][];
  const api: BotApi = {
    botId: BOT,
    async mentions(o) {
      asked.push(o);
      return inbox;
    },
    async reply(to, text) {
      if (fail) throw fail;
      sent.push({ to, text });
      return `9${to}`;
    },
    async gone(ids) {
      looked.push(ids);
      return ids.filter((id) => gone.includes(id));
    },
  };
  const call = (id: string, site: string, extra: Partial<MentionPost> = {}) => post(id, `@bakubots ${site}`, { entities: link(site), ...extra });
  const statuses = async () => (await db.query<{ post_id: string; status: string }>("SELECT post_id, status FROM community_calls ORDER BY post_id")).rows.map((r) => `${r.post_id}:${r.status}`);
  const finish = async (status = "completed") => {
    await db.query(
      "INSERT INTO reports (investigation_id, user_id) SELECT id, user_id FROM investigations WHERE status IN ('queued','running') AND $1 = 'completed' ON CONFLICT DO NOTHING",
      [status],
    );
    await db.query("UPDATE investigations SET status=$1, overall_score=70, verdict='PARTLY REAL', completed_at=now() WHERE status IN ('queued','running')", [status]);
  };

  beforeAll(async () => {
    db = await freshDb();
  }, 30_000);
  afterAll(() => db.close());
  beforeEach(async () => {
    await db.exec("DELETE FROM community_calls; DELETE FROM investigations; DELETE FROM system_settings WHERE key IN ('x_bot_state','x_bot_tidied')");
    inbox = batch([]);
    asked = [];
    sent = [];
    fail = null;
    gone = [];
    looked = [];
    delete process.env.APP_URL;
  });

  it("scans, answers once, and shows the call", async () => {
    inbox = batch([call("10", "https://one.example/")]);
    await runBotOnce(api);
    expect(asked[0]).toMatchObject({ sinceId: null, startTime: expect.any(String) });
    expect(await statuses()).toEqual(["10:scanning"]);
    expect((await listCommunityCalls())[0]).toMatchObject({ handle: "alice", target: "one.example", state: "scanning", reportHref: null });

    await finish();
    await runBotOnce(api); // the same mention comes back; it must not start again
    await runBotOnce(api);
    expect(asked[1].sinceId).toBe("10");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "10", text: expect.stringContaining("Partly real, 70/100.") });
    expect(sent[0].text).not.toContain("What I found:"); // no public site address configured
    const [shown] = await listCommunityCalls();
    expect(shown).toMatchObject({ state: "replied", score: 70, replyUrl: "https://x.com/bakubots/status/910" });
    expect(shown.reportHref).toMatch(/^\/report\/[0-9a-f-]{36}\?token=[\w-]{32}$/);
    await hideCommunityCall(shown.id);
    expect(await listCommunityCalls()).toEqual([]);
  });

  it("links the report only when the site has a public address", async () => {
    process.env.APP_URL = "https://baku.example/";
    inbox = batch([call("10", "https://one.example/")]);
    await runBotOnce(api);
    await finish();
    await sendReplies(api);
    expect(sent[0].text).toMatch(/What I found: https:\/\/baku\.example\/report\/[0-9a-f-]{36}\?token=/);
  });

  it("answers a repeat question from the same scan with different text", async () => {
    inbox = batch([call("10", "https://one.example/"), call("11", "https://one.example/")]);
    await runBotOnce(api);
    await finish();
    await sendReplies(api);
    expect((await db.query("SELECT 1 FROM investigations")).rows).toHaveLength(1);
    expect(sent.map((s) => s.to)).toEqual(["10", "11"]);
    expect(sent[0].text).not.toBe(sent[1].text);
  });

  it("holds at most two scans and five calls per person a day", async () => {
    inbox = batch(Array.from({ length: 7 }, (_, i) => call(String(10 + i), `https://s${i}.example/`)));
    expect(await collectMentions(api)).toBe(5);
    await startScans();
    expect(await statuses()).toEqual(["10:scanning", "11:scanning", "12:queued", "13:queued", "14:queued", "15:skipped", "16:skipped"]);
  });

  it("ignores itself, reposts and posts with nothing to scan", async () => {
    inbox = batch([call("10", "https://one.example/", { author_id: BOT }), call("11", "https://one.example/", { referenced_tweets: [{ type: "retweeted", id: "1" }] }), post("12", "@bakubots hi")], [], [user("1", "alice"), user(BOT, "bakubots")]);
    await runBotOnce(api);
    expect(await statuses()).toEqual(["12:skipped"]);
    expect(await listCommunityCalls()).toEqual([]);
  });

  it("retries only when X says nothing was posted", async () => {
    inbox = batch([call("10", "https://one.example/")]);
    await runBotOnce(api);
    await finish();
    fail = new HttpError("x_bot: HTTP 429", 429, "x_bot");
    await sendReplies(api);
    expect(await statuses()).toEqual(["10:scanning"]);
    fail = new HttpError("x_bot: socket closed", 0, "x_bot");
    await sendReplies(api);
    expect(await statuses()).toEqual(["10:failed"]);
    fail = null;
    await sendReplies(api);
    expect(sent).toEqual([]);
  });

  it("forgets posts deleted on X, and old ones that left the panel", async () => {
    const row = async (id: string) => (await db.query("SELECT author_id, author_handle, author_name, post_text FROM community_calls WHERE post_id=$1", [id])).rows[0];
    inbox = batch([call("10", "https://one.example/"), call("11", "https://one.example/"), post("12", "@bakubots hi")]);
    await runBotOnce(api);
    await finish();
    gone = ["10"];
    await runBotOnce(api); // checked moments ago
    expect(looked).toHaveLength(1);
    expect(await listCommunityCalls()).toHaveLength(2);

    await db.exec("UPDATE system_settings SET updated_at = now() - interval '9 hours' WHERE key='x_bot_tidied'; UPDATE community_calls SET created_at = now() - interval '2 days' WHERE post_id <> '10'");
    await runBotOnce(api);
    expect(looked[1].sort()).toEqual(["10", "11"]);
    expect((await listCommunityCalls()).map((c) => c.postId)).toEqual(["11"]);
    expect(await row("10")).toEqual({ author_id: "1", author_handle: "deleted", author_name: "", post_text: "" });
    expect(await row("12")).toEqual({ author_id: "", author_handle: "deleted", author_name: "", post_text: "" });
    await runBotOnce(api);
    expect(sent.map((s) => s.to)).toEqual(["10", "11"]);
  });

  it("says so when a scan fails, and still answers when reading mentions fails", async () => {
    inbox = batch([call("10", "https://one.example/")]);
    await runBotOnce(api);
    await finish("failed");
    await expect(runBotOnce({ ...api, mentions: () => Promise.reject(new Error("down")) })).rejects.toThrow("down");
    expect(sent[0].text).toContain("couldn't get a proper look");
  });
});
