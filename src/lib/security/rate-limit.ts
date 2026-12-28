/**
 * Sliding-window rate limiter.
 *
 * In-memory and per process: correct for a single web instance (the default
 * deployment). Multi-instance deployments should swap the store for Redis;
 * the `RateLimiter` interface is what callers depend on.
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string): RateLimitResult;
  reset(key: string): void;
}

export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    hit(key) {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((ts) => t - ts < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil((recent[0] + windowMs - t) / 1000) };
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 10_000) {
        // Opportunistic cleanup to bound memory.
        for (const [k, v] of hits) if (v.every((ts) => t - ts >= windowMs)) hits.delete(k);
      }
      return { allowed: true, remaining: limit - recent.length, retryAfterSeconds: 0 };
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

const registry = Symbol.for("webaudit.rateLimiters");
type G = typeof globalThis & { [registry]?: Map<string, RateLimiter> };

/** Named process-wide limiters, e.g. limiter("login", 10, 15 * 60_000). */
export function limiter(name: string, limit: number, windowMs: number): RateLimiter {
  const g = globalThis as G;
  g[registry] ??= new Map();
  let l = g[registry].get(name);
  if (!l) {
    l = createRateLimiter(limit, windowMs);
    g[registry].set(name, l);
  }
  return l;
}
