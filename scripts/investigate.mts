/**
 * Run one investigation from the command line against real providers:
 *   npm run investigate -- https://example.com
 * Results are stored under a local CLI user (a placeholder wallet nobody can sign for).
 */
import { findOrCreateWalletUser } from "@/lib/auth/users";
import { asSystem } from "@/lib/db/context";
import { getDb } from "@/lib/db/client";
import { runInvestigation } from "@/lib/investigation/engine";
import { createInvestigation, getReportBundle } from "@/lib/investigation/service";

const target = process.argv.slice(2).join(" ").trim();
if (!target) {
  console.error("Usage: npm run investigate -- <url | address | $SYMBOL | name>");
  process.exit(1);
}

const wallet = "0x000000000000000000000000000000000000c111";
const userId = await findOrCreateWalletUser({ address: wallet, displayName: "CLI" });
await asSystem((q) => q.query("UPDATE subscriptions SET plan='enterprise' WHERE user_id=$1", [userId]));
const user = { id: userId, wallet, role: "user" as const, displayName: "CLI", plan: "enterprise" as const };

const id = await createInvestigation(user, target);
await asSystem((q) => q.query("UPDATE investigation_jobs SET status='completed' WHERE investigation_id=$1", [id]));
console.log(`Investigation ${id} started for ${target}`);
const t0 = Date.now();
await runInvestigation(id);
const b = await getReportBundle(user, id);
console.log(`\nStatus: ${b?.investigation.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (b?.score) {
  console.log(`Verdict: ${b.score.verdict} · score ${b.score.overall ?? "—"} (${b.score.label ?? "n/a"}) · coverage ${Math.round(b.score.coverage * 100)}% · confidence ${Math.round(b.score.confidence * 100)}%`);
  for (const c of b.score.categories) console.log(`  ${c.label.padEnd(34)} ${c.score === null ? "  —" : String(Math.round(c.score)).padStart(3)}  (${Math.round(c.coverage * 100)}% coverage)`);
}
for (const [m, r] of Object.entries(b?.result?.modules ?? {})) console.log(`  [${r?.status}] ${m}: ${r?.summary}`);
console.log(`\nFindings (${b?.findings.length ?? 0}):`);
for (const f of b?.findings ?? []) console.log(`  ${f.severity.toUpperCase().padEnd(8)} ${f.status.padEnd(10)} ${f.title}`);
if (b?.investigation.error) console.log(`Error: ${b.investigation.error}`);
console.log(`\nReport: /report/${id}`);
await (await getDb()).close();
