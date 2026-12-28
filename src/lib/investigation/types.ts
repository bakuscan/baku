import type { ChainFamily } from "@/lib/chains/types";
import type { FindingSeverity, FindingStatus } from "@/lib/scoring/engine";
import type { CategoryId } from "@/lib/scoring/methodology";
import type { ClassifiedTarget } from "@/lib/targets/classify";

import type { ModuleId } from "./plan";

/** Evidence is referenced by a module-local key until persisted. */
export interface EvidenceDraft {
  key: string;
  kind: "page" | "api" | "onchain" | "social" | "code" | "derived";
  title: string;
  sourceName: string;
  sourceUrl?: string;
  excerpt?: string;
  data?: unknown;
  capturedAt: string;
}

export interface FindingDraft {
  category: CategoryId;
  title: string;
  severity: FindingSeverity;
  status: FindingStatus;
  confidence: number;
  explanation: string;
  recommendation?: string;
  evidenceKeys: string[];
  scamIndicator?: boolean;
}

export interface ComponentDraft {
  id: string;
  category: CategoryId;
  label: string;
  score: number | null;
  weight?: number;
  confidence: number;
  evidenceKeys: string[];
  explanation?: string;
}

export type ModuleStatus = "completed" | "partial" | "skipped" | "failed";

export interface ModuleResult<T = unknown> {
  module: ModuleId;
  status: ModuleStatus;
  summary: string;
  data: T | null;
  evidence: EvidenceDraft[];
  findings: FindingDraft[];
  components: ComponentDraft[];
  limitations: string[];
  startedAt: string;
  finishedAt: string;
}

// ---------------------------------------------------------------- identity graph

export type IdentityNodeType =
  | "website"
  | "x"
  | "github_owner"
  | "github_repo"
  | "telegram"
  | "discord"
  | "docs"
  | "whitepaper"
  | "token"
  | "wallet";

export interface IdentityNode {
  id: string;
  type: IdentityNodeType;
  label: string;
  url?: string;
  /** Token nodes: chain + address. Wallet nodes: chain + address + role. */
  chainId?: string;
  family?: ChainFamily;
  address?: string;
  role?: string;
  /** Confidence (0-1) that this node belongs to the investigated project. */
  confidence: number;
  isTarget?: boolean;
}

export interface IdentityEdge {
  from: string;
  to: string;
  relation: string;
  /** Where the link was observed (e.g. "official website footer"). */
  source: string;
  confidence: number;
}

export interface IdentityGraph {
  nodes: IdentityNode[];
  edges: IdentityEdge[];
}

export interface TokenRef {
  chainId: string;
  family: ChainFamily;
  address: string;
  name?: string | null;
  symbol?: string | null;
}

export interface InvestigationResult {
  target: ClassifiedTarget;
  graph: IdentityGraph;
  modules: Partial<Record<ModuleId, ModuleResult>>;
  limitations: string[];
  candidates?: { label: string; chainId: string; address: string; liquidityUsd: number | null; url?: string }[];
  summary?: string;
  summarySource?: "llm" | "template";
  requestCount: number;
  durationMs: number;
  /** Set only for runs driven by mock fixtures (tests, demo seed). Rendered as a TEST DATA banner. */
  testData?: boolean;
}
