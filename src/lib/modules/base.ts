import type { LlmProvider } from "@/lib/ai/llm";
import type { HttpClient } from "@/lib/http/client";
import type { ModuleId } from "@/lib/investigation/plan";
import type {
  ComponentDraft,
  EvidenceDraft,
  FindingDraft,
  IdentityEdge,
  IdentityGraph,
  IdentityNode,
  ModuleResult,
  ModuleStatus,
  TokenRef,
} from "@/lib/investigation/types";
import type { PageExtract } from "@/lib/recon/extract";
import type { ClassifiedTarget } from "@/lib/targets/classify";

/** Shared, typed scratchpad that modules use to hand data to later modules. */
export interface SharedState {
  homepage?: { extract: PageExtract; status: number; headers: Record<string, string>; finalUrl: string; redirectChain: { url: string; status: number }[] };
  website?: string;
  token?: TokenRef;
  tokenAltChains?: string[];
  holderCount?: number | null;
  creatorAddress?: string | null;
  ownerAddress?: string | null;
  creatorPercent?: number | null;
  lpLockedPct?: number | null;
  tokenCreatedAt?: string | null;
  githubLastPush?: string | null;
  xProfileLinks?: string[];
  dexWebsites?: string[];
  dexIds?: string[];
}

export interface ModuleContext {
  investigationId: string;
  target: ClassifiedTarget;
  http: HttpClient;
  signal: AbortSignal;
  graph: GraphBuilder;
  results: Partial<Record<ModuleId, ModuleResult>>;
  shared: SharedState;
  llm: LlmProvider | null;
  dataDir: string;
  /** Report live activity (shown in the investigation UI). */
  log(message: string): Promise<void>;
  /** Publish interim results for the live view (replaces the step's detail while it runs). */
  progress?(detail: unknown): void;
  /** Per-investigation memoisation so parallel modules share provider responses. */
  memo<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export function createMemo() {
  const cache = new Map<string, Promise<unknown>>();
  return function memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key) as Promise<T>;
  };
}

export type InvestigationModule = (ctx: ModuleContext) => Promise<ModuleResult>;

export class ResultBuilder {
  private evidence: EvidenceDraft[] = [];
  private findings: FindingDraft[] = [];
  private components: ComponentDraft[] = [];
  private limitations: string[] = [];
  private readonly startedAt = new Date().toISOString();

  constructor(readonly module: ModuleId) {}

  /** Adds evidence and returns its namespaced key. */
  addEvidence(e: Omit<EvidenceDraft, "capturedAt" | "key"> & { key: string; capturedAt?: string }): string {
    const key = `${this.module}:${e.key}`;
    if (!this.evidence.some((x) => x.key === key)) {
      this.evidence.push({ ...e, key, capturedAt: e.capturedAt ?? new Date().toISOString() });
    }
    return key;
  }

  addFinding(f: FindingDraft) {
    this.findings.push({ ...f, confidence: Math.min(1, Math.max(0, f.confidence)) });
  }

  addComponent(c: ComponentDraft) {
    this.components.push(c);
  }

  addLimitation(s: string) {
    if (!this.limitations.includes(s)) this.limitations.push(s);
  }

  build<T>(status: ModuleStatus, summary: string, data: T | null): ModuleResult<T> {
    return {
      module: this.module,
      status,
      summary,
      data,
      evidence: this.evidence,
      findings: this.findings,
      components: this.components,
      limitations: this.limitations,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
    };
  }
}

export function skipped(module: ModuleId, reason: string): ModuleResult {
  const b = new ResultBuilder(module);
  b.addLimitation(reason);
  return b.build("skipped", reason, null);
}

/** Identity graph with confidence that only ever increases on corroboration. */
export class GraphBuilder {
  private nodes = new Map<string, IdentityNode>();
  private edges: IdentityEdge[] = [];

  static nodeId(type: IdentityNode["type"], key: string): string {
    return `${type}:${key.toLowerCase()}`;
  }

  upsert(node: Omit<IdentityNode, "id"> & { key: string }): string {
    const id = GraphBuilder.nodeId(node.type, node.key);
    const prev = this.nodes.get(id);
    const { key: _key, ...rest } = node;
    void _key;
    if (!prev) this.nodes.set(id, { id, ...rest });
    else this.nodes.set(id, { ...prev, ...rest, confidence: Math.max(prev.confidence, rest.confidence), isTarget: prev.isTarget || rest.isTarget });
    return id;
  }

  link(edge: IdentityEdge) {
    if (!this.edges.some((e) => e.from === edge.from && e.to === edge.to && e.relation === edge.relation)) this.edges.push(edge);
    // Bidirectional corroboration raises confidence in both nodes.
    const reverse = this.edges.find((e) => e.from === edge.to && e.to === edge.from);
    if (reverse) {
      for (const id of [edge.from, edge.to]) {
        const n = this.nodes.get(id);
        if (n) n.confidence = Math.max(n.confidence, 0.95);
      }
    }
  }

  get(id: string) {
    return this.nodes.get(id);
  }

  byType(type: IdentityNode["type"]): IdentityNode[] {
    return [...this.nodes.values()].filter((n) => n.type === type).sort((a, b) => b.confidence - a.confidence);
  }

  hasEdge(from: string, to: string): boolean {
    return this.edges.some((e) => e.from === from && e.to === to);
  }

  toJSON(): IdentityGraph {
    return { nodes: [...this.nodes.values()], edges: this.edges };
  }
}

// ---------------------------------------------------------------- small helpers

export const clampScore = (n: number) => Math.round(Math.min(100, Math.max(0, n)));

export function bands(value: number, table: [number, number][], fallback: number): number {
  for (const [threshold, score] of table) if (value <= threshold) return score;
  return fallback;
}

export function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? (Date.now() - t) / 86_400_000 : null;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(n < 1 ? 6 : 2)}`;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message.split("\n")[0].slice(0, 240) : String(e).slice(0, 240);
}
