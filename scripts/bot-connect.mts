/**
 * Signs the X bot in, once: `npm run bot:connect`.
 * Opens X's permission page, waits for the answer on 127.0.0.1 and saves the
 * refresh token to .env.local. Posts nothing.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";

import { BOT_SCOPES, botHandle, requestTokens, whoAmI } from "@/lib/community/x-auth";

const CALLBACK = "http://127.0.0.1:8787/callback";
const ENV_FILE = ".env.local";
const clientId = process.env.X_BOT_CLIENT_ID?.trim() ?? "";
const clientSecret = process.env.X_BOT_CLIENT_SECRET?.trim() ?? "";
if (!clientId || !clientSecret) {
  console.error(`Fill in X_BOT_CLIENT_ID and X_BOT_CLIENT_SECRET in ${ENV_FILE} first.
Find them in the X developer console: your app, "Keys and tokens", OAuth 2.0.
The app needs "Read and write" permission and this callback URL: ${CALLBACK}`);
  process.exit(1);
}

const state = randomBytes(16).toString("hex");
const verifier = randomBytes(32).toString("base64url");
const authorize = `https://x.com/i/oauth2/authorize?${new URLSearchParams({
  response_type: "code",
  client_id: clientId,
  redirect_uri: CALLBACK,
  scope: BOT_SCOPES,
  state,
  code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  code_challenge_method: "S256",
}).toString().replaceAll("+", "%20")}`;

function saveToken(token: string) {
  const line = `X_BOT_REFRESH_TOKEN=${token}`;
  const env = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  const next = /^X_BOT_REFRESH_TOKEN=.*$/m.test(env) ? env.replace(/^X_BOT_REFRESH_TOKEN=.*$/m, () => line) : `${env}${env && !env.endsWith("\n") ? "\n" : ""}${line}\n`;
  fs.writeFileSync(ENV_FILE, next);
}

function finish(message: string, ok: boolean) {
  console[ok ? "log" : "error"](message);
  server.close();
  setTimeout(() => process.exit(ok ? 0 : 1), 200);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", CALLBACK);
  if (url.pathname !== "/callback") return void res.writeHead(404).end();
  const page = (text: string) => res.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end(text);
  if (url.searchParams.get("state") !== state) return void page("This link is not from the current login. Go back to the terminal and try again.");
  const code = url.searchParams.get("code");
  if (!code) {
    page("Not connected. You can close this tab.");
    return finish(`X returned no permission (${url.searchParams.get("error") ?? "unknown"}).`, false);
  }
  try {
    const t = await requestTokens({ clientId, clientSecret }, { grant_type: "authorization_code", code, redirect_uri: CALLBACK, code_verifier: verifier });
    const me = await whoAmI(t.accessToken);
    if (me.username.toLowerCase() !== botHandle().toLowerCase()) {
      page(`Signed in as @${me.username}, but the bot is @${botHandle()}. Nothing was saved. Switch accounts on X and run the command again.`);
      return finish(`Signed in as @${me.username}, expected @${botHandle()}. Nothing was saved.`, false);
    }
    saveToken(t.refreshToken);
    page(`@${me.username} is connected. You can close this tab.`);
    finish(`@${me.username} is connected. Restart the site to start the bot.`, true);
  } catch (e) {
    page("Not connected. The terminal says why.");
    finish(e instanceof Error ? e.message : String(e), false);
  }
});

server.listen(8787, "127.0.0.1", () => {
  console.log(`Sign in as @${botHandle()} and allow access. If no page opens, use this link:\n\n${authorize}\n`);
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", authorize]] : process.platform === "darwin" ? ["open", [authorize]] : ["xdg-open", [authorize]];
  spawn(cmd as string, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
});
setTimeout(() => finish("No answer after 5 minutes. Run the command again.", false), 5 * 60_000).unref();
