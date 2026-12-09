import type {
  GeminiHealthDiagnostic,
  MandateRules,
  MandateRugSizing,
  PortfolioSnapshot,
  RugAiVerdict,
  SolanaLaunchItem,
  SolanaMarketContextReport,
  SolanaOnChainReport,
  SolanaRugAnalysis,
} from "../types/henzy";
import { normalizeCoinId } from "./coingecko";
import { getLivePaperPortfolio, getTradesTodayCount } from "./portfolio";
import { loadMandate } from "./storage";

const RECENT_SCANS_KEY = "henzy_rug_scans_v1";

export function isValidSolanaMintFormat(input: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input.trim());
}

export function computeMandateRugSizing(
  verdict: RugAiVerdict,
  market: SolanaMarketContextReport,
  mandate: MandateRules,
  portfolio: PortfolioSnapshot
): MandateRugSizing {
  const totalValue = Math.max(0, portfolio.total_value);
  const tradesToday = getTradesTodayCount(portfolio.trades);
  const drawdownBreached =
    portfolio.pnl_pct <= -Math.abs(mandate.drawdown_alert_pct);

  const minStableUsd = totalValue * (mandate.min_stablecoin_pct / 100);
  const deployableCash = Math.max(0, portfolio.cash - minStableUsd);
  const singleAssetCapUsd = totalValue * (mandate.max_single_asset_pct / 100);
  const rawMandateCapUsd = Math.floor(Math.min(deployableCash, singleAssetCapUsd));

  // Liquidity cap: never size above 5% of pool liquidity on DEX
  const poolCapUsd =
    market.liquidityUsd > 0 ? Math.floor(market.liquidityUsd * 0.05) : 0;
  const maxMandateUsd =
    drawdownBreached || tradesToday >= mandate.max_trades_per_day
      ? 0
      : Math.max(0, Math.min(rawMandateCapUsd, poolCapUsd));

  const whitelistNorm = mandate.whitelist.map(normalizeCoinId);
  const whitelistAll =
    whitelistNorm.length === 0 || whitelistNorm.includes("*");
  const symNorm = normalizeCoinId(market.symbol);
  const cgNorm = market.coingeckoId ? normalizeCoinId(market.coingeckoId) : "";
  const whitelistBlocked =
    !whitelistAll &&
    !whitelistNorm.includes(symNorm) &&
    !(cgNorm && whitelistNorm.includes(cgNorm));

  const score = Math.max(0, Math.min(100, verdict.riskScore));
  let scaleFactorPct = 100;
  let stance: MandateRugSizing["stance"] = "STANDARD_SIZE";

  if (score >= 75 || market.liquidityUsd <= 0) {
    scaleFactorPct = 0;
    stance = "DO_NOT_ENTER";
  } else if (score >= 50) {
    scaleFactorPct = 20;
    stance = "MICRO_STARTER";
  } else if (score >= 25) {
    scaleFactorPct = 55;
    stance = "REDUCED_SIZE";
  }

  let recommendedUsd = Math.floor((maxMandateUsd * scaleFactorPct) / 100);
  if (stance === "MICRO_STARTER") {
    recommendedUsd = Math.min(recommendedUsd, Math.floor(totalValue * 0.025));
  }

  const portfolioPct =
    totalValue > 0 ? Number(((recommendedUsd / totalValue) * 100).toFixed(2)) : 0;

  const reasons: string[] = [];
  if (drawdownBreached) {
    reasons.push(
      `Blocked by Drawdown Alert (${portfolio.pnl_pct.toFixed(1)}% vs -${mandate.drawdown_alert_pct}% limit).`
    );
  } else if (tradesToday >= mandate.max_trades_per_day) {
    reasons.push(
      `Daily trade limit reached (${tradesToday}/${mandate.max_trades_per_day}).`
    );
  } else if (stance === "DO_NOT_ENTER") {
    reasons.push(
      `AI Rug Score ${score}/100 (${verdict.riskLevel}) or missing LP depth — mandate forces $0 Do Not Enter.`
    );
  } else {
    reasons.push(
      `Rug Score ${score}/100 scales your $${rawMandateCapUsd.toLocaleString()} mandate headroom to ${scaleFactorPct}% ($${recommendedUsd.toLocaleString()}, ${portfolioPct}% of portfolio).`
    );
    if (poolCapUsd < rawMandateCapUsd) {
      reasons.push(
        `Liquidity-capped at 5% of $${Math.round(market.liquidityUsd).toLocaleString()} pool ($${poolCapUsd.toLocaleString()}).`
      );
    }
  }
  if (whitelistBlocked && stance !== "DO_NOT_ENTER") {
    reasons.push(
      `${market.symbol} is not in your current Mandate Whitelist (${mandate.whitelist.join(", ")}). Add '*' or token to swap.`
    );
  }

  return {
    recommendedUsd,
    maxMandateUsd,
    scaleFactorPct,
    portfolioPct,
    stance,
    whitelistBlocked,
    rationale: reasons.join(" "),
  };
}

function saveRecentScan(analysis: SolanaRugAnalysis) {
  try {
    const existing = loadRecentRugScans();
    const filtered = existing.filter((s) => s.mint !== analysis.mint);
    const next = [analysis, ...filtered].slice(0, 10);
    localStorage.setItem(RECENT_SCANS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event("henzy-rug-scan-saved"));
  } catch {
    // ignore storage quota
  }
}

export function loadRecentRugScans(): SolanaRugAnalysis[] {
  try {
    const raw = localStorage.getItem(RECENT_SCANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SolanaRugAnalysis[]) : [];
  } catch {
    return [];
  }
}

export async function analyzeSolanaTokenRugRisk(
  mintInput: string,
  options?: { fresh?: boolean }
): Promise<SolanaRugAnalysis> {
  const mint = mintInput.trim();
  if (!isValidSolanaMintFormat(mint)) {
    throw new Error(
      "Enter a valid Solana token mint address (Base58, 32-44 characters)."
    );
  }

  const [res, portfolio] = await Promise.all([
    fetch(`/api/solana/rug-analyze${options?.fresh ? "?fresh=1" : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mint, fresh: Boolean(options?.fresh) }),
    }),
    getLivePaperPortfolio(),
  ]);

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) {
    throw new Error(
      `API endpoint returned non-JSON (${res.status}). Check Cloudflare Worker / Pages deployment.`
    );
  }

  const payload = (await res.json()) as {
    error?: string;
    mint?: string;
    verdict?: RugAiVerdict;
    onChain?: SolanaOnChainReport;
    market?: SolanaMarketContextReport;
    analyzedAt?: string;
    cached?: boolean;
    sources?: { coingecko: string; solanaRpc: string; aiModel: string };
  };

  if (!res.ok || !payload.verdict || !payload.onChain || !payload.market) {
    throw new Error(
      payload.error || `Rug analyzer failed with HTTP ${res.status}.`
    );
  }

  const mandate = loadMandate();
  const sizing = computeMandateRugSizing(
    payload.verdict,
    payload.market,
    mandate,
    portfolio
  );

  const full: SolanaRugAnalysis = {
    mint: payload.mint || mint,
    verdict: payload.verdict,
    onChain: payload.onChain,
    market: payload.market,
    sizing,
    analyzedAt: payload.analyzedAt || new Date().toISOString(),
    cached: payload.cached,
    sources: payload.sources ?? {
      coingecko: payload.market.coingeckoIndexed
        ? "CoinGecko API"
        : "Unindexed (DexScreener fallback)",
      solanaRpc: payload.onChain.rpcSource,
      aiModel: "gemini-4-hydrogen",
    },
  };

  saveRecentScan(full);
  return full;
}

async function fetchLaunchesDirectFromDexScreener(): Promise<SolanaLaunchItem[]> {
  interface ClientProfileOrBoost {
    chainId?: string;
    tokenAddress?: string;
    icon?: string;
    url?: string;
    totalAmount?: number;
    amount?: number;
  }
  interface ClientDexPair {
    chainId?: string;
    dexId?: string;
    pairAddress?: string;
    url?: string;
    baseToken?: { address?: string; symbol?: string; name?: string };
    priceUsd?: string;
    liquidity?: { usd?: number };
    fdv?: number;
    marketCap?: number;
    volume?: { h24?: number; h1?: number };
    priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
    txns?: {
      m5?: { buys?: number; sells?: number };
      h1?: { buys?: number; sells?: number };
      h24?: { buys?: number; sells?: number };
    };
    pairCreatedAt?: number;
    info?: { imageUrl?: string };
  }

  const [profilesRes, boostsRes] = await Promise.all([
    fetch("https://api.dexscreener.com/token-profiles/latest/v1").catch(() => null),
    fetch("https://api.dexscreener.com/token-boosts/latest/v1").catch(() => null),
  ]);

  const profiles =
    profilesRes && profilesRes.ok
      ? ((await profilesRes.json().catch(() => [])) as ClientProfileOrBoost[])
      : [];
  const boosts =
    boostsRes && boostsRes.ok
      ? ((await boostsRes.json().catch(() => [])) as ClientProfileOrBoost[])
      : [];

  const metaByMint = new Map<
    string,
    { boostsCount: number; isBoosted: boolean; isProfile: boolean; icon?: string; url?: string }
  >();

  for (const [list, kind] of [
    [profiles, "profile"],
    [boosts, "boost"],
  ] as const) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (entry.chainId !== "solana" || !entry.tokenAddress) continue;
      if (!isValidSolanaMintFormat(entry.tokenAddress)) continue;
      const prev = metaByMint.get(entry.tokenAddress) ?? {
        boostsCount: 0,
        isBoosted: false,
        isProfile: false,
      };
      if (kind === "profile") prev.isProfile = true;
      if (kind === "boost") {
        prev.isBoosted = true;
        prev.boostsCount = Math.max(
          prev.boostsCount,
          Number(entry.totalAmount ?? entry.amount ?? 1)
        );
      }
      if (!prev.icon && entry.icon) prev.icon = entry.icon;
      if (!prev.url && entry.url) prev.url = entry.url;
      metaByMint.set(entry.tokenAddress, prev);
    }
  }

  const mints = Array.from(metaByMint.keys()).slice(0, 25);
  let pairs: ClientDexPair[] = [];
  if (mints.length > 0) {
    const batchRes = await fetch(
      `https://api.dexscreener.com/tokens/v1/solana/${mints.join(",")}`
    ).catch(() => null);
    if (batchRes && batchRes.ok) {
      const payload = await batchRes.json().catch(() => null);
      pairs = Array.isArray(payload)
        ? (payload as ClientDexPair[])
        : Array.isArray((payload as { pairs?: ClientDexPair[] } | null)?.pairs)
          ? (payload as { pairs: ClientDexPair[] }).pairs
          : [];
    }
  }

  const now = Date.now();
  const bestByMint = new Map<string, ClientDexPair>();
  for (const p of pairs) {
    if (p.chainId !== "solana" || !p.baseToken?.address) continue;
    const mint = p.baseToken.address;
    const prev = bestByMint.get(mint);
    if (!prev || Number(p.liquidity?.usd ?? 0) > Number(prev.liquidity?.usd ?? -1)) {
      bestByMint.set(mint, p);
    }
  }

  const items: SolanaLaunchItem[] = [];
  for (const [mint, pair] of bestByMint.entries()) {
    if (Number(pair.priceUsd || 0) <= 0) continue;
    const meta = metaByMint.get(mint);
    const pairAgeHours = pair.pairCreatedAt
      ? Number(Math.max(0, (now - pair.pairCreatedAt) / 3_600_000).toFixed(1))
      : null;
    items.push({
      mint,
      symbol: (pair.baseToken?.symbol || mint.slice(0, 4)).toUpperCase(),
      name: pair.baseToken?.name || pair.baseToken?.symbol || mint.slice(0, 6),
      dexId: pair.dexId || "solana-dex",
      pairAddress: pair.pairAddress || "",
      priceUsd: Number(pair.priceUsd || 0),
      liquidityUsd: Number(pair.liquidity?.usd ?? 0),
      fdvUsd: Number(pair.fdv ?? 0),
      marketCapUsd: Number(pair.marketCap ?? pair.fdv ?? 0),
      volume24hUsd: Number(pair.volume?.h24 ?? 0),
      volume1hUsd: Number(pair.volume?.h1 ?? 0),
      priceChange5m: Number(pair.priceChange?.m5 ?? 0),
      priceChange1h: Number(pair.priceChange?.h1 ?? 0),
      priceChange6h: Number(pair.priceChange?.h6 ?? 0),
      priceChange24h: Number(pair.priceChange?.h24 ?? 0),
      txns5m: {
        buys: Number(pair.txns?.m5?.buys ?? 0),
        sells: Number(pair.txns?.m5?.sells ?? 0),
      },
      txns1h: {
        buys: Number(pair.txns?.h1?.buys ?? 0),
        sells: Number(pair.txns?.h1?.sells ?? 0),
      },
      txns24h: {
        buys: Number(pair.txns?.h24?.buys ?? 0),
        sells: Number(pair.txns?.h24?.sells ?? 0),
      },
      pairAgeHours,
      pairCreatedAt: pair.pairCreatedAt ?? null,
      boostsCount: meta?.boostsCount ?? 0,
      isNewLaunch: pairAgeHours !== null ? pairAgeHours <= 48 : Boolean(meta?.isProfile),
      isBoosted: Boolean(meta?.isBoosted),
      iconUrl: pair.info?.imageUrl || meta?.icon,
      dexUrl: pair.url || meta?.url,
    });
  }

  return items.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
}

export async function fetchSolanaNewLaunches(): Promise<{
  items: SolanaLaunchItem[];
  fetchedAt: string;
  cached: boolean;
}> {
  try {
    const res = await fetch("/api/solana/launches");
    const ct = res.headers.get("content-type") || "";
    if (res.ok && ct.includes("application/json")) {
      const payload = (await res.json()) as {
        items?: SolanaLaunchItem[];
        fetchedAt?: string;
        cached?: boolean;
      };
      if (Array.isArray(payload.items) && payload.items.length > 0) {
        return {
          items: payload.items,
          fetchedAt: payload.fetchedAt || new Date().toISOString(),
          cached: Boolean(payload.cached),
        };
      }
    }
  } catch {
    // Fall through to direct browser DexScreener fallback
  }

  const directItems = await fetchLaunchesDirectFromDexScreener();
  if (directItems.length > 0) {
    return {
      items: directItems,
      fetchedAt: new Date().toISOString(),
      cached: false,
    };
  }

  throw new Error(
    "Unable to load live Solana DEX pairs from /api/solana/launches or DexScreener."
  );
}

export async function fetchGeminiHealth(
  probeGemini = false
): Promise<GeminiHealthDiagnostic> {
  const res = await fetch(
    probeGemini ? "/api/health?probe=gemini" : "/api/health"
  );
  if (!res.ok) {
    throw new Error(`Health endpoint returned HTTP ${res.status}`);
  }
  return (await res.json()) as GeminiHealthDiagnostic;
}
