<p align="center">
  <img src="public/brand/og-banner.png" alt="Baku: know what's real before you invest" width="100%">
</p>

<h1 align="center">Baku</h1>

<p align="center">
  <b>Paste a link or a contract. Baku opens it, tests it and scores the evidence.</b><br>
  Due diligence for crypto websites, tokens, contracts, GitHub repositories and X accounts.
</p>

In Japanese folklore the baku is the creature that eats nightmares. Baku the scanner tries to eat the bad ones before you buy them: it finds a project's site, accounts, code and contracts, tests each one, compares what the project claims with independent sources, and writes a report where every finding links to its evidence.

Live: **https://bakuscan.xyz** · X: **[@bakuscan](https://x.com/bakuscan)** · Token: **$BAKU** (Baku Scan). The contract address is published on the website first, once it exists.

## What it checks

| Check | What Baku looks for |
|---|---|
| **Website** | Opens up to 40 pages in a sandboxed browser and clicks through them. Finds broken links, dead buttons, JavaScript errors, placeholder content and missing security headers. |
| **Connect wallet and sign-in** | Connects an empty test wallet and records what the site asks for. It refuses every signature and transaction. |
| **Contract** | Owner powers such as mint, pause and blacklist, taxes that can change, honeypot simulation, verified source. On Solana: mint and freeze authority, Token-2022 extensions. |
| **Liquidity and holders** | Pool depth, LP lock, and how concentrated the supply is once pools and burn addresses are left out. |
| **Developer wallets** | Deployer holdings and sells, other tokens launched, funding source, first-block buyers. |
| **GitHub** | Commit rhythm, contributors, releases, CI, tests, and known vulnerabilities in npm dependencies. |
| **X account** | Account age, posting rhythm, engagement and reply patterns, through the official API. |
| **Claims** | Audits, listings, holder counts and launches compared with independent sources. Contradictions are flagged. |

**Chains:** Ethereum, Base, BNB Chain, Arbitrum, Optimism, Polygon, Avalanche, Robinhood Chain, Ink and Solana.

## How a scan works

```mermaid
flowchart LR
  A[Link, contract,<br>handle or $SYMBOL] --> B[Find the<br>linked accounts]
  B --> C[Website]
  B --> D[Contract<br>and token]
  B --> E[GitHub]
  B --> F[X and<br>community]
  C & D & E & F --> G[Check<br>the claims]
  G --> H[Score]
  H --> I[Report with<br>evidence]
```

A scan usually takes one to four minutes and streams its progress live. Only the stages that really run are shown.

## The score

A scan is scored out of 100 from eight weighted categories:

| Category | Weight |
|---|---:|
| Smart contract security | 20 |
| Website quality | 15 |
| GitHub development | 15 |
| Liquidity and holder distribution | 15 |
| X and social credibility | 10 |
| Developer transparency | 10 |
| Claim verification | 10 |
| Community and ecosystem | 5 |

Coverage is shown next to the score, so you can see how much could be checked. With too little data the verdict is `UNCLEAR`, not a guess, and missing data never counts against a project. An AI model, if you connect one, writes summaries and picks out claims. It never sets the score.

> [!IMPORTANT]
> Scores are indicators, not investment advice or a guarantee of safety. Automated contract checks are not a formal audit, and public data can be incomplete or wrong.

## Also included

- **Reports you can share**: private links you can revoke, JSON and PDF export, side-by-side comparison.
- **Watchlist and alerts**: scheduled snapshots that tell you what changed.
- **Wallet sign-in**: no email or password (Sign-In with Ethereum).
- **MCP server**: AI agents can run scans and read reports.
- **X bot** (optional): people tag the Baku account under a post and it replies with what it found.
- **Pro paid in $BAKU** (optional): transfers are verified on-chain, and a share is burned as part of the payment.

## Quick start

You need Node.js 22 or newer. No database or API key is required.

```bash
npm install
npx playwright install chromium   # browser for website checks and PDF export
npm run dev                       # http://localhost:3000
```

The app starts with an embedded Postgres in `.data/`, a built-in worker and public data providers. Connect a wallet and start a scan, or run one from the terminal:

```bash
npm run investigate -- https://example.com
```

To become an admin, set `ADMIN_WALLETS=0xYourAddress` in `.env.local` before your first sign-in.

### Settings

Copy `.env.example` to `.env.local`. Every key is optional.

| Variable | What it does |
|---|---|
| `NEXT_PUBLIC_BRAND_NAME` | Name shown on the site (default `Baku`) |
| `NEXT_PUBLIC_TOKEN_SYMBOL`, `NEXT_PUBLIC_TOKEN_ADDRESS`, `NEXT_PUBLIC_TOKEN_CHAIN`, `NEXT_PUBLIC_TOKEN_BUY_URL` | The $BAKU contract shown on the homepage. Leave empty until launch |
| `NEXT_PUBLIC_X_HANDLE`, `NEXT_PUBLIC_GITHUB_URL` | X and GitHub buttons in the navbar (greyed out while empty) |
| `ETHERSCAN_API_KEY` | Contract source checks, deployer history, launch analysis (EVM) |
| `GITHUB_TOKEN` | GitHub at 5,000 requests an hour instead of 60 |
| `X_BEARER_TOKEN` | X investigation |
| `X_BOT_CLIENT_ID`, `X_BOT_CLIENT_SECRET` | The X bot and the Community panel |
| `LLM_PROVIDER`, `LLM_API_KEY` | AI claim extraction and summaries (scores never depend on the model) |
| `BAKU_CHAIN`, `BAKU_TOKEN_ADDRESS`, `BAKU_TREASURY_ADDRESS`, `BAKU_BURN_BPS` | Pro paid in $BAKU, and the share burned (basis points) |
| `ADMIN_WALLETS` | Wallets that become admins on first sign-in |
| `RPC_URL_*` | Your own RPC endpoints instead of rate-limited public ones |

## Connect an AI agent

Baku speaks MCP, so an agent can run scans and read reports for you. Create a key on the MCP page of the app, then add the server to your MCP client:

```json
{
  "mcpServers": {
    "baku": {
      "type": "http",
      "url": "https://<your-domain>/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

| Tool | What it does |
|---|---|
| `scan_target` | Starts a scan |
| `get_investigation` | Shows its progress |
| `get_report` | Reads the score and findings |
| `list_investigations` | Lists past scans |

## Deploy

```bash
docker compose up --build      # Postgres, web and worker on http://localhost:3000
```

<details>
<summary><b>Deploy without Docker, and production notes</b></summary>
<br>

1. Provision Postgres and set `DATABASE_URL`.
2. `npm ci && npx playwright install --with-deps chromium && npm run build`
3. `npm run db:migrate`
4. Start the web app with `npm start`, and one or more workers with `npm run worker` (set `WORKER_MODE=external` on the web app).
5. Put a TLS-terminating reverse proxy in front and set `TRUST_PROXY=true` and `APP_URL`.
6. Mount `WEBAUDIT_DATA_DIR` on shared storage if web and workers run on different hosts (screenshots).

Production notes:
- The embedded database is single-process. Use `DATABASE_URL` for anything beyond one instance.
- Row level security is enforced by switching each user request to the `webaudit_app` role (`SET LOCAL ROLE`). The migration creates the role and grants it to the migrating user; the app must connect as that user.
- Rate limiting is in-memory per instance. Swap `src/lib/security/rate-limit.ts` for Redis when running several web instances.
- Plans are assigned by an admin, or bought with $BAKU if payments are configured. Plans set by an admin do not expire.
- Alerts are delivered in-app. Add email or webhook delivery in `src/lib/monitoring/monitor.ts` (`runMonitor`).

</details>

<details>
<summary><b>Run the X bot</b></summary>
<br>

People tag the bot (`X_BOT_HANDLE`) under a project's post, or with a link, contract or `$SYMBOL`. The worker scans the project, replies with the score, and the call appears in the dashboard's Community panel.

1. In the X developer console make an app of type "Web App, Automated App or Bot" with "Read and write" permission and the callback URL `http://127.0.0.1:8787/callback`.
2. Put its OAuth 2.0 client id and secret in `.env.local`.
3. Run `npm run bot:connect`, sign in to X **as the bot account**, then restart the site.
4. Set `APP_URL` to the site's public https address so replies can link to the report.

X only lets a bot answer posts that tag it. Limits: two scans at a time, five calls per person per day, and `X_BOT_DAILY_LIMIT` per day overall. The bot does not scan accounts whose profile has no link, so it can't be used to score private people. Run the bot on one server only.

</details>

## For developers

The design and security model are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Command | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run worker` | Standalone background worker (needs `DATABASE_URL`) |
| `npm run db:migrate` | Apply SQL migrations |
| `npm run investigate -- <target>` | Run one investigation from the CLI against real providers |
| `npm run seed:demo` | Demo account plus a TEST DATA report |
| `npm run typecheck` / `lint` / `test` | Static checks and unit and integration tests (Vitest, 198 tests) |
| `npm run test:e2e` | Browser tests (Playwright); run `npm run build` first |

<details>
<summary><b>Project layout</b></summary>
<br>

```
db/migrations/        SQL schema, row level security policies
scripts/              worker, migrate, investigate, seed-demo
src/app/              pages, server actions, API routes (live progress, exports, screenshots)
src/components/       UI (public site, report sections, live view, admin)
src/lib/
  ai/                 LLM provider and untrusted-content handling
  auth/               wallet sign-in (EIP-4361), sessions
  payments/           $BAKU pricing, on-chain verification, treasury and burns
  browser/            sandboxed Playwright audit and the test wallet
  chains/             registry, address validation, chain adapters
  db/                 drivers, migrations, row level security contexts
  investigation/      orchestrator, persistence, report
  jobs/               queue and worker
  modules/            investigation modules
  monitoring/         watchlist snapshots and alerts
  providers/          DEX Screener, GeckoTerminal, GoPlus, Honeypot.is, Etherscan, GitHub, OSV, X
  scoring/            methodology and engine
  security/           IP classification, URL guard, safe fetch, rate limiting
tests/                fixtures (TEST DATA), database helpers, browser specs
```

</details>

<details>
<summary><b>Known limitations</b></summary>
<br>

- X analysis needs a paid X API tier for reply search. Without a token the module is skipped and reported as not assessed.
- Holder data: EVM top 10 via GoPlus, Solana top 20 token accounts.
- Etherscan's free tier does not cover every chain. Deployer and launch analysis is skipped where the key is not accepted.
- Exchange listings, partnerships, investors and team credentials are reported as unverified unless the named party confirms them in its own channels.
- Dependency vulnerability checks cover npm manifests only.
- Token payments work on EVM chains only, because sign-in is EVM-only.

</details>

<p align="center">
  <br>
  <img src="public/brand/logo-mark.png" width="56" alt="Baku logo">
</p>
