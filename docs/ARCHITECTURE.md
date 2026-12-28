# Baku — Architecture

## System overview

```
Browser ──► Next.js 16 (App Router, RSC, server actions)
              │  pages · auth · API routes · SSE progress stream
              ▼
          PostgreSQL ◄────────────── Workers (inline or `npm run worker`)
   (users, investigations,             ├─ orchestrator: plan → parallel modules → correlate → score
    jobs queue, evidence,              ├─ modules: recon, website, X, GitHub, community, token,
    findings, scores, RLS)             │           contract security, developer wallets, claims, correlation
                                       ├─ Playwright (isolated, all traffic proxied through safeFetch)
                                       └─ provider adapters ──► safeFetch ──► third-party APIs
```

| Concern | Implementation |
|---|---|
| Web | Next.js 16 with Cache Components; dynamic data streams behind `<Suspense>` |
| Database | PostgreSQL via `pg`, or embedded PGlite when `DATABASE_URL` is unset (`src/lib/db/client.ts`) |
| Migrations | Plain SQL in `db/migrations`, applied by `migrate()` (auto for PGlite, `npm run db:migrate` otherwise) |
| Auth | App-level: Sign-In with Ethereum (EIP-4361, `personal_sign`, one-time nonce cookie, signer recovered server-side), random session tokens stored as SHA-256, httpOnly cookies (`src/lib/auth`) |
| Authorization | Explicit ownership filters **and** Postgres Row Level Security via `SET LOCAL ROLE webaudit_app` (`src/lib/db/context.ts`) |
| Queue | Postgres table `investigation_jobs`, claimed with `FOR UPDATE SKIP LOCKED`, retries with backoff, stale-job recovery (`src/lib/jobs`) |
| Live updates | Server-Sent Events from `investigation_steps` (`/api/investigations/[id]/events`) |
| AI | Optional, provider-configurable (`src/lib/ai/llm.ts`); used for claim extraction and summaries only |
| Exports | JSON (`/api/reports/[id]/json`), PDF via headless Chromium (`/api/reports/[id]/pdf`), share links (`?token=`) |

### Why Postgres instead of Redis + BullMQ for the queue
Investigations are long, low-volume jobs whose state already lives in Postgres. A `SKIP LOCKED`
queue gives atomic claiming, retries and crash recovery without a second stateful service, and
lets the job state, investigation status and audit trail commit in one transaction. The queue API
(`enqueue/claimJob/completeJob/failJob`) is small enough to swap for BullMQ if throughput demands it.

### Why app-level auth instead of Supabase Auth
It works on any Postgres, including Supabase's, and needs no external identity service to run
locally. Supabase can still host the database (`DATABASE_URL`). RLS policies use
`current_setting('app.user_id')` rather than `auth.uid()` so they are portable.

## Investigation pipeline (`src/lib/investigation/engine.ts`)

1. **Validation**: `classifyTarget` (website, X profile/post, GitHub, EVM/Solana address, symbol, name).
2. **Reconnaissance & discovery** (`modules/recon.ts`): builds an identity graph. Link confidence depends on where it was seen:
   submitted target (1.0) > official website (0.8–0.9) > token profile on aggregators (0.6–0.65) > social bios (0.6).
   Links confirmed in both directions are raised to 0.95.
3. **Planning**: modules run only for assets actually discovered.
4. **Parallel modules** with per-module timeouts; `developer_wallets` runs after `token` and `contract_security`.
   Accounts discovered only after JavaScript rendering trigger a second round.
5. **Claims** then **correlation** (cross-checks claims against data: liquidity lock, renounced ownership,
   fair launch, active development, listing venues, holder counts, identity consistency).
6. **Scoring** (`lib/scoring/engine.ts`) and an executive summary (LLM if configured, otherwise a template).
7. **Persistence** in one transaction: evidence → findings (referencing evidence ids) → scores → normalized
   entity tables (`tokens`, `token_metrics`, `holder_snapshots`, `wallet_profiles`, `repositories`, `social_metrics`) → report.

Each run has an overall timeout (`INVESTIGATION_TIMEOUT_MS`), a request budget
(`INVESTIGATION_REQUEST_BUDGET`) and cooperative cancellation (polled `cancel_requested`).
Provider responses are memoised per run so parallel modules don't refetch.

## Modules and providers

| Module | Providers | Notes |
|---|---|---|
| Website | Playwright, safeFetch | Status, redirects, JS errors (sandbox-caused errors excluded), failed resources, broken images/links, internal pages, mobile overflow, a11y basics, SEO, security headers, HTTPS, safe control clicks |
| X bot | X API v2 (OAuth 2.0) | `lib/community`: mentions in, scan, one reply out; state in `community_calls` |
| X | X API v2 | Profile age, posting cadence, engagement rate, reply patterns (tier permitting). Never labels bots |
| GitHub | GitHub REST, OSV.dev | Primary repo chosen by real default-branch commits; cadence, consistency, contributors, releases, CI/tests/license/README, PRs/issues, npm dependency advisories |
| Community | t.me public pages, Discord invite API | Member/online counts only |
| Token | DEX Screener, GeckoTerminal, chain RPCs, GoPlus | Market, liquidity, LP lock, price history, holder concentration excluding pools/burn/locked/exchanges |
| Contract security | GoPlus, Honeypot.is, Etherscan V2, Solana RPC | EVM privileges/taxes/honeypot (SCAM indicator only when two sources agree); Solana mint/freeze authority and Token-2022 extensions |
| Developer wallets | Etherscan V2, DEX Screener | Deployer holdings, deployment history, other launched tokens, funding source (observation only), first-block buyers, deployer sells into pools |
| Claims | Homepage, auditor sites, DEX data | Verified / partially verified / unverified / contradicted / insufficient evidence |

Chain adapters (`src/lib/chains/adapters.ts`) implement each family's own RPC dialect. Nothing assumes EVM semantics elsewhere.

## Security model

**Outbound requests (SSRF):** every request to an investigated site or provider goes through `safeFetch`:
static URL checks (scheme, credentials, ports, internal hostnames, private/reserved IPv4/IPv6 including
mapped/NAT64/6to4 forms) → DNS resolution validated at connect time (no rebinding window) → manual
redirects re-validated per hop → GET/HEAD (POST only for JSON-RPC, never redirected) → body size cap and timeout.

**Browser isolation:** Chromium never opens network connections itself. Every request is intercepted and
re-issued through `safeFetch`; non-GET requests are blocked (no form submission, no data exfiltration), except two exact addresses where a wallet kit
reads its public settings with an empty POST (`isSetupRead`);
WebSockets, service workers, downloads, permissions and popups are blocked; per-page request/byte budgets;
controls with side-effect labels (buy, connect wallet, sign, submit…) are never clicked. In containers,
run workers separately from the web process (`docker-compose.yml`).

**Untrusted content & AI:** page text is data. The LLM has no tools, receives content wrapped in
`<untrusted_content>` (closing tags neutralised), returns schema-validated JSON, and its claim
extractions are kept only if grounded in the page text. Scores and verdicts never come from the model.

**Application:** RLS on all user data; ownership checks in queries; same-origin checks on cookie-authenticated
API writes (server actions have built-in origin checks); rate limits on login, sign-up and investigation creation;
CSP, frame denial and other security headers; audit log of security-relevant actions; secrets only in server env
(the UI shows variable names, never values); share links use unguessable 192-bit tokens and can be revoked.

**On-chain:** read-only RPC calls. No wallet connections, signing, or transactions.

## Scoring

See `/methodology` in the app (rendered from `src/lib/scoring/methodology.ts`). Key rules: missing data is
excluded, not zero; coverage and confidence are separate; evidence counts toward one category only;
verdicts are gated by coverage/confidence; SCAM requires a verified critical finding with ≥0.8 confidence.

## Monitoring

`watchlists` store a target (token, repo, X handle, website) and per-signal preferences. The worker
schedules checks by interval; each check snapshots providers and `diffSnapshots` emits alerts for
liquidity drops, holder concentration shifts, deployer balance changes, ownership changes, new security
flags, releases, inactivity and follower swings. Provider outages are recorded, never treated as changes.

## Next.js notes

Cache Components + Partial Prefetching are enabled. Request data (`cookies`, `params`, `searchParams`,
`usePathname`) is read inside `<Suspense>`. Database driver calls run in an async context captured at
server start (`captureRootContext`) so the embedded database's internal clock reads never land inside
a request's prerender context. Render-time `Date.now()` is avoided (relative times are computed client-side).
