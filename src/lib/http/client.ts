/**
 * HTTP client for third-party APIs used by investigation modules.
 *
 * Every request goes through `safeFetch` (SSRF guard), counts against a
 * per-investigation budget, retries transient failures with backoff, and
 * records per-provider health so the integration status page reflects real
 * outcomes (connected / rate limited / error).
 */
import type { SafeFetchOptions, SafeFetchResult } from "@/lib/security/safe-fetch";

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly provider: string,
    public readonly body?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export class BudgetExceededError extends Error {
  constructor() {
    super("Request budget for this investigation was exhausted.");
    this.name = "BudgetExceededError";
  }
}

export type ProviderOutcome = "ok" | "rate_limited" | "error" | "unauthorized";

export interface ProviderHealth {
  ok: number;
  rateLimited: number;
  errors: number;
  unauthorized: number;
  lastError?: string;
  totalMs: number;
}

export interface RequestOptions {
  provider: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  maxBytes?: number;
  method?: "GET" | "POST";
  /** JSON body for POST (JSON-RPC). safeFetch is GET/HEAD-only, so POST uses the guarded agent path. */
  body?: unknown;
}

export interface TextResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  text: string;
  redirectChain: { url: string; status: number }[];
  durationMs: number;
  truncated: boolean;
}

export type Fetcher = (
  url: string,
  opts: SafeFetchOptions & { method?: "GET" | "HEAD" | "POST"; body?: string },
) => Promise<SafeFetchResult>;

export interface HttpClient {
  getJson<T = unknown>(url: string, opts: RequestOptions): Promise<T>;
  postJson<T = unknown>(url: string, body: unknown, opts: RequestOptions): Promise<T>;
  getText(url: string, opts: RequestOptions & { acceptStatus?: (s: number) => boolean }): Promise<TextResponse>;
  readonly requestCount: number;
  readonly health: Map<string, ProviderHealth>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error("aborted"));
    });
  });

export function createHttpClient(opts: { fetcher: Fetcher; budget?: number; signal?: AbortSignal }): HttpClient {
  const { fetcher, budget = 400, signal } = opts;
  let count = 0;
  const health = new Map<string, ProviderHealth>();

  const record = (provider: string, outcome: ProviderOutcome, ms: number, err?: string) => {
    const h = health.get(provider) ?? { ok: 0, rateLimited: 0, errors: 0, unauthorized: 0, totalMs: 0 };
    if (outcome === "ok") h.ok++;
    else if (outcome === "rate_limited") h.rateLimited++;
    else if (outcome === "unauthorized") h.unauthorized++;
    else h.errors++;
    h.totalMs += ms;
    if (err) h.lastError = err.slice(0, 300);
    health.set(provider, h);
  };

  async function request(url: string, o: RequestOptions, accept: (s: number) => boolean): Promise<TextResponse> {
    const retries = o.retries ?? 2;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      if (count >= budget) throw new BudgetExceededError();
      count++;
      const started = Date.now();
      let res: SafeFetchResult;
      try {
        res = await fetcher(url, {
          method: o.method ?? "GET",
          headers: {
            accept: "application/json, text/html;q=0.9, */*;q=0.5",
            ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
            ...o.headers,
          },
          body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
          timeoutMs: o.timeoutMs ?? 15_000,
          maxBytes: o.maxBytes ?? 4 * 1024 * 1024,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        record(o.provider, "error", Date.now() - started, msg);
        if (e instanceof Error && e.name === "UnsafeUrlError") throw e;
        if (attempt < retries) {
          await sleep(500 * 2 ** attempt, signal);
          continue;
        }
        throw new HttpError(`${o.provider}: ${msg}`, 0, o.provider);
      }
      const ms = Date.now() - started;
      const text = new TextDecoder().decode(res.body);
      if (res.status === 429 || res.status >= 500) {
        record(o.provider, res.status === 429 ? "rate_limited" : "error", ms, `HTTP ${res.status}`);
        if (attempt < retries) {
          const retryAfter = Number(res.headers["retry-after"]);
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 8000) : 800 * 2 ** attempt;
          await sleep(wait, signal);
          continue;
        }
        throw new HttpError(`${o.provider}: HTTP ${res.status}`, res.status, o.provider, text.slice(0, 500));
      }
      if (!accept(res.status)) {
        record(o.provider, res.status === 401 || res.status === 403 ? "unauthorized" : "error", ms, `HTTP ${res.status}`);
        throw new HttpError(`${o.provider}: HTTP ${res.status}`, res.status, o.provider, text.slice(0, 500));
      }
      record(o.provider, "ok", ms);
      return {
        status: res.status,
        url: res.finalUrl,
        headers: res.headers,
        text,
        redirectChain: res.redirectChain,
        durationMs: res.durationMs,
        truncated: res.truncated,
      };
    }
  }

  const ok2xx = (s: number) => s >= 200 && s < 300;

  return {
    async getJson<T>(url: string, o: RequestOptions) {
      const r = await request(url, o, ok2xx);
      try {
        return JSON.parse(r.text) as T;
      } catch {
        throw new HttpError(`${o.provider}: invalid JSON`, r.status, o.provider, r.text.slice(0, 200));
      }
    },
    async postJson<T>(url: string, body: unknown, o: RequestOptions) {
      const r = await request(url, { ...o, method: "POST", body }, ok2xx);
      try {
        return JSON.parse(r.text) as T;
      } catch {
        throw new HttpError(`${o.provider}: invalid JSON`, r.status, o.provider, r.text.slice(0, 200));
      }
    },
    getText(url, o) {
      return request(url, o, o.acceptStatus ?? (() => true));
    },
    get requestCount() {
      return count;
    },
    health,
  };
}
