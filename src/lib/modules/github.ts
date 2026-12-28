/**
 * GitHub investigation. Stars are reported but never treated as a quality
 * signal. Development health comes from commit cadence, contributor
 * diversity, releases, CI, tests, docs and dependency vulnerabilities (OSV).
 */
import { HttpError } from "@/lib/http/client";
import { github, osvCheckNpm, type GhRepo } from "@/lib/providers/github";

import { ResultBuilder, bands, clampScore, daysSince, errorMessage, skipped, type ModuleContext } from "./base";

export async function githubModule(ctx: ModuleContext) {
  const repoNodes = ctx.graph.byType("github_repo");
  const ownerNodes = ctx.graph.byType("github_owner");
  if (!repoNodes.length && !ownerNodes.length) return skipped("github", "No GitHub organization or repository was linked to the project.");
  const b = new ResultBuilder("github");
  if (!process.env.GITHUB_TOKEN) b.addLimitation("GITHUB_TOKEN is not set; unauthenticated GitHub limits (60 requests/hour) apply.");

  try {
    // Pick the primary repository: an explicitly linked repo, else the owner's most recently pushed non-fork repo.
    let ownerLogin: string | undefined = repoNodes[0]?.label.split("/")[0] ?? ownerNodes[0]?.label;
    const linked = (
      await Promise.all(
        repoNodes.slice(0, 3).map((n) => {
          const [o, r] = n.label.split("/");
          return github.repo(ctx.http, o, r).catch(() => null);
        }),
      )
    ).filter((r): r is GhRepo => Boolean(r));
    await ctx.log(`Reading GitHub ${ownerLogin}`);
    const owner = ownerLogin ? await github.owner(ctx.http, ownerLogin) : null;
    if (!owner && !linked.length) {
      const ev = b.addEvidence({ key: "missing", kind: "code", title: `GitHub ${ownerLogin} not found`, sourceName: "GitHub API", sourceUrl: `https://github.com/${ownerLogin}` });
      b.addFinding({ category: "github", title: "Linked GitHub account does not exist", severity: "medium", status: "verified", confidence: 0.85, explanation: `The project links to github.com/${ownerLogin}, which could not be found (deleted, renamed or never existed).`, evidenceKeys: [ev] });
      return b.build("completed", "Linked GitHub account not found.", null);
    }
    let ownerRepos: GhRepo[] = [];
    if (owner) ownerRepos = ((await github.ownerRepos(ctx.http, owner)) ?? []).filter((r) => !r.fork);
    // Primary repository: the most actively maintained candidate. Linked repos win ties, but a
    // stale linked repo (e.g. brand assets) does not hide an active codebase in the same org.
    const activity = (r: GhRepo) => (r.archived ? -1e12 : new Date(r.pushed_at).getTime()) + Math.log10(r.stargazers_count + 1) * 86_400_000 * 30;
    const candidates = [...linked, ...ownerRepos.filter((r) => !linked.some((l) => l.full_name === r.full_name))];
    // pushed_at moves on any branch push (bots, dependency updates), so the top candidates are
    // compared by actual default-branch commits over 180 days.
    const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
    const shortlist = [...candidates].sort((a, c) => activity(c) - activity(a)).slice(0, 3);
    const measured = await Promise.all(shortlist.map(async (r) => ({ r, commits: (await github.commits(ctx.http, r.owner.login, r.name, since).catch(() => null)) ?? [] })));
    measured.sort((a, c) => c.commits.length - a.commits.length || c.r.stargazers_count - a.r.stargazers_count);
    const repo: GhRepo | null = measured[0]?.r ?? linked[0] ?? null;
    const preCommits = measured[0]?.commits ?? null;
    if (repo && linked.length && !linked.some((l) => l.full_name === repo.full_name)) {
      b.addLimitation(`The website links to ${linked.map((l) => l.full_name).join(", ")}, but ${repo.full_name} has the most recent development in the organization and was analysed instead.`);
    }
    ownerLogin = owner?.login ?? repo?.owner.login;
    const evOwner = b.addEvidence({ key: "owner", kind: "code", title: `${owner?.type ?? "Account"} ${ownerLogin}`, sourceName: "GitHub API", sourceUrl: `https://github.com/${ownerLogin}`, data: owner ? { type: owner.type, created_at: owner.created_at, public_repos: owner.public_repos, followers: owner.followers, blog: owner.blog } : null });

    if (!repo) {
      b.addComponent({ id: "github.activity", category: "github", label: "Development activity", score: 10, confidence: 0.7, evidenceKeys: [evOwner], explanation: "No public original repositories" });
      b.addFinding({ category: "github", title: "GitHub account has no public original repositories", severity: "medium", status: "verified", confidence: 0.8, explanation: "Claims of open development cannot be checked.", evidenceKeys: [evOwner] });
      return b.build("completed", `${ownerLogin}: no public original repositories.`, { owner, repos: [] });
    }

    const [o, n] = [repo.owner.login, repo.name];
    ctx.shared.githubLastPush = repo.pushed_at;
    await ctx.log(`Analysing ${o}/${n}`);
    const [commits, contributors, releases, pulls, root, workflows, languages, readme, closedIssues] = await Promise.all([
      preCommits ? Promise.resolve(preCommits) : github.commits(ctx.http, o, n, since).catch(() => null),
      github.contributors(ctx.http, o, n).catch(() => null),
      github.releases(ctx.http, o, n).catch(() => null),
      github.pulls(ctx.http, o, n).catch(() => null),
      github.rootContents(ctx.http, o, n).catch(() => null),
      github.workflows(ctx.http, o, n).catch(() => null),
      github.languages(ctx.http, o, n).catch(() => null),
      github.readme(ctx.http, o, n).catch(() => null),
      github.closedIssueCount(ctx.http, o, n).catch(() => null),
    ]);

    const evRepo = b.addEvidence({
      key: "repo",
      kind: "code",
      title: `${o}/${n}`,
      sourceName: "GitHub API",
      sourceUrl: repo.html_url,
      excerpt: repo.description ?? undefined,
      data: { stars: repo.stargazers_count, forks: repo.forks_count, open_issues: repo.open_issues_count, created_at: repo.created_at, pushed_at: repo.pushed_at, archived: repo.archived, license: repo.license?.spdx_id },
    });

    // ---- activity
    const commitList = commits ?? [];
    const commits90 = commitList.filter((c) => (daysSince(c.commit.author?.date) ?? 999) <= 90);
    const lastPush = daysSince(repo.pushed_at) ?? 9999;
    const evCommits = b.addEvidence({ key: "commits", kind: "code", title: `${commitList.length} commits in 180 days`, sourceName: "GitHub API", sourceUrl: `${repo.html_url}/commits`, data: commitList.slice(0, 15).map((c) => ({ sha: c.sha.slice(0, 7), date: c.commit.author?.date, author: c.author?.login ?? c.commit.author?.name, message: c.commit.message.split("\n")[0].slice(0, 100) })) });
    b.addComponent({ id: "github.activity", category: "github", label: "Recent commits", score: lastPush > 365 ? 5 : bands(-commits90.length, [[-60, 100], [-20, 85], [-5, 65], [-1, 40]], lastPush > 180 ? 15 : 25), weight: 2, confidence: 0.85, evidenceKeys: [evCommits], explanation: `${commits90.length} commits in 90 days; last push ${Math.round(lastPush)} days ago` });
    if (repo.archived) b.addFinding({ category: "github", title: "Primary repository is archived", severity: "medium", status: "verified", confidence: 0.95, explanation: `${o}/${n} is read-only; development has stopped there.`, evidenceKeys: [evRepo] });
    else if (lastPush > 180) b.addFinding({ category: "github", title: `No code pushed for ${Math.round(lastPush)} days`, severity: "medium", status: "verified", confidence: 0.85, explanation: "The primary repository shows no recent development.", evidenceKeys: [evRepo] });

    // ---- consistency: active weeks out of last 26
    const weeks = new Set(commitList.map((c) => Math.floor((Date.now() - new Date(c.commit.author?.date ?? 0).getTime()) / (7 * 86_400_000))));
    const activeWeeks = [...weeks].filter((w) => w < 26).length;
    if (commitList.length) {
      b.addComponent({ id: "github.consistency", category: "github", label: "Development consistency", score: clampScore((activeWeeks / 26) * 110), confidence: 0.75, evidenceKeys: [evCommits], explanation: `commits in ${activeWeeks} of the last 26 weeks` });
      // Bulk-dump pattern: most commits on a single day.
      const byDay = new Map<string, number>();
      for (const c of commitList) {
        const d = c.commit.author?.date?.slice(0, 10) ?? "";
        byDay.set(d, (byDay.get(d) ?? 0) + 1);
      }
      const peak = Math.max(...byDay.values());
      if (commitList.length >= 10 && peak / commitList.length > 0.7) {
        b.addFinding({ category: "github", title: "Most commits happened on a single day", severity: "low", status: "heuristic", confidence: 0.5, explanation: `${peak} of ${commitList.length} commits in 180 days share one date. This can indicate code imported in bulk rather than developed in the open.`, evidenceKeys: [evCommits] });
      }
    }

    // ---- contributors
    const authors = new Set(commits90.map((c) => c.author?.login ?? c.commit.author?.name).filter(Boolean));
    const humanContributors = (contributors ?? []).filter((c) => c.type !== "Bot");
    const evContrib = b.addEvidence({ key: "contributors", kind: "code", title: `${humanContributors.length} contributors`, sourceName: "GitHub API", sourceUrl: `${repo.html_url}/graphs/contributors`, data: humanContributors.slice(0, 15) });
    b.addComponent({ id: "github.contributors", category: "github", label: "Contributor diversity", score: bands(-authors.size, [[-10, 100], [-4, 85], [-2, 65], [-1, 40]], humanContributors.length > 1 ? 30 : 15), confidence: 0.75, evidenceKeys: [evContrib], explanation: `${authors.size} active authors in 90 days, ${humanContributors.length} all-time` });

    // ---- releases
    const published = (releases ?? []).filter((r) => !r.draft && r.published_at);
    const evRel = b.addEvidence({ key: "releases", kind: "code", title: `${published.length} releases`, sourceName: "GitHub API", sourceUrl: `${repo.html_url}/releases`, data: published.slice(0, 10) });
    const lastRelease = daysSince(published[0]?.published_at);
    b.addComponent({ id: "github.releases", category: "github", label: "Releases", score: published.length === 0 ? 35 : lastRelease !== null && lastRelease < 120 ? 95 : lastRelease !== null && lastRelease < 365 ? 70 : 45, weight: 0.75, confidence: 0.7, evidenceKeys: [evRel], explanation: published.length ? `${published.length} releases; latest ${Math.round(lastRelease ?? 0)} days ago` : "No published releases" });

    // ---- engineering hygiene
    const names = new Set((root ?? []).map((f) => f.name.toLowerCase()));
    const hasTests = [...names].some((nm) => /^(test|tests|__tests__|spec|specs|e2e)$/.test(nm)) || names.has("foundry.toml") || names.has("hardhat.config.ts") || names.has("hardhat.config.js") || names.has("jest.config.js") || names.has("vitest.config.ts") || names.has("pytest.ini");
    const ci = (workflows?.total_count ?? 0) > 0 || names.has(".gitlab-ci.yml") || names.has(".circleci");
    const evHygiene = b.addEvidence({ key: "hygiene", kind: "code", title: "Repository structure", sourceName: "GitHub API", sourceUrl: repo.html_url, data: { files: [...names].slice(0, 60), workflows: workflows?.workflows?.map((w) => w.name) ?? [], languages } });
    let hygiene = 0;
    if (repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION") hygiene += 20;
    if ((readme?.length ?? 0) > 1500) hygiene += 25;
    else if ((readme?.length ?? 0) > 300) hygiene += 12;
    if (ci) hygiene += 25;
    if (hasTests) hygiene += 30;
    b.addComponent({ id: "github.hygiene", category: "github", label: "Engineering practices", score: hygiene, confidence: 0.7, evidenceKeys: [evHygiene], explanation: `license=${repo.license?.spdx_id ?? "none"}, README ${readme?.length ?? 0} chars, CI=${ci}, tests=${hasTests}` });

    // ---- pull requests & issues
    const prs = pulls ?? [];
    const merged = prs.filter((p) => p.merged_at).length;
    if (prs.length || closedIssues !== null) {
      const closedRatio = closedIssues !== null && closedIssues + repo.open_issues_count > 0 ? closedIssues / (closedIssues + repo.open_issues_count) : null;
      b.addComponent({ id: "github.collaboration", category: "github", label: "PRs & issue handling", score: clampScore((prs.length ? Math.min(50, merged * 5) : 10) + (closedRatio !== null ? closedRatio * 50 : 25)), weight: 0.5, confidence: 0.55, evidenceKeys: [evRepo], explanation: `${merged}/${prs.length} recent PRs merged; ${closedIssues ?? "?"} closed vs ${repo.open_issues_count} open issues` });
    }

    // ---- dependencies (npm via OSV)
    let deps: Awaited<ReturnType<typeof osvCheckNpm>> | null = null;
    if (names.has("package.json")) {
      try {
        const pkg = JSON.parse((await github.fileText(ctx.http, o, n, "package.json")) ?? "{}") as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
        deps = await osvCheckNpm(ctx.http, { ...pkg.dependencies });
        const evDeps = b.addEvidence({ key: "deps", kind: "code", title: `OSV check of ${deps.checked} npm dependencies`, sourceName: "OSV.dev", sourceUrl: "https://osv.dev", data: deps });
        if (deps.checked > 0) {
          b.addComponent({ id: "github.dependencies", category: "github", label: "Dependency vulnerabilities", score: bands(deps.vulnerable.length, [[0, 100], [2, 70], [5, 45]], 20), weight: 0.75, confidence: 0.6, evidenceKeys: [evDeps], explanation: `${deps.vulnerable.length} of ${deps.checked} pinned runtime dependencies have known advisories` });
          if (deps.vulnerable.length) b.addFinding({ category: "github", title: `${deps.vulnerable.length} dependencies with known vulnerabilities`, severity: deps.vulnerable.length > 3 ? "medium" : "low", status: "verified", confidence: 0.7, explanation: deps.vulnerable.slice(0, 5).map((v) => `${v.name}@${v.version} (${v.ids.slice(0, 2).join(", ")})`).join("; "), evidenceKeys: [evDeps] });
        }
        if (deps.skipped) b.addLimitation(`${deps.skipped} dependencies use version ranges and were not checked against OSV.`);
      } catch (e) {
        b.addLimitation(`Dependency check failed: ${errorMessage(e)}`);
      }
    } else {
      b.addLimitation("Dependency vulnerability checks currently cover npm projects only.");
    }
    if (repo.stargazers_count > 1000 && commits90.length === 0) {
      b.addFinding({ category: "github", title: "High star count but no recent commits", severity: "info", status: "verified", confidence: 0.8, explanation: `${repo.stargazers_count.toLocaleString("en-US")} stars do not reflect current development activity.`, evidenceKeys: [evRepo, evCommits] });
    }

    const accountAge = daysSince(owner?.created_at);
    return b.build("completed", `${o}/${n}: ${commits90.length} commits/90d, ${authors.size} active authors, ${published.length} releases.`, {
      owner: owner ? { login: owner.login, type: owner.type, createdAt: owner.created_at, publicRepos: owner.public_repos, followers: owner.followers, accountAgeDays: accountAge } : null,
      repo: { fullName: repo.full_name, url: repo.html_url, description: repo.description, stars: repo.stargazers_count, forks: repo.forks_count, watchers: repo.subscribers_count ?? repo.watchers_count, openIssues: repo.open_issues_count, closedIssues, license: repo.license?.spdx_id ?? null, createdAt: repo.created_at, pushedAt: repo.pushed_at, archived: repo.archived, defaultBranch: repo.default_branch, language: repo.language },
      activity: { commits180: commitList.length, commits90: commits90.length, activeWeeks26: activeWeeks, activeAuthors90: authors.size, contributors: humanContributors.length, lastPushDays: Math.round(lastPush) },
      weeklyCommits: Array.from({ length: 26 }, (_, i) => ({ week: 25 - i, commits: commitList.filter((c) => Math.floor((Date.now() - new Date(c.commit.author?.date ?? 0).getTime()) / (7 * 86_400_000)) === 25 - i).length })),
      releases: published.slice(0, 10).map((r) => ({ tag: r.tag_name, publishedAt: r.published_at, prerelease: r.prerelease })),
      pulls: { sampled: prs.length, merged },
      hygiene: { license: repo.license?.spdx_id ?? null, readmeChars: readme?.length ?? 0, ci, hasTests, workflows: workflows?.workflows?.map((w) => w.name) ?? [] },
      languages,
      dependencies: deps,
      otherRepos: ownerRepos.slice(0, 10).map((r) => ({ name: r.name, stars: r.stargazers_count, pushedAt: r.pushed_at, url: r.html_url })),
    });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 429)) return skipped("github", "GitHub API rate limit reached; set GITHUB_TOKEN for higher limits.");
    b.addLimitation(`GitHub analysis failed: ${errorMessage(e)}`);
    return b.build("failed", "GitHub analysis failed.", null);
  }
}
