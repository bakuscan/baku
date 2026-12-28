/**
 * GitHub REST adapter. Works unauthenticated (60 req/h); GITHUB_TOKEN raises
 * limits to 5,000 req/h. Docs: https://docs.github.com/en/rest
 */
import { HttpError, type HttpClient } from "@/lib/http/client";

const API = "https://api.github.com";

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (process.env.GITHUB_TOKEN) h.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

async function gh<T>(http: HttpClient, path: string): Promise<T | null> {
  try {
    return await http.getJson<T>(`${API}${path}`, { provider: "github", headers: headers(), retries: 1 });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 409)) return null; // missing or empty repo
    throw e;
  }
}

export interface GhOwner {
  login: string;
  type: "User" | "Organization";
  name: string | null;
  blog: string | null;
  bio: string | null;
  twitter_username: string | null;
  public_repos: number;
  followers: number;
  created_at: string;
  html_url: string;
}

export interface GhRepo {
  full_name: string;
  name: string;
  owner: { login: string };
  html_url: string;
  description: string | null;
  homepage: string | null;
  fork: boolean;
  archived: boolean;
  stargazers_count: number;
  forks_count: number;
  subscribers_count?: number;
  watchers_count: number;
  open_issues_count: number;
  default_branch: string;
  license: { spdx_id: string | null } | null;
  created_at: string;
  pushed_at: string;
  updated_at: string;
  topics?: string[];
  language: string | null;
  size: number;
}

export interface GhCommit {
  sha: string;
  commit: { author: { name: string; date: string } | null; committer: { date: string } | null; message: string };
  author: { login: string } | null;
}

export const github = {
  owner: (http: HttpClient, login: string) => gh<GhOwner>(http, `/users/${encodeURIComponent(login)}`),
  repo: (http: HttpClient, owner: string, repo: string) => gh<GhRepo>(http, `/repos/${owner}/${repo}`),
  ownerRepos: (http: HttpClient, owner: GhOwner) =>
    gh<GhRepo[]>(
      http,
      owner.type === "Organization"
        ? `/orgs/${owner.login}/repos?sort=pushed&per_page=30&type=public`
        : `/users/${owner.login}/repos?sort=pushed&per_page=30`,
    ),
  commits: (http: HttpClient, owner: string, repo: string, sinceIso: string) =>
    gh<GhCommit[]>(http, `/repos/${owner}/${repo}/commits?per_page=100&since=${encodeURIComponent(sinceIso)}`),
  contributors: (http: HttpClient, owner: string, repo: string) =>
    gh<{ login: string; contributions: number; type: string }[]>(http, `/repos/${owner}/${repo}/contributors?per_page=30`),
  releases: (http: HttpClient, owner: string, repo: string) =>
    gh<{ tag_name: string; published_at: string | null; prerelease: boolean; draft: boolean }[]>(
      http,
      `/repos/${owner}/${repo}/releases?per_page=30`,
    ),
  pulls: (http: HttpClient, owner: string, repo: string) =>
    gh<{ state: string; merged_at: string | null; created_at: string }[]>(
      http,
      `/repos/${owner}/${repo}/pulls?state=all&per_page=50`,
    ),
  closedIssueCount: async (http: HttpClient, owner: string, repo: string) => {
    const r = await gh<{ total_count: number }>(
      http,
      `/search/issues?q=${encodeURIComponent(`repo:${owner}/${repo} type:issue state:closed`)}&per_page=1`,
    );
    return r?.total_count ?? null;
  },
  rootContents: (http: HttpClient, owner: string, repo: string) =>
    gh<{ name: string; type: string; path: string }[]>(http, `/repos/${owner}/${repo}/contents/`),
  workflows: (http: HttpClient, owner: string, repo: string) =>
    gh<{ total_count: number; workflows: { name: string; state: string }[] }>(http, `/repos/${owner}/${repo}/actions/workflows`),
  languages: (http: HttpClient, owner: string, repo: string) => gh<Record<string, number>>(http, `/repos/${owner}/${repo}/languages`),
  readme: async (http: HttpClient, owner: string, repo: string) => {
    const r = await gh<{ content: string; encoding: string }>(http, `/repos/${owner}/${repo}/readme`);
    if (!r?.content) return null;
    return Buffer.from(r.content, (r.encoding as BufferEncoding) || "base64").toString("utf8");
  },
  fileText: async (http: HttpClient, owner: string, repo: string, path: string) => {
    const r = await gh<{ content?: string; encoding?: string; size?: number }>(
      http,
      `/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    );
    if (!r?.content || (r.size ?? 0) > 500_000) return null;
    return Buffer.from(r.content, "base64").toString("utf8");
  },
};

// ---------------------------------------------------------------- OSV (dependency vulnerabilities)

export interface DependencyVulnerability {
  name: string;
  version: string;
  ids: string[];
}

/** Query OSV for npm dependencies pinned in package.json (ranges reduced to their base version). */
export async function osvCheckNpm(http: HttpClient, deps: Record<string, string>): Promise<{
  checked: number;
  vulnerable: DependencyVulnerability[];
  skipped: number;
}> {
  const queries: { name: string; version: string }[] = [];
  let skipped = 0;
  for (const [name, range] of Object.entries(deps)) {
    const m = /^[\^~=v]?(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(range.trim());
    if (m) queries.push({ name, version: m[1] });
    else skipped++;
  }
  const batch = queries.slice(0, 100);
  if (!batch.length) return { checked: 0, vulnerable: [], skipped };
  const r = await http.postJson<{ results: { vulns?: { id: string }[] }[] }>(
    "https://api.osv.dev/v1/querybatch",
    { queries: batch.map((q) => ({ package: { name: q.name, ecosystem: "npm" }, version: q.version })) },
    { provider: "osv", retries: 1 },
  );
  const vulnerable = batch
    .map((q, i) => ({ ...q, ids: (r.results[i]?.vulns ?? []).map((v) => v.id) }))
    .filter((v) => v.ids.length > 0);
  return { checked: batch.length, vulnerable, skipped: skipped + (queries.length - batch.length) };
}
