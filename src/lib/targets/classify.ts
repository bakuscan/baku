/**
 * Step 1 of the investigation pipeline: classify and validate user input.
 * Isomorphic — runs in the scan form for instant feedback and again on the
 * server, which is authoritative.
 */
import { detectAddress, isEvmChecksumMismatch, type AddressMatch } from "@/lib/chains/address";
import type { ChainFamily } from "@/lib/chains/types";
import { checkUrl } from "@/lib/security/url-guard";

export type TargetKind =
  | "website"
  | "x_profile"
  | "x_post"
  | "github_repo"
  | "github_owner"
  | "contract_address"
  | "token_symbol"
  | "project_name";

export const TARGET_KIND_LABELS: Record<TargetKind, string> = {
  website: "Website",
  x_profile: "X profile",
  x_post: "X post",
  github_repo: "GitHub repository",
  github_owner: "GitHub user / organization",
  contract_address: "Contract address",
  token_symbol: "Token symbol",
  project_name: "Project name",
};

export interface ClassifiedTarget {
  kind: TargetKind;
  input: string;
  /** Canonical form used for de-duplication and display. */
  normalized: string;
  url?: string;
  x?: { handle: string; postId?: string };
  github?: { owner: string; repo?: string };
  address?: { candidates: AddressMatch[]; families: ChainFamily[] };
  warnings: string[];
}

export type ClassifyResult = { ok: true; target: ClassifiedTarget } | { ok: false; error: string };

export const MAX_INPUT_LENGTH = 512;

const X_HOSTS = new Set(["x.com", "twitter.com", "mobile.twitter.com", "mobile.x.com"]);
const X_RESERVED = new Set([
  "home", "explore", "search", "i", "settings", "intent", "share", "hashtag",
  "notifications", "messages", "compose", "login", "signup", "tos", "privacy", "logout",
]);
const GITHUB_RESERVED = new Set([
  "settings", "marketplace", "topics", "explore", "features", "pricing", "login", "join",
  "notifications", "issues", "pulls", "search", "sponsors", "about", "collections", "trending",
  "enterprise", "security", "site", "codespaces", "new", "organizations",
]);

const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const GH_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const GH_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

function looksLikeUrl(s: string): boolean {
  if (/^https?:\/\//i.test(s)) return true;
  if (/\s/.test(s)) return false;
  // domain.tld with optional path
  return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?::\d+)?(\/.*)?$/.test(s);
}

function stripWww(host: string): string {
  return host.replace(/^www\./, "");
}

function classifyUrl(input: string): ClassifyResult {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
  const check = checkUrl(withScheme);
  if (!check.ok) return { ok: false, error: check.message };
  const url = check.url;
  url.hash = "";
  const host = stripWww(url.hostname.toLowerCase());
  const segments = url.pathname.split("/").filter(Boolean);
  const warnings: string[] = [];

  if (X_HOSTS.has(host)) {
    const [handle, second, postId] = segments;
    if (handle && X_HANDLE_RE.test(handle) && !X_RESERVED.has(handle.toLowerCase())) {
      if (second === "status" && postId && /^\d{1,25}$/.test(postId)) {
        return {
          ok: true,
          target: {
            kind: "x_post",
            input,
            normalized: `https://x.com/${handle}/status/${postId}`,
            url: `https://x.com/${handle}/status/${postId}`,
            x: { handle, postId },
            warnings,
          },
        };
      }
      return {
        ok: true,
        target: {
          kind: "x_profile",
          input,
          normalized: `https://x.com/${handle}`,
          url: `https://x.com/${handle}`,
          x: { handle },
          warnings,
        },
      };
    }
    return { ok: false, error: "That X link isn't a profile or post. Paste a profile URL or a post URL." };
  }

  if (host === "github.com") {
    const [owner, rawRepo] = segments;
    if (owner && GH_OWNER_RE.test(owner) && !GITHUB_RESERVED.has(owner.toLowerCase())) {
      const repo = rawRepo?.replace(/\.git$/, "");
      if (repo && GH_REPO_RE.test(repo)) {
        return {
          ok: true,
          target: {
            kind: "github_repo",
            input,
            normalized: `https://github.com/${owner}/${repo}`,
            url: `https://github.com/${owner}/${repo}`,
            github: { owner, repo },
            warnings,
          },
        };
      }
      return {
        ok: true,
        target: {
          kind: "github_owner",
          input,
          normalized: `https://github.com/${owner}`,
          url: `https://github.com/${owner}`,
          github: { owner },
          warnings,
        },
      };
    }
    return { ok: false, error: "That GitHub link isn't a user, organization or repository." };
  }

  if (url.protocol === "http:") warnings.push("Site was given over plain HTTP; HTTPS support will be checked.");
  const normalized = `${url.protocol}//${url.host.toLowerCase()}${url.pathname === "/" ? "" : url.pathname}${url.search}`;
  return { ok: true, target: { kind: "website", input, normalized, url: url.href, warnings } };
}

export function classifyTarget(raw: string): ClassifyResult {
  const input = raw.trim();
  if (!input) return { ok: false, error: "Enter a URL, contract address, token symbol or project name." };
  if (input.length > MAX_INPUT_LENGTH) {
    return { ok: false, error: `Input is too long (max ${MAX_INPUT_LENGTH} characters).` };
  }
  // Control characters are never legitimate in any supported input.
  if (/[\u0000-\u001f\u007f]/.test(input)) return { ok: false, error: "Input contains control characters." };

  const candidates = detectAddress(input);
  if (candidates.length) {
    const families = [...new Set(candidates.map((c) => c.family))];
    const warnings: string[] = [];
    if (families.length > 1) {
      warnings.push(`Address format matches ${families.join(", ")}; the chain will be confirmed on-chain.`);
    }
    return {
      ok: true,
      target: {
        kind: "contract_address",
        input,
        normalized: candidates[0].normalized,
        address: { candidates, families },
        warnings,
      },
    };
  }
  if (isEvmChecksumMismatch(input)) {
    return { ok: false, error: "This EVM address has an invalid checksum. Check for a typo." };
  }
  if (/^0x[0-9a-fA-F]+$/.test(input)) {
    return { ok: false, error: "Hex value is not a valid address length for any supported chain." };
  }

  if (looksLikeUrl(input)) return classifyUrl(input);

  const symbol = /^\$([A-Za-z0-9]{1,15})$/.exec(input);
  if (symbol || /^[A-Z0-9]{2,10}$/.test(input)) {
    const sym = (symbol ? symbol[1] : input).toUpperCase();
    return {
      ok: true,
      target: {
        kind: "token_symbol",
        input,
        normalized: `$${sym}`,
        warnings: ["Token symbols are not unique. Multiple tokens may match; you'll confirm the right one."],
      },
    };
  }

  if (/^[\p{L}\p{N}][\p{L}\p{N} ._&'-]{0,79}$/u.test(input)) {
    return {
      ok: true,
      target: {
        kind: "project_name",
        input,
        normalized: input.replace(/\s+/g, " "),
        warnings: ["Project names are ambiguous. Discovery will search for the official website first."],
      },
    };
  }

  return { ok: false, error: "Couldn't recognise this input. Try a full URL or a contract address." };
}
