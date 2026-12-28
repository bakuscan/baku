/**
 * Smart contract security (read-only). Findings distinguish:
 * - verified: observed on-chain or corroborated by two independent sources,
 * - heuristic: a single automated scanner's flag,
 * - unverified: claims we could not check.
 * Nothing here is a formal audit.
 */
import { getChain } from "@/lib/chains/registry";
import type { FindingSeverity } from "@/lib/scoring/engine";
import { ExplorerUnavailableError, HONEYPOT_CHAINS, etherscanSource, honeypotCheck } from "@/lib/providers/security";

import { ResultBuilder, clampScore, errorMessage, skipped, type ModuleContext } from "./base";
import { BURN_ADDRESSES, evmOwner, evmSecurity, nonEvmSecurity, solanaMint } from "./onchain-data";

const NON_EVM_FLAG_LABELS: Record<string, [string, string]> = {
  closable: ["Token accounts can be closed by an authority", "An authority can close token accounts."],
  balance_mutable_authority: ["An authority can change balances", "Balances can be modified by a privileged account."],
  transfer_fee_upgradable: ["Transfer fee can be changed", "The transfer fee configuration can be upgraded."],
  transfer_hook: ["Transfer hook is set", "A program runs on every transfer and could restrict or tax it."],
  metadata_mutable: ["Token metadata can be changed", "Name, symbol or image can be changed by the update authority, which enables impersonation."],
  non_transferable: ["Token is non-transferable", "Holders cannot transfer this token."],
  default_account_state_upgradable: ["Default account state can be changed", "New token accounts could be created frozen."],
  blacklist: ["Blacklist capability", "Specific addresses can be blocked."],
  metadata_modifiable: ["Coin metadata can be changed", "Name, symbol or icon can be changed."],
  contract_upgradeable: ["Package is upgradeable", "Coin logic can be changed after deployment."],
  mintable: ["New coins can be minted", "Supply can be increased."],
};

const flagTitle = (k: string) => NON_EVM_FLAG_LABELS[k]?.[0] ?? k.replace(/_/g, " ");
const flagWhy = (k: string) => NON_EVM_FLAG_LABELS[k]?.[1] ?? "Reported by GoPlus.";

interface Privilege {
  key: string;
  label: string;
  present: boolean | null;
  severity: FindingSeverity;
  why: string;
}

export async function securityModule(ctx: ModuleContext) {
  const t = ctx.shared.token;
  if (!t) return skipped("contract_security", "No token contract was linked to the project.");
  const b = new ResultBuilder("contract_security");
  const chain = getChain(t.chainId)!;
  b.addLimitation("Automated checks only. This is not a formal security audit; absence of a flag does not prove a contract is safe.");
  await ctx.log("Running smart contract security checks");

  if (t.family === "evm") return evmChecks(ctx, b, chain.id);
  if (t.family === "solana") return solanaChecks(ctx, b);
  b.addLimitation(`Automated contract security checks are not available for ${chain.name} with the configured providers.`);
  return b.build("skipped", `No security provider for ${chain.name}.`, null);
}

async function evmChecks(ctx: ModuleContext, b: ResultBuilder, chainId: string) {
  const t = ctx.shared.token!;
  const [sec, hp, src, owner] = await Promise.all([
    evmSecurity(ctx, t).catch((e) => {
      b.addLimitation(`GoPlus check failed: ${errorMessage(e)}`);
      return null;
    }),
    HONEYPOT_CHAINS.has(chainId)
      ? honeypotCheck(ctx.http, chainId, t.address).catch((e) => {
          b.addLimitation(`Honeypot.is simulation failed: ${errorMessage(e)}`);
          return null;
        })
      : Promise.resolve(null),
    etherscanSource(ctx.http, chainId, t.address).catch((e) => {
      b.addLimitation(e instanceof ExplorerUnavailableError ? `Contract source check skipped: ${e.message}` : `Explorer check failed: ${errorMessage(e)}`);
      return null;
    }),
    evmOwner(ctx, t).catch(() => null),
  ]);
  if (!getChain(chainId)!.providerIds.goplus) b.addLimitation(`GoPlus token security does not cover ${getChain(chainId)!.name}, so taxes, honeypot flags and owner powers were not checked.`);
  if (!HONEYPOT_CHAINS.has(chainId)) b.addLimitation(`Buy/sell simulation (Honeypot.is) is not available on ${getChain(chainId)!.name}.`);

  const evGo = sec ? b.addEvidence({ key: "goplus", kind: "api", title: "GoPlus token security", sourceName: "GoPlus Security", sourceUrl: `https://gopluslabs.io/token-security/${getChain(chainId)!.providerIds.goplus}/${t.address}`, data: sec }) : null;
  const evHp = hp ? b.addEvidence({ key: "honeypot", kind: "api", title: "Honeypot.is buy/sell simulation", sourceName: "Honeypot.is", sourceUrl: `https://honeypot.is/?address=${t.address}`, data: hp }) : null;
  const evSrc = src ? b.addEvidence({ key: "source", kind: "onchain", title: src.verified ? `Verified source: ${src.contractName}` : "Source not verified", sourceName: "Etherscan V2", sourceUrl: `${getChain(chainId)!.explorer.address(t.address)}#code`, data: src }) : null;

  // ---- verification
  const verified = src?.verified ?? sec?.openSource ?? null;
  const verifiedEv = [evSrc ?? evGo].filter(Boolean) as string[];
  if (verified !== null) {
    b.addComponent({ id: "contract.verified", category: "contract_security", label: "Source code verified", score: verified ? 100 : 15, confidence: src ? 0.95 : 0.7, evidenceKeys: verifiedEv, explanation: verified ? "source code is published and verified on the explorer" : "source code is not verified, so behaviour cannot be inspected" });
    if (!verified) b.addFinding({ category: "contract_security", title: "Contract source code is not verified", severity: "high", status: src ? "verified" : "heuristic", confidence: src ? 0.95 : 0.7, explanation: "Unverified contracts can hide arbitrary logic (fees, blacklists, minting). Treat with caution.", evidenceKeys: verifiedEv });
  }

  // ---- honeypot (two-source corroboration for the scam indicator)
  const goHoney = sec?.honeypot === true || sec?.cannotSellAll === true;
  const simHoney = hp?.simulationSuccess === true && hp.isHoneypot === true;
  const honeyEv = [evGo, evHp].filter(Boolean) as string[];
  if (sec || hp?.simulationSuccess) {
    const isHoney = goHoney || simHoney;
    b.addComponent({ id: "contract.honeypot", category: "contract_security", label: "Can holders sell?", score: isHoney ? 0 : 100, weight: 2, confidence: goHoney && simHoney ? 0.95 : hp?.simulationSuccess ? 0.85 : 0.65, evidenceKeys: honeyEv, explanation: isHoney ? "sell restrictions detected" : "no sell restriction detected by the available scanners" });
    if (isHoney) {
      const both = goHoney && simHoney;
      b.addFinding({
        category: "contract_security",
        title: both ? "Honeypot: selling is blocked (confirmed by two sources)" : "Possible honeypot: selling may be blocked",
        severity: "critical",
        status: both ? "verified" : "heuristic",
        confidence: both ? 0.92 : 0.65,
        explanation: `${goHoney ? "GoPlus flags the token as a honeypot or as unable to sell all tokens. " : ""}${simHoney ? `Honeypot.is simulation: ${hp?.honeypotReason ?? "sell failed"}.` : ""}`,
        recommendation: "Do not buy. If you hold this token, assume you may not be able to sell.",
        evidenceKeys: honeyEv,
        scamIndicator: both,
      });
    }
  }

  // ---- taxes
  const buyTax = hp?.simulationSuccess ? hp.buyTax : sec?.buyTax ?? null;
  const sellTax = hp?.simulationSuccess ? hp.sellTax : sec?.sellTax ?? null;
  if (buyTax !== null || sellTax !== null) {
    const max = Math.max(buyTax ?? 0, sellTax ?? 0);
    b.addComponent({ id: "contract.taxes", category: "contract_security", label: "Buy/sell taxes", score: max <= 1 ? 100 : max <= 5 ? 85 : max <= 10 ? 60 : max <= 25 ? 30 : 5, confidence: hp?.simulationSuccess ? 0.85 : 0.6, evidenceKeys: honeyEv, explanation: `buy ${buyTax?.toFixed(1) ?? "?"}%, sell ${sellTax?.toFixed(1) ?? "?"}%${sec?.slippageModifiable ? "; owner can change taxes" : ""}` });
    if (max > 10) b.addFinding({ category: "contract_security", title: `High trading tax (${max.toFixed(1)}%)`, severity: max > 25 ? "high" : "medium", status: hp?.simulationSuccess ? "verified" : "heuristic", confidence: 0.75, explanation: `Buy tax ${buyTax?.toFixed(1) ?? "?"}%, sell tax ${sellTax?.toFixed(1) ?? "?"}%.`, evidenceKeys: honeyEv });
  }

  // ---- owner privileges
  const ownerAddr = (sec?.ownerAddress ?? owner ?? "").toLowerCase();
  const renounced = ownerAddr ? BURN_ADDRESSES.has(ownerAddr) : null;
  ctx.shared.ownerAddress = ownerAddr || null;
  const privileges: Privilege[] = sec
    ? [
        { key: "mintable", label: "Owner can mint new tokens", present: sec.mintable, severity: "high", why: "Supply can be inflated, diluting holders." },
        { key: "owner_change_balance", label: "Owner can modify balances", present: sec.ownerChangeBalance, severity: "critical", why: "The owner can change any holder's balance." },
        { key: "hidden_owner", label: "Hidden owner", present: sec.hiddenOwner, severity: "high", why: "Ownership appears renounced but control is retained." },
        { key: "take_back_ownership", label: "Ownership can be reclaimed", present: sec.canTakeBackOwnership, severity: "high", why: "Renouncement can be reversed." },
        { key: "blacklist", label: "Blacklist function", present: sec.blacklist, severity: "medium", why: "Specific wallets can be blocked from trading." },
        { key: "pausable", label: "Transfers can be paused", present: sec.transferPausable, severity: "medium", why: "Trading can be halted at will." },
        { key: "tax_modifiable", label: "Taxes can be changed", present: sec.slippageModifiable, severity: "medium", why: "Fees can be raised after purchase, up to 100%." },
        { key: "personal_tax", label: "Per-wallet tax control", present: sec.personalSlippageModifiable, severity: "high", why: "Individual wallets can be given punitive taxes." },
        { key: "selfdestruct", label: "Self-destruct", present: sec.selfDestruct, severity: "high", why: "The contract can be destroyed." },
        { key: "external_call", label: "External calls", present: sec.externalCall, severity: "low", why: "Behaviour depends on other contracts." },
        { key: "proxy", label: "Upgradeable proxy", present: sec.proxy ?? src?.proxy ?? null, severity: "medium", why: "Logic can be replaced after deployment." },
        { key: "trading_cooldown", label: "Trading cooldown", present: sec.tradingCooldown, severity: "low", why: "Trades can be rate-limited." },
        { key: "anti_whale_modifiable", label: "Max tx / wallet limits modifiable", present: sec.antiWhaleModifiable, severity: "low", why: "Limits can be tightened to trap holders." },
      ]
    : [];
  const active = privileges.filter((p) => p.present === true);
  if (sec) {
    const weightOf: Record<FindingSeverity, number> = { critical: 45, high: 25, medium: 12, low: 5, info: 0, positive: 0 };
    let s = 100 - active.reduce((acc, p) => acc + weightOf[p.severity], 0);
    if (renounced && active.every((p) => p.key !== "hidden_owner" && p.key !== "take_back_ownership" && p.key !== "proxy")) s = Math.max(s, 85);
    b.addComponent({ id: "contract.privileges", category: "contract_security", label: "Owner privileges", score: clampScore(s), weight: 1.5, confidence: 0.7, evidenceKeys: [evGo!], explanation: active.length ? `${active.map((p) => p.label).join(", ")}${renounced ? " (ownership renounced)" : ""}` : `no risky owner functions flagged${renounced ? "; ownership renounced" : ""}` });
    for (const p of active) {
      // A renounced owner neutralises most owner-gated functions.
      const sev: FindingSeverity = renounced && !["hidden_owner", "take_back_ownership", "proxy", "owner_change_balance"].includes(p.key) ? "low" : p.severity;
      b.addFinding({ category: "contract_security", title: p.label, severity: sev, status: "heuristic", confidence: 0.7, explanation: `${p.why}${renounced ? " Ownership is renounced, which limits owner-gated functions." : ""} Reported by GoPlus.`, evidenceKeys: [evGo!] });
    }
  }
  if (src?.privilegedFunctions.length) {
    b.addFinding({ category: "contract_security", title: `${src.privilegedFunctions.length} privileged functions in verified ABI`, severity: "info", status: "verified", confidence: 0.9, explanation: `Functions: ${src.privilegedFunctions.slice(0, 12).join(", ")}. Whether these are owner-restricted requires manual review.`, evidenceKeys: [evSrc!] });
  }
  if (sec?.airdropScam || sec?.fakeToken) b.addFinding({ category: "contract_security", title: sec.fakeToken ? "Flagged as a counterfeit token" : "Flagged as an airdrop scam", severity: "critical", status: "heuristic", confidence: 0.7, explanation: "Reported by GoPlus.", evidenceKeys: [evGo!] });
  if (sec?.trustList) b.addFinding({ category: "contract_security", title: "Listed on GoPlus trust list", severity: "positive", status: "heuristic", confidence: 0.7, explanation: "GoPlus classifies this as a well-known token.", evidenceKeys: [evGo!] });
  if (hp?.holderAnalysis && hp.holderAnalysis.holders > 20 && hp.holderAnalysis.failed / hp.holderAnalysis.holders > 0.2) {
    b.addFinding({ category: "contract_security", title: `${hp.holderAnalysis.failed} of ${hp.holderAnalysis.holders} simulated holder sells failed`, severity: "high", status: "verified", confidence: 0.75, explanation: "Honeypot.is simulated sells for existing holders and a large share failed.", evidenceKeys: [evHp!] });
  }

  return b.build(sec || src || hp ? "completed" : "partial", `${verified === null ? "Verification unknown" : verified ? "Verified source" : "Unverified source"}; ${sec || src ? `${active.length} risky privileges` : "owner powers not checked"}; ${goHoney || simHoney ? "HONEYPOT indicators" : sec || hp ? "no honeypot indicators" : "honeypot not checked"}.`, {
    family: "evm",
    verified,
    contract: src,
    goplus: sec ? { ...sec, holders: undefined, lpHolders: undefined } : null,
    honeypot: hp,
    owner: ownerAddr || null,
    renounced,
    privileges: privileges.map(({ key, label, present, severity }) => ({ key, label, present, severity })),
    taxes: { buy: buyTax, sell: sellTax },
  });
}

async function solanaChecks(ctx: ModuleContext, b: ResultBuilder) {
  const t = ctx.shared.token!;
  const [mint, sec] = await Promise.all([
    solanaMint(ctx, t).catch((e) => {
      b.addLimitation(`Mint account lookup failed: ${errorMessage(e)}`);
      return null;
    }),
    nonEvmSecurity(ctx, t).catch((e) => {
      b.addLimitation(`GoPlus Solana check failed: ${errorMessage(e)}`);
      return null;
    }),
  ]);
  if (!mint && !sec) return b.build("partial", "No security data available.", null);
  const evMint = mint ? b.addEvidence({ key: "mint", kind: "onchain", title: "SPL mint account", sourceName: "Solana RPC", sourceUrl: getChain("solana")!.explorer.token(t.address), data: mint }) : null;
  const evGo = sec ? b.addEvidence({ key: "goplus", kind: "api", title: "GoPlus Solana token security", sourceName: "GoPlus Security", data: sec.flags }) : null;

  if (mint) {
    ctx.shared.creatorAddress = mint.mintAuthority;
    b.addComponent({ id: "contract.mint_authority", category: "contract_security", label: "Mint authority", score: mint.mintAuthority ? 25 : 100, weight: 1.5, confidence: 0.95, evidenceKeys: [evMint!], explanation: mint.mintAuthority ? `mint authority is active (${mint.mintAuthority})` : "mint authority revoked; supply is fixed" });
    b.addComponent({ id: "contract.freeze_authority", category: "contract_security", label: "Freeze authority", score: mint.freezeAuthority ? 20 : 100, weight: 1.5, confidence: 0.95, evidenceKeys: [evMint!], explanation: mint.freezeAuthority ? `freeze authority is active (${mint.freezeAuthority})` : "freeze authority revoked" });
    if (mint.mintAuthority) b.addFinding({ category: "contract_security", title: "Mint authority is not revoked", severity: "high", status: "verified", confidence: 0.95, explanation: "The holder of the mint authority can create unlimited new tokens.", evidenceKeys: [evMint!] });
    if (mint.freezeAuthority) b.addFinding({ category: "contract_security", title: "Freeze authority is active", severity: "high", status: "verified", confidence: 0.95, explanation: "Token accounts can be frozen, preventing holders from selling.", evidenceKeys: [evMint!] });
    const riskyExt = mint.extensions.filter((e) => /permanentDelegate|transferHook|transferFeeConfig|nonTransferable|defaultAccountState/i.test(e));
    if (riskyExt.length) b.addFinding({ category: "contract_security", title: `Token-2022 extensions: ${riskyExt.join(", ")}`, severity: riskyExt.some((e) => /permanentDelegate|nonTransferable/i.test(e)) ? "high" : "medium", status: "verified", confidence: 0.9, explanation: "These extensions can let an authority move tokens, charge fees or restrict transfers.", evidenceKeys: [evMint!] });
  }
  if (sec) {
    const risky = Object.entries(sec.flags).filter(([k, v]) => v === true && !["mintable", "freezable"].includes(k)).map(([k]) => k);
    if (risky.length) {
      b.addComponent({ id: "contract.privileges", category: "contract_security", label: "Other authorities", score: clampScore(100 - risky.length * 20), confidence: 0.6, evidenceKeys: [evGo!], explanation: risky.map(flagTitle).join(", ") });
      for (const k of risky) b.addFinding({ category: "contract_security", title: flagTitle(k), severity: k === "metadata_mutable" ? "low" : "medium", status: "heuristic", confidence: 0.6, explanation: `${flagWhy(k)} Reported by GoPlus.`, evidenceKeys: [evGo!] });
    }
  }
  return b.build("completed", mint ? `Mint authority ${mint.mintAuthority ? "active" : "revoked"}, freeze authority ${mint.freezeAuthority ? "active" : "revoked"}.` : "GoPlus flags only.", { family: "solana", mint, goplus: sec?.flags ?? null });
}
