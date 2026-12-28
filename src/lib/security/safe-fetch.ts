import "server-only";

import dns from "node:dns";
import type { LookupAddress, LookupOptions } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";

import { blockedIpReason } from "./ip";
import { UnsafeUrlError, assertSafeUrl } from "./url-guard";

/**
 * SSRF-hardened HTTP client for fetching third-party content.
 *
 * - Every hostname is resolved through `guardedLookup`, which rejects the
 *   connection if ANY resolved address is non-public. Because the socket
 *   connects to the address returned by that same lookup, there is no window
 *   for DNS rebinding between check and use.
 * - Redirects are followed manually and each hop is re-validated.
 * - GET/HEAD for page fetches; POST (JSON-RPC to providers) never follows
 *   redirects. Response bodies are size-capped; requests time out.
 */

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

export type Resolver = (hostname: string) => Promise<LookupAddress[]>;

const defaultResolver: Resolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

export function createGuardedLookup(resolve: Resolver = defaultResolver) {
  return function guardedLookup(hostname: string, options: LookupOptions, callback: LookupCallback) {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0) {
          callback(Object.assign(new Error(`No addresses for ${hostname}`), { code: "ENOTFOUND" }), []);
          return;
        }
        for (const a of addresses) {
          const reason = blockedIpReason(a.address);
          if (reason) {
            callback(new UnsafeUrlError(`${hostname} resolves to a non-public address (${reason}).`, "private-ip"), []);
            return;
          }
        }
        const filtered = options.family ? addresses.filter((a) => a.family === options.family) : addresses;
        // IPv4 first: many networks advertise IPv6 but reset IPv6 connections.
        const usable = (filtered.length ? filtered : addresses).slice().sort((x, y) => x.family - y.family);
        if (options.all) callback(null, usable);
        else callback(null, usable[0].address, usable[0].family);
      },
      (err: NodeJS.ErrnoException) => callback(err, []),
    );
  };
}

export interface SafeFetchOptions {
  method?: "GET" | "HEAD" | "POST";
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  resolver?: Resolver;
  /** When false, a 3xx response is returned as-is (used by the browser proxy, which follows it itself). */
  followRedirects?: boolean;
  signal?: AbortSignal;
}

export interface RedirectHop {
  url: string;
  status: number;
}

export interface SafeFetchResult {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  redirectChain: RedirectHop[];
  body: Uint8Array;
  truncated: boolean;
  durationMs: number;
}

export const DEFAULT_USER_AGENT =
  "Baku/0.1 (+passive due-diligence scanner; non-destructive; contact via site operator)";

const agentCache = new WeakMap<Resolver, Agent>();
function agentFor(resolver: Resolver): Agent {
  let agent = agentCache.get(resolver);
  if (!agent) {
    agent = new Agent({
      // autoSelectFamily (happy eyeballs) falls back to the next address if one fails to connect.
      connect: { lookup: createGuardedLookup(resolver), timeout: 10_000, autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 500 },
      headersTimeout: 15_000,
      bodyTimeout: 15_000,
    });
    agentCache.set(resolver, agent);
  }
  return agent;
}

export async function safeFetch(input: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const {
    method = "GET",
    body: requestBody,
    headers = {},
    timeoutMs = 15_000,
    maxRedirects = 5,
    maxBytes = 5 * 1024 * 1024,
    resolver = defaultResolver,
    followRedirects = true,
  } = opts;

  const started = Date.now();
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  const dispatcher = agentFor(resolver);
  const redirectChain: RedirectHop[] = [];
  let current = assertSafeUrl(input);

  for (let hop = 0; ; hop++) {
    const res = await undiciFetch(current, {
      method,
      body: method === "POST" ? requestBody : undefined,
      redirect: "manual",
      signal,
      dispatcher,
      headers: { "user-agent": DEFAULT_USER_AGENT, accept: "*/*", ...headers },
    });

    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location && followRedirects) {
      await res.body?.cancel();
      redirectChain.push({ url: current.href, status: res.status });
      if (hop >= maxRedirects || method === "POST") {
        throw new UnsafeUrlError(`Too many redirects (>${maxRedirects}).`, "redirects");
      }
      current = assertSafeUrl(new URL(location, current));
      continue;
    }

    const { body, truncated } = await readCapped(res.body as ReadableStream<Uint8Array> | null, maxBytes);
    return {
      requestedUrl: input,
      finalUrl: current.href,
      status: res.status,
      headers: Object.fromEntries(res.headers.entries()),
      redirectChain,
      body,
      truncated,
      durationMs: Date.now() - started,
    };
  }
}

async function readCapped(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ body: Uint8Array; truncated: boolean }> {
  if (!stream) return { body: new Uint8Array(), truncated: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      size = maxBytes;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }
  return { body, truncated };
}
