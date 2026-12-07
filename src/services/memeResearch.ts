import type { MemeResearchReport, SolanaPreSwapSafety } from "../types/henzy";
import { fetchSolanaTokenPriceByMint, normalizeCoinId } from "./coingecko";
import { SOLANA_MEME_AND_CORE_TOKENS, fetchJupiterSwapQuote } from "./jupiter";
import { loadMandate, loadPortfolio } from "./storage";

interface RawDexPair {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  fdv?: number;
  marketCap?: number;
  volume?: { h24?: number; h1?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  txns?: {
    h24?: { buys?: number; sells?: number };
    h1?: { buys?: number; sells?: number };
  };
  pairCreatedAt?: number;
}

export async function runMemeResearch(
  query: string
): Promise<MemeResearchReport> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    throw new Error("Enter a meme ticker or Solana token mint address.");
  }

  const res = await fetch(
    `/api/memes/research?q=${encodeURIComponent(cleanQuery)}`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error ||
        `Meme research failed (${res.status})`
    );
  }

  const payload = (await res.json()) as {
    found: boolean;
    query: string;
    fetchedAt: string;
    pair?: RawDexPair;
    jupiterImpact500Pct?: number | null;
    jupiterImpact2500Pct?: number | null;
  };

  if (!payload.found || !payload.pair || !payload.pair.baseToken?.address) {
    return {
      query: cleanQuery,
      found: false,
      fetchedAt: payload.fetchedAt,
      sourceAttribution: "DexScreener Solana Pairs + Jupiter Quote API",
      symbol: cleanQuery.toUpperCase(),
      name: "Not found on Solana DEXs",
      mint: "",
      dexId: "-",
      pairAddress: "",
      priceUsd: 0,
      liquidityUsd: 0,
      fdvUsd: 0,
      marketCapUsd: 0,
      volume24hUsd: 0,
      volume1hUsd: 0,
      priceChange5m: 0,
      priceChange1h: 0,
      priceChange6h: 0,
      priceChange24h: 0,
      txns24h: { buys: 0, sells: 0 },
      txns1h: { buys: 0, sells: 0 },
      pairAgeHours: null,
      buyPressureRatio1h: 0.5,
      jupiterImpact500Pct: null,
      jupiterImpact2500Pct: null,
      verdict: "HIGH_RISK_AVOID",
      verdictLabel: "No Active Solana Pool",
      whenToBuy:
        "No verifiable Solana liquidity pool found. Do not enter unverified contracts.",
      reasons: ["Zero active Solana DEX pools matched this ticker or mint."],
      riskFlags: ["Unverified or illiquid token."],
      mandateFitNote: "Cannot pass mandate check without verifiable liquidity.",
    };
  }

  const p = payload.pair;
  const symbol = (p.baseToken?.symbol || cleanQuery).toUpperCase();
  const name = p.baseToken?.name || symbol;
  const mint = p.baseToken?.address || "";
  const priceUsd = Number(p.priceUsd || 0);
  const liquidityUsd = Number(p.liquidity?.usd || 0);
  const fdvUsd = Number(p.fdv || 0);
  const marketCapUsd = Number(p.marketCap || fdvUsd || 0);
  const volume24hUsd = Number(p.volume?.h24 || 0);
  const volume1hUsd = Number(p.volume?.h1 || 0);
  const priceChange5m = Number(p.priceChange?.m5 || 0);
  const priceChange1h = Number(p.priceChange?.h1 || 0);
  const priceChange6h = Number(p.priceChange?.h6 || 0);
  const priceChange24h = Number(p.priceChange?.h24 || 0);
  const buys24 = Number(p.txns?.h24?.buys || 0);
  const sells24 = Number(p.txns?.h24?.sells || 0);
  const buys1h = Number(p.txns?.h1?.buys || 0);
  const sells1h = Number(p.txns?.h1?.sells || 0);
  const total1h = buys1h + sells1h;
  const buyPressureRatio1h = total1h > 0 ? buys1h / total1h : 0.5;
  const pairAgeHours = p.pairCreatedAt
    ? Math.max(0, (Date.now() - p.pairCreatedAt) / 3_600_000)
    : null;

  const impact500 = payload.jupiterImpact500Pct ?? null;
  const impact2500 = payload.jupiterImpact2500Pct ?? null;

  const riskFlags: string[] = [];
  const reasons: string[] = [];

  if (liquidityUsd < 50_000) {
    riskFlags.push(
      `Thin pool liquidity ($${Math.round(liquidityUsd).toLocaleString()}) — high rug/slippage risk.`
    );
  } else if (liquidityUsd >= 250_000) {
    reasons.push(
      `Deep DEX pool liquidity ($${(liquidityUsd / 1_000_000).toFixed(2)}M on ${p.dexId || "Solana DEX"}).`
    );
  } else {
    reasons.push(
      `Moderate liquidity ($${Math.round(liquidityUsd).toLocaleString()} on ${p.dexId || "Solana DEX"}).`
    );
  }

  if (pairAgeHours !== null && pairAgeHours < 24) {
    riskFlags.push(
      `Young pool (${pairAgeHours.toFixed(1)}h old) — elevated launch volatility.`
    );
  } else if (pairAgeHours !== null) {
    reasons.push(
      `Established pool age (${Math.round(pairAgeHours / 24)}d active).`
    );
  }

  if (impact500 !== null && impact500 > 2.0) {
    riskFlags.push(
      `High Jupiter price impact (${impact500}% on a $500 swap).`
    );
  } else if (impact500 !== null) {
    reasons.push(`Low Jupiter slippage (${impact500}% impact at $500 size).`);
  }

  if (fdvUsd > 0 && liquidityUsd > 0 && fdvUsd / liquidityUsd > 80) {
    riskFlags.push(
      `Stretched FDV-to-liquidity ratio (${Math.round(fdvUsd / liquidityUsd)}x).`
    );
  }

  if (buyPressureRatio1h >= 0.56 && total1h >= 20) {
    reasons.push(
      `1h order flow favors buyers (${(buyPressureRatio1h * 100).toFixed(0)}% buys across ${total1h} txns).`
    );
  } else if (buyPressureRatio1h < 0.44 && total1h >= 20) {
    riskFlags.push(
      `1h flow leans distribution (${(buyPressureRatio1h * 100).toFixed(0)}% buys vs sells).`
    );
  }

  const extendedSpike = priceChange1h > 22 || priceChange24h > 75;
  if (extendedSpike) {
    riskFlags.push(
      `Vertical expansion (${priceChange1h >= 0 ? "+" : ""}${priceChange1h.toFixed(1)}% 1h / ${priceChange24h >= 0 ? "+" : ""}${priceChange24h.toFixed(1)}% 24h) — chasing green candles raises drawdown odds.`
    );
  }

  let verdict: MemeResearchReport["verdict"] = "WAIT_FOR_PULLBACK";
  let verdictLabel = "Wait for Pullback / Confirmation";
  let whenToBuy = "";

  const fatalRisk =
    liquidityUsd < 40_000 ||
    (impact500 !== null && impact500 > 4) ||
    volume24hUsd < 15_000;

  if (fatalRisk) {
    verdict = "HIGH_RISK_AVOID";
    verdictLabel = "Avoid — Liquidity / Impact Too Weak";
    whenToBuy =
      "Pass for now. Only reconsider if pool liquidity exceeds $100k, 24h volume stays above $100k, and $500 Jupiter price impact drops below 1.5%.";
  } else if (
    !extendedSpike &&
    liquidityUsd >= 200_000 &&
    buyPressureRatio1h >= 0.5 &&
    (impact500 === null || impact500 <= 1.2)
  ) {
    verdict = "CONSIDER_STARTER";
    verdictLabel = "Starter Size Fits Conditions";
    const pullbackZone = priceUsd * 0.94;
    whenToBuy = `Liquidity and 1h flow support a small mandate-capped starter around $${priceUsd.toPrecision(4)}, or stage bids near $${pullbackZone.toPrecision(4)} (-6% retest). Keep size strictly under half your single-asset cap.`;
  } else {
    verdict = "WAIT_FOR_PULLBACK";
    verdictLabel = "Wait — Set Entry Trigger";
    const triggerLow = priceUsd * 0.85;
    const triggerHigh = priceUsd * 0.92;
    whenToBuy = extendedSpike
      ? `Avoid chasing the +${Math.max(priceChange1h, priceChange24h).toFixed(1)}% spike. Wait for a 8%–15% cooldown ($${triggerLow.toPrecision(4)}–$${triggerHigh.toPrecision(4)}) where 1h buy ratio holds >52%.`
      : `Wait for 1h buy/sell ratio to reclaim >52% with 1h volume expanding before deploying a paper starter.`;
  }

  const cgMintData = mint ? await fetchSolanaTokenPriceByMint(mint).catch(() => null) : null;
  if (cgMintData && cgMintData.price > 0) {
    reasons.unshift(
      `CoinGecko Solana index confirms $${cgMintData.price.toPrecision(4)} spot & $${Math.round(cgMintData.volume_24h).toLocaleString()} 24h volume.`
    );
  }

  // Mandate alignment check
  const mandate = loadMandate();
  const portfolio = loadPortfolio();
  const normalizedSymbol = normalizeCoinId(symbol);
  const whitelistNorm = mandate.whitelist.map(normalizeCoinId);
  const isWhitelisted =
    whitelistNorm.includes("*") ||
    whitelistNorm.includes(normalizedSymbol) ||
    whitelistNorm.includes(mint.toLowerCase());

  const maxStarterUsd = Math.floor(
    portfolio.cash * (mandate.max_single_asset_pct / 100) * 0.5
  );

  const mandateFitNote = isWhitelisted
    ? `Whitelisted in mandate. Max conservative starter size (~50% of ${mandate.max_single_asset_pct}% cap): $${Math.max(0, maxStarterUsd).toLocaleString()}.`
    : `${symbol} is NOT in your current mandate whitelist (${mandate.whitelist.join(", ")}). Paper execution will block unless you add it to your mandate or set whitelist to *.`;

  return {
    query: cleanQuery,
    found: true,
    fetchedAt: payload.fetchedAt,
    sourceAttribution: cgMintData
      ? "Data by CoinGecko API + DexScreener Solana Pairs + Jupiter Quote API"
      : "DexScreener Solana Pairs + Jupiter Quote API (Data by CoinGecko API)",
    symbol,
    name,
    mint,
    dexId: p.dexId || "solana-dex",
    pairAddress: p.pairAddress || "",
    priceUsd,
    liquidityUsd,
    fdvUsd,
    marketCapUsd,
    volume24hUsd,
    volume1hUsd,
    priceChange5m,
    priceChange1h,
    priceChange6h,
    priceChange24h,
    txns24h: { buys: buys24, sells: sells24 },
    txns1h: { buys: buys1h, sells: sells1h },
    pairAgeHours,
    buyPressureRatio1h: Number(buyPressureRatio1h.toFixed(3)),
    jupiterImpact500Pct: impact500,
    jupiterImpact2500Pct: impact2500,
    verdict,
    verdictLabel,
    whenToBuy,
    reasons,
    riskFlags,
    mandateFitNote,
  };
}

export async function runPreSwapSafetyCheck(
  queryOrMint: string,
  tradeUsd = 250
): Promise<SolanaPreSwapSafety> {
  const report = await runMemeResearch(queryOrMint);

  if (!report.found || !report.mint) {
    return {
      query: queryOrMint,
      symbol: report.symbol,
      name: report.name,
      mint: "",
      verdict: "HIGH_RISK_AVOID",
      verdictLabel: "HIGH RISK — No Active Solana Pool",
      coingeckoVerified: false,
      coingeckoPriceUsd: null,
      dexPriceUsd: 0,
      liquidityUsd: 0,
      fdvUsd: 0,
      fdvToLiquidityRatio: null,
      volume24hUsd: 0,
      pairAgeHours: null,
      buyPressureRatio1h: 0.5,
      jupiterImpactPct: null,
      checks: [
        {
          label: "Solana Pool",
          status: "fail",
          detail: "No verifiable active Solana liquidity pool found.",
        },
        {
          label: "CoinGecko Index",
          status: "fail",
          detail: "Not indexed on CoinGecko Solana contract feed.",
        },
      ],
      summary: "No verifiable liquidity pool on Solana DEXs. Do not swap.",
      mandateFitNote: report.mandateFitNote,
      sourceAttribution: "Data by CoinGecko API + DexScreener + Jupiter API",
      checkedAt: new Date().toISOString(),
    };
  }

  const [cgMint, jupQuote] = await Promise.all([
    fetchSolanaTokenPriceByMint(report.mint).catch(() => null),
    report.mint !== SOLANA_MEME_AND_CORE_TOKENS[0].mint
      ? fetchJupiterSwapQuote({
          inputToken: SOLANA_MEME_AND_CORE_TOKENS[0],
          outputToken: {
            symbol: report.symbol,
            name: report.name,
            mint: report.mint,
            decimals:
              SOLANA_MEME_AND_CORE_TOKENS.find((t) => t.mint === report.mint)
                ?.decimals ?? 6,
            coinGeckoId: normalizeCoinId(report.symbol),
          },
          inAmountUi: Math.max(10, tradeUsd),
          slippageBps: 150,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const coingeckoVerified = Boolean(cgMint && cgMint.price > 0);
  const impactPct = jupQuote?.priceImpactPct ?? report.jupiterImpact500Pct;
  const fdvRatio =
    report.fdvUsd > 0 && report.liquidityUsd > 0
      ? Number((report.fdvUsd / report.liquidityUsd).toFixed(1))
      : null;

  const checks: SolanaPreSwapSafety["checks"] = [];

  if (report.liquidityUsd >= 200_000) {
    checks.push({
      label: "Pool Liquidity",
      status: "pass",
      detail: `$${Math.round(report.liquidityUsd).toLocaleString()} on ${report.dexId}`,
    });
  } else if (report.liquidityUsd >= 40_000) {
    checks.push({
      label: "Pool Liquidity",
      status: "warn",
      detail: `$${Math.round(report.liquidityUsd).toLocaleString()} (moderate depth)`,
    });
  } else {
    checks.push({
      label: "Pool Liquidity",
      status: "fail",
      detail: `$${Math.round(report.liquidityUsd).toLocaleString()} — thin pool rug risk`,
    });
  }

  checks.push({
    label: "CoinGecko Index",
    status: coingeckoVerified ? "pass" : "warn",
    detail: coingeckoVerified
      ? `Verified spot $${cgMint!.price.toPrecision(4)}`
      : "Unindexed long-tail SPL contract",
  });

  if (impactPct !== null) {
    checks.push({
      label: `Jupiter Impact ($${Math.round(tradeUsd)})`,
      status: impactPct <= 1.0 ? "pass" : impactPct <= 3.0 ? "warn" : "fail",
      detail: `${impactPct}% estimated price impact`,
    });
  }

  if (report.pairAgeHours !== null) {
    checks.push({
      label: "Pool Age",
      status: report.pairAgeHours >= 24 ? "pass" : "warn",
      detail:
        report.pairAgeHours >= 24
          ? `${Math.round(report.pairAgeHours / 24)}d active`
          : `${report.pairAgeHours.toFixed(1)}h old (young launch)`,
    });
  }

  if (fdvRatio !== null) {
    checks.push({
      label: "FDV / Liquidity",
      status: fdvRatio <= 35 ? "pass" : fdvRatio <= 80 ? "warn" : "fail",
      detail: `${fdvRatio}x FDV-to-liquidity`,
    });
  }

  const failCount = checks.filter((c) => c.status === "fail").length;
  const warnCount = checks.filter((c) => c.status === "warn").length;

  let verdict: SolanaPreSwapSafety["verdict"] = "SAFE";
  let verdictLabel = "SAFE — Liquid & CoinGecko Verified";
  if (failCount > 0 || report.verdict === "HIGH_RISK_AVOID") {
    verdict = "HIGH_RISK_AVOID";
    verdictLabel = "HIGH RISK — Thin Pool / High Slippage";
  } else if (warnCount > 0 || !coingeckoVerified || report.verdict === "WAIT_FOR_PULLBACK") {
    verdict = "CAUTION";
    verdictLabel = "CAUTION — Size Conservatively";
  }

  const summary =
    verdict === "SAFE"
      ? `${report.symbol} passes CoinGecko index, pool depth ($${Math.round(report.liquidityUsd).toLocaleString()}), and Jupiter route checks.`
      : verdict === "CAUTION"
        ? `${report.symbol} has ${warnCount} caution flag(s). Keep starter size strictly inside mandate limits.`
        : `${report.symbol} triggered ${failCount} high-risk liquidity/slippage flag(s). Avoid chasing or full-sizing.`;

  return {
    query: queryOrMint,
    symbol: report.symbol,
    name: report.name,
    mint: report.mint,
    verdict,
    verdictLabel,
    coingeckoVerified,
    coingeckoPriceUsd: cgMint?.price ?? null,
    dexPriceUsd: report.priceUsd,
    liquidityUsd: report.liquidityUsd,
    fdvUsd: report.fdvUsd,
    fdvToLiquidityRatio: fdvRatio,
    volume24hUsd: report.volume24hUsd,
    pairAgeHours: report.pairAgeHours,
    buyPressureRatio1h: report.buyPressureRatio1h,
    jupiterImpactPct: impactPct,
    checks,
    summary,
    mandateFitNote: report.mandateFitNote,
    sourceAttribution: "Data by CoinGecko API + DexScreener + Jupiter API",
    checkedAt: new Date().toISOString(),
  };
}
