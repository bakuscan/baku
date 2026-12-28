/**
 * Initial investigation plan derived from the classified target.
 *
 * "initial" modules run immediately. "on-discovery" modules run only if
 * reconnaissance links the target to the relevant asset (e.g. a token
 * contract found on the official website), which avoids wasted API calls.
 */
import type { ClassifiedTarget, TargetKind } from "@/lib/targets/classify";

export type ModuleId =
  | "recon"
  | "website"
  | "social_x"
  | "github"
  | "community"
  | "token"
  | "developer_wallets"
  | "contract_security"
  | "claims"
  | "correlation"
  | "report";

export const MODULE_LABELS: Record<ModuleId, string> = {
  recon: "Reconnaissance & identity graph",
  website: "Website audit",
  social_x: "X investigation",
  github: "GitHub analysis",
  community: "Telegram / Discord presence",
  token: "Token, market & holder analysis",
  developer_wallets: "Developer wallet investigation",
  contract_security: "Smart contract security",
  claims: "Claim verification",
  correlation: "Evidence correlation",
  report: "Final report",
};

export type ModuleTrigger = "initial" | "on-discovery" | "always";

export interface PlannedModule {
  id: ModuleId;
  trigger: ModuleTrigger;
  reason: string;
}

const ENTRY_MODULES: Record<TargetKind, ModuleId[]> = {
  website: ["website"],
  x_profile: ["social_x"],
  x_post: ["social_x"],
  github_repo: ["github"],
  github_owner: ["github"],
  contract_address: ["token", "contract_security", "developer_wallets"],
  token_symbol: [],
  project_name: [],
};

const DISCOVERY_REASONS: Partial<Record<ModuleId, string>> = {
  website: "Runs once an official website is identified.",
  social_x: "Runs once an official X account is identified.",
  github: "Runs once official repositories are identified.",
  community: "Runs once Telegram or Discord links are found on official channels.",
  token: "Runs once a token contract is linked to the project.",
  contract_security: "Runs once a token contract is linked to the project.",
  developer_wallets: "Runs once deployer or disclosed team wallets are identified.",
  claims: "Runs once project claims (partners, audits, listings) are extracted.",
};

const ORDER: ModuleId[] = [
  "website",
  "social_x",
  "github",
  "community",
  "token",
  "contract_security",
  "developer_wallets",
  "claims",
];

export function planInvestigation(target: ClassifiedTarget): PlannedModule[] {
  const entry = new Set(ENTRY_MODULES[target.kind]);
  const plan: PlannedModule[] = [
    {
      id: "recon",
      trigger: "always",
      reason:
        target.kind === "token_symbol" || target.kind === "project_name"
          ? "Resolve the name to candidate official sources before any analysis."
          : "Extract identity signals and discover linked accounts, repos and contracts.",
    },
  ];
  for (const id of ORDER) {
    plan.push(
      entry.has(id)
        ? { id, trigger: "initial", reason: "Directly applicable to the submitted target." }
        : { id, trigger: "on-discovery", reason: DISCOVERY_REASONS[id] ?? "Runs if relevant evidence is discovered." },
    );
  }
  plan.push({ id: "correlation", trigger: "always", reason: "Cross-check findings across modules for contradictions." });
  plan.push({ id: "report", trigger: "always", reason: "Score, verdict, evidence references and limitations." });
  return plan;
}
