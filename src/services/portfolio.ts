import type {
  MandateCheckResult,
  MandateViolation,
  PaperPortfolio,
  PaperTrade,
  PortfolioSnapshot,
  TradeVenue,
} from "../types/henzy";
import {
  fetchCoinMarketData,
  fetchHistoricalPrices,
  getCachedPriceMap,
  normalizeCoinId,
} from "./coingecko";
import { fetchSolanaLivePrices } from "./rugAnalyzer";
import {
  loadMandate,
  loadPortfolio,
  persistNewTradeRecord,
  savePortfolio,
} from "./storage";

const STABLECOIN_IDS = new Set([
  "usd-coin",
  "tether",
  "dai",
  "first-digital-usd",
  "pyusd",
]);
const FEE_RATE = 0.001; // 0.1%
const SLIPPAGE_RATE = 0.001; // 0.1%

// Enforces check_mandate -> place_paper_trade order in code.
const passedMandateChecks = new Map<
  string,
  { checkedAt: number; result: MandateCheckResult }
>();

function makeCheckKey(
  coinId: string,
  side: "buy" | "sell",
  amountUsd: number
): string {
  return `${normalizeCoinId(coinId)}:${side}:${Math.round(amountUsd * 100)}`;
}

export function getTradesTodayCount(trades: PaperTrade[]): number {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  return trades.filter((t) => {
    const dt = new Date(t.timestamp);
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m &&
      dt.getUTCDate() === d
    );
  }).length;
}

export function computePortfolioSnapshot(
  portfolio: PaperPortfolio,
  livePriceOverrides?: Record<string, number>,
  pricedAtOverride?: string | null
): PortfolioSnapshot {
  const cached = getCachedPriceMap();
  const priceMap = { ...cached.prices, ...(livePriceOverrides ?? {}) };

  let positionsValue = 0;
  const preliminary = portfolio.positions.map((pos) => {
    const currentPrice = priceMap[pos.coin_id] ?? pos.avg_entry_price;
    const amountUsd = pos.qty * currentPrice;
    positionsValue += amountUsd;
    const costBasis = pos.qty * pos.avg_entry_price;
    const unrealizedPnlUsd = amountUsd - costBasis;
    const unrealizedPnlPct =
      costBasis > 0 ? (unrealizedPnlUsd / costBasis) * 100 : 0;
    return {
      ...pos,
      current_price: currentPrice,
      amount_usd: amountUsd,
      unrealized_pnl_usd: unrealizedPnlUsd,
      unrealized_pnl_pct: unrealizedPnlPct,
    };
  });

  const totalValue = portfolio.cash + positionsValue;
  const enrichedPositions = preliminary.map((p) => ({
    ...p,
    pct_of_portfolio: totalValue > 0 ? (p.amount_usd / totalValue) * 100 : 0,
  }));

  const pnlUsd = totalValue - portfolio.initial_cash;
  const pnlPct =
    portfolio.initial_cash > 0 ? (pnlUsd / portfolio.initial_cash) * 100 : 0;

  return {
    cash: portfolio.cash,
    initial_cash: portfolio.initial_cash,
    positions: enrichedPositions,
    total_value: totalValue,
    pnl_usd: pnlUsd,
    pnl_pct: pnlPct,
    trades: portfolio.trades,
    priced_at: pricedAtOverride ?? cached.fetchedAt,
  };
}

export async function getLivePaperPortfolio(
  liveMintPrices?: Record<string, number>
): Promise<PortfolioSnapshot> {
  const portfolio = loadPortfolio();
  const ids = portfolio.positions.map((p) => p.coin_id);
  if (ids.length === 0) {
    return computePortfolioSnapshot(portfolio, {}, new Date().toISOString());
  }

  try {
    const liveMap: Record<string, number> = {};

    // Apply any already-polled 5s live mint prices first
    if (liveMintPrices) {
      for (const p of portfolio.positions) {
        if (p.mint && liveMintPrices[p.mint] && liveMintPrices[p.mint] > 0) {
          liveMap[p.coin_id] = liveMintPrices[p.mint];
        }
      }
    }

    // Batch-fetch live DEX prices for remaining mint positions
    const mintsToFetch = Array.from(
      new Set(
        portfolio.positions
          .filter((p) => p.mint && (!liveMap[p.coin_id] || liveMap[p.coin_id] <= 0))
          .map((p) => p.mint!)
      )
    );
    if (mintsToFetch.length > 0) {
      const batch = await fetchSolanaLivePrices(mintsToFetch).catch(() => null);
      if (batch?.prices) {
        for (const p of portfolio.positions) {
          const tick = p.mint ? batch.prices[p.mint] : undefined;
          if (tick && tick.priceUsd > 0) {
            liveMap[p.coin_id] = tick.priceUsd;
          }
        }
      }
    }

    // Fallback to CoinGecko for non-mint or unresolved positions
    const remainingIds = portfolio.positions
      .filter((p) => !liveMap[p.coin_id] || liveMap[p.coin_id] <= 0)
      .map((p) => p.coin_id);
    const market =
      remainingIds.length > 0
        ? await fetchCoinMarketData(remainingIds).catch(() => null)
        : null;
    if (market) {
      for (const c of market.coins) {
        if (!liveMap[c.id] && c.price > 0) {
          liveMap[c.id] = c.price;
        }
      }
    }

    return computePortfolioSnapshot(
      portfolio,
      liveMap,
      new Date().toISOString()
    );
  } catch {
    return computePortfolioSnapshot(portfolio);
  }
}

function normalizeBaseId(raw: string): string {
  return normalizeCoinId(raw.replace(/-perp$/i, ""));
}

export async function checkMandate(
  rawCoinId: string,
  side: "buy" | "sell",
  amountUsd: number,
  options?: {
    spotPriceOverride?: number;
    symbolOverride?: string;
    venue?: TradeVenue;
  }
): Promise<MandateCheckResult> {
  const coinId = normalizeBaseId(rawCoinId);
  const mandate = loadMandate();
  const portfolio = loadPortfolio();
  const isClosing = side === "sell";

  const idsToPrice = Array.from(
    new Set([coinId, ...portfolio.positions.map((p) => p.coin_id)])
  );
  const liveMap: Record<string, number> = {};
  let fetchedAt = new Date().toISOString();

  const market = await fetchCoinMarketData(idsToPrice).catch(() => null);
  if (market) {
    fetchedAt = market.fetched_at;
    for (const c of market.coins) {
      liveMap[c.id] = c.price;
    }
  }

  const unpricedMintPositions = portfolio.positions.filter(
    (p) => p.mint && (!liveMap[p.coin_id] || liveMap[p.coin_id] <= 0)
  );
  if (unpricedMintPositions.length > 0) {
    await Promise.all(
      unpricedMintPositions.slice(0, 6).map(async (p) => {
        try {
          const res = await fetch(
            `/api/memes/research?q=${encodeURIComponent(p.mint!)}`
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            found?: boolean;
            pair?: { priceUsd?: string };
          };
          const px = Number(data.pair?.priceUsd || 0);
          if (data.found && px > 0) {
            liveMap[p.coin_id] = px;
          }
        } catch {
          // ignore
        }
      })
    );
  }

  if (
    typeof options?.spotPriceOverride === "number" &&
    options.spotPriceOverride > 0
  ) {
    liveMap[coinId] = options.spotPriceOverride;
  }

  const snapshot = computePortfolioSnapshot(portfolio, liveMap, fetchedAt);
  const violations: MandateViolation[] = [];

  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    violations.push({
      rule: "Valid Order Size",
      current_pct: null,
      proposed_pct: null,
      limit: "> $0",
      detail: "Trade amount must be a positive USD value.",
    });
  }

  // 1. Whitelist rule (matches coinId or symbolOverride, including *-PERP)
  const whitelistNormalized = mandate.whitelist.map(normalizeBaseId);
  const whitelistAll =
    whitelistNormalized.length === 0 || whitelistNormalized.includes("*");
  const altSymbolNorm = options?.symbolOverride
    ? normalizeBaseId(options.symbolOverride)
    : null;
  if (
    !whitelistAll &&
    !whitelistNormalized.includes(coinId) &&
    !(altSymbolNorm && whitelistNormalized.includes(altSymbolNorm))
  ) {
    violations.push({
      rule: "Whitelist",
      current_pct: null,
      proposed_pct: null,
      limit: mandate.whitelist.join(", "),
      detail: `${coinId} is not on your mandate whitelist (${mandate.whitelist.join(", ")}).`,
    });
  }

  // 2. Max trades per day
  const tradesToday = getTradesTodayCount(portfolio.trades);
  if (tradesToday >= mandate.max_trades_per_day) {
    violations.push({
      rule: "Max Trades Per Day",
      current_pct: tradesToday,
      proposed_pct: tradesToday + 1,
      limit: mandate.max_trades_per_day,
      detail: `Already executed ${tradesToday} of ${mandate.max_trades_per_day} allowed trades today (UTC).`,
    });
  }

  const existingPos = snapshot.positions.find((p) => p.coin_id === coinId);
  const existingAssetUsd = existingPos?.amount_usd ?? 0;
  const totalValue = snapshot.total_value;

  let maxAllowedUsd = amountUsd;

  if (!isClosing) {
    // 3. Drawdown alert
    if (snapshot.pnl_pct <= -Math.abs(mandate.drawdown_alert_pct)) {
      violations.push({
        rule: "Drawdown Alert",
        current_pct: Number(snapshot.pnl_pct.toFixed(2)),
        proposed_pct: Number(snapshot.pnl_pct.toFixed(2)),
        limit: -Math.abs(mandate.drawdown_alert_pct),
        detail: `Portfolio drawdown (${snapshot.pnl_pct.toFixed(2)}%) breaches your -${mandate.drawdown_alert_pct}% drawdown alert threshold.`,
      });
      maxAllowedUsd = 0;
    }

    // 4. Cash availability
    if (amountUsd > snapshot.cash) {
      violations.push({
        rule: "Available Virtual Cash",
        current_pct: Number(
          ((snapshot.cash / Math.max(1, totalValue)) * 100).toFixed(2)
        ),
        proposed_pct: null,
        limit: `$${snapshot.cash.toFixed(2)}`,
        detail: `Requested $${amountUsd.toFixed(2)} exceeds available virtual cash ($${snapshot.cash.toFixed(2)}).`,
      });
      maxAllowedUsd = Math.min(maxAllowedUsd, snapshot.cash);
    }

    // 5. Max single asset %
    if (!STABLECOIN_IDS.has(coinId)) {
      const currentAssetPct =
        totalValue > 0 ? (existingAssetUsd / totalValue) * 100 : 0;
      const proposedAssetPct =
        totalValue > 0 ? ((existingAssetUsd + amountUsd) / totalValue) * 100 : 100;
      if (proposedAssetPct > mandate.max_single_asset_pct) {
        const capUsd = Math.max(
          0,
          (mandate.max_single_asset_pct / 100) * totalValue - existingAssetUsd
        );
        violations.push({
          rule: "Max Single Asset %",
          current_pct: Number(currentAssetPct.toFixed(2)),
          proposed_pct: Number(proposedAssetPct.toFixed(2)),
          limit: mandate.max_single_asset_pct,
          detail: `Buying $${amountUsd.toFixed(2)} puts ${coinId} at ${proposedAssetPct.toFixed(1)}% of portfolio (limit: ${mandate.max_single_asset_pct}%). Max allowed addition is $${Math.floor(capUsd)}.`,
        });
        maxAllowedUsd = Math.min(maxAllowedUsd, capUsd);
      }
    }

    // 6. Min stablecoin %
    if (!STABLECOIN_IDS.has(coinId)) {
      const stablePositionsUsd = snapshot.positions
        .filter((p) => STABLECOIN_IDS.has(p.coin_id))
        .reduce((acc, p) => acc + p.amount_usd, 0);
      const currentStableUsd = snapshot.cash + stablePositionsUsd;
      const currentStablePct =
        totalValue > 0 ? (currentStableUsd / totalValue) * 100 : 100;
      const proposedStableUsd = currentStableUsd - amountUsd;
      const proposedStablePct =
        totalValue > 0 ? (proposedStableUsd / totalValue) * 100 : 0;

      if (proposedStablePct < mandate.min_stablecoin_pct) {
        const capUsd = Math.max(
          0,
          currentStableUsd - (mandate.min_stablecoin_pct / 100) * totalValue
        );
        violations.push({
          rule: "Min Stablecoin %",
          current_pct: Number(currentStablePct.toFixed(2)),
          proposed_pct: Number(proposedStablePct.toFixed(2)),
          limit: mandate.min_stablecoin_pct,
          detail: `Buying $${amountUsd.toFixed(2)} drops cash+stables to ${proposedStablePct.toFixed(1)}% (floor: ${mandate.min_stablecoin_pct}%). Max spend keeping floor is $${Math.floor(capUsd)}.`,
        });
        maxAllowedUsd = Math.min(maxAllowedUsd, capUsd);
      }
    }
  } else {
    if (!existingPos || existingAssetUsd <= 0) {
      violations.push({
        rule: "Position Ownership",
        current_pct: 0,
        proposed_pct: 0,
        limit: "$0",
        detail: `No ${coinId} paper position held to sell.`,
      });
      maxAllowedUsd = 0;
    } else if (amountUsd > existingAssetUsd * 1.02) {
      violations.push({
        rule: "Position Size Limit",
        current_pct: Number(((existingAssetUsd / totalValue) * 100).toFixed(2)),
        proposed_pct: 0,
        limit: `$${existingAssetUsd.toFixed(2)}`,
        detail: `Requested sell $${amountUsd.toFixed(2)} exceeds current ${coinId} position equity ($${existingAssetUsd.toFixed(2)}).`,
      });
      maxAllowedUsd = Math.min(maxAllowedUsd, existingAssetUsd);
    }
  }

  const hardBlocked = violations.some(
    (v) =>
      v.rule === "Whitelist" ||
      v.rule === "Max Trades Per Day" ||
      v.rule === "Drawdown Alert" ||
      v.rule === "Position Ownership"
  );

  const suggestedAmountUsd = hardBlocked
    ? 0
    : Math.max(0, Math.floor(maxAllowedUsd));

  const pass = violations.length === 0;
  const result: MandateCheckResult = {
    pass,
    coin_id: coinId,
    side,
    requested_amount_usd: amountUsd,
    violations,
    suggested_amount_usd: pass ? amountUsd : suggestedAmountUsd,
    math_summary: pass
      ? `Fits all mandate rules. Portfolio total: $${totalValue.toFixed(2)}, cash: $${snapshot.cash.toFixed(2)}, trades today: ${tradesToday}/${mandate.max_trades_per_day}.`
      : `Violated ${violations.length} rule(s). Portfolio total: $${totalValue.toFixed(2)}. Max mandate-compliant size: $${suggestedAmountUsd}.`,
    checked_at: new Date().toISOString(),
  };

  if (pass) {
    passedMandateChecks.set(makeCheckKey(coinId, side, amountUsd), {
      checkedAt: Date.now(),
      result,
    });
  }

  return result;
}

export async function placePaperTrade(
  rawCoinId: string,
  side: "buy" | "sell",
  amountUsd: number,
  options?: {
    venue?: TradeVenue;
    spotPriceOverride?: number;
    symbolOverride?: string;
    mint?: string;
    slippagePctOverride?: number;
  }
): Promise<{
  executed: boolean;
  error?: string;
  trade?: PaperTrade;
  portfolio?: PortfolioSnapshot;
  data_attribution?: string;
}> {
  const coinId = normalizeBaseId(rawCoinId);
  const venue: TradeVenue = options?.venue ?? "coingecko_paper";

  const checkKey = makeCheckKey(coinId, side, amountUsd);
  const priorCheck = passedMandateChecks.get(checkKey);

  // Enforce in code: must have a passing check_mandate within last 10 minutes
  if (!priorCheck || Date.now() - priorCheck.checkedAt > 10 * 60 * 1000) {
    return {
      executed: false,
      error:
        "BLOCKED BY MANDATE GUARD: check_mandate must pass for this exact trade size before place_paper_trade can execute.",
    };
  }

  const recheck = await checkMandate(coinId, side, amountUsd, {
    spotPriceOverride: options?.spotPriceOverride,
    symbolOverride: options?.symbolOverride,
    venue,
  });
  if (!recheck.pass) {
    passedMandateChecks.delete(checkKey);
    return {
      executed: false,
      error: `BLOCKED BY MANDATE GUARD: ${recheck.violations.map((v) => v.detail).join(" ")}`,
    };
  }

  let spotPrice = options?.spotPriceOverride ?? 0;
  let resolvedSymbol = (options?.symbolOverride || coinId).toUpperCase();
  let fetchedAt = new Date().toISOString();

  if (spotPrice <= 0) {
    try {
      const market = await fetchCoinMarketData([coinId]);
      const coin = market.coins.find((c) => c.id === coinId);
      if (coin && coin.price > 0) {
        spotPrice = coin.price;
        resolvedSymbol = coin.symbol;
        fetchedAt = market.fetched_at;
      }
    } catch {
      // handled below
    }
  }

  if (!Number.isFinite(spotPrice) || spotPrice <= 0) {
    return {
      executed: false,
      error: `Unable to fetch live price for ${coinId}. Paper trade aborted.`,
    };
  }

  const effectiveSlippageRate =
    typeof options?.slippagePctOverride === "number" &&
    options.slippagePctOverride >= 0
      ? options.slippagePctOverride / 100
      : SLIPPAGE_RATE;

  const portfolio = loadPortfolio();
  let trade: PaperTrade;

  if (side === "buy") {
    const execPrice = spotPrice * (1 + effectiveSlippageRate);
    const feeUsd = amountUsd * FEE_RATE;
    const netUsd = amountUsd - feeUsd;
    const qty = netUsd / execPrice;

    portfolio.cash = Math.max(0, portfolio.cash - amountUsd);
    const existing = portfolio.positions.find((p) => p.coin_id === coinId);
    if (existing) {
      const totalQty = existing.qty + qty;
      const totalCost = existing.qty * existing.avg_entry_price + netUsd;
      existing.qty = totalQty;
      existing.avg_entry_price = totalCost / totalQty;
      if (options?.mint && !existing.mint) existing.mint = options.mint;
    } else {
      portfolio.positions.push({
        coin_id: coinId,
        symbol: resolvedSymbol,
        qty,
        avg_entry_price: execPrice,
        mint: options?.mint,
        venue,
      });
    }

    trade = {
      id: `pt_${Date.now()}`,
      timestamp: new Date().toISOString(),
      venue,
      coin_id: coinId,
      symbol: resolvedSymbol,
      side: "buy",
      amount_usd: amountUsd,
      spot_price: spotPrice,
      exec_price: execPrice,
      fee_usd: feeUsd,
      slippage_pct: Number((effectiveSlippageRate * 100).toFixed(3)),
      qty,
    };
  } else {
    const existingIdx = portfolio.positions.findIndex(
      (p) => p.coin_id === coinId
    );
    if (existingIdx === -1) {
      return { executed: false, error: `No ${coinId} position found.` };
    }
    const existing = portfolio.positions[existingIdx];
    const execPrice = spotPrice * (1 - effectiveSlippageRate);
    const fullPositionUsd = existing.qty * spotPrice;
    const isFullClose = amountUsd >= fullPositionUsd * 0.995;
    const maxQtyToSell = isFullClose
      ? existing.qty
      : Math.min(existing.qty, amountUsd / spotPrice);
    const grossProceeds = maxQtyToSell * execPrice;
    const feeUsd = grossProceeds * FEE_RATE;
    const netCash = grossProceeds - feeUsd;
    const realizedPnl = netCash - maxQtyToSell * existing.avg_entry_price;

    portfolio.cash += netCash;
    existing.qty -= maxQtyToSell;
    if (isFullClose || existing.qty <= 1e-8) {
      portfolio.positions.splice(existingIdx, 1);
    }

    trade = {
      id: `pt_${Date.now()}`,
      timestamp: new Date().toISOString(),
      venue,
      coin_id: coinId,
      symbol: resolvedSymbol,
      side: "sell",
      amount_usd: grossProceeds,
      spot_price: spotPrice,
      exec_price: execPrice,
      fee_usd: feeUsd,
      slippage_pct: Number((effectiveSlippageRate * 100).toFixed(3)),
      qty: maxQtyToSell,
      realized_pnl_usd: realizedPnl,
    };
  }

  portfolio.trades = [trade, ...portfolio.trades];
  savePortfolio(portfolio);
  persistNewTradeRecord(trade);
  passedMandateChecks.delete(checkKey);

  const liveOverride: Record<string, number> = { [coinId]: spotPrice };
  const updatedSnapshot = computePortfolioSnapshot(
    portfolio,
    liveOverride,
    fetchedAt
  );

  const attribution =
    venue === "jupiter_sim"
      ? `Jupiter Solana Quote + DexScreener (${fetchedAt})`
      : `Data by CoinGecko API (${fetchedAt})`;

  return {
    executed: true,
    trade,
    portfolio: updatedSnapshot,
    data_attribution: attribution,
  };
}

export async function runDeterministicBacktest(
  rawCoinId: string,
  days: number
) {
  const coinId = normalizeCoinId(rawCoinId);
  const lookbackDays = Math.max(35, Math.min(365, Math.round(days || 60)));
  const chart = await fetchHistoricalPrices(coinId, lookbackDays);

  const dayBuckets = new Map<
    string,
    { date: string; price: number; volume: number }
  >();
  for (let i = 0; i < chart.prices.length; i++) {
    const [ts, price] = chart.prices[i];
    const vol = chart.volumes[i]?.[1] ?? 0;
    const date = new Date(ts).toISOString().slice(0, 10);
    dayBuckets.set(date, { date, price, volume: vol });
  }

  const bars = Array.from(dayBuckets.values());
  let cash = 10000;
  let qty = 0;
  let peakEquity = 10000;
  let maxDrawdownPct = 0;

  const trades: Array<{
    date: string;
    side: "buy" | "sell";
    price: number;
    equity: number;
  }> = [];

  const series: Array<{ date: string; price: number; equity: number }> = [];

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const equity = cash + qty * bar.price;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (i >= 30) {
      const mom7d = bar.price - bars[i - 7].price;
      const avgVol30d =
        bars.slice(i - 30, i).reduce((acc, b) => acc + b.volume, 0) / 30;

      if (qty === 0 && mom7d > 0 && bar.volume > avgVol30d) {
        const execPrice = bar.price * (1 + SLIPPAGE_RATE);
        const netCash = cash * (1 - FEE_RATE);
        qty = netCash / execPrice;
        cash = 0;
        trades.push({
          date: bar.date,
          side: "buy",
          price: Number(execPrice.toFixed(4)),
          equity: Number(equity.toFixed(2)),
        });
      } else if (qty > 0 && mom7d < 0) {
        const execPrice = bar.price * (1 - SLIPPAGE_RATE);
        cash = qty * execPrice * (1 - FEE_RATE);
        qty = 0;
        trades.push({
          date: bar.date,
          side: "sell",
          price: Number(execPrice.toFixed(4)),
          equity: Number(cash.toFixed(2)),
        });
      }
    }

    series.push({
      date: bar.date,
      price: Number(bar.price.toFixed(4)),
      equity: Number((cash + qty * bar.price).toFixed(2)),
    });
  }

  const finalEquity =
    bars.length > 0 ? cash + qty * bars[bars.length - 1].price : 10000;
  const returnPct = ((finalEquity - 10000) / 10000) * 100;

  return {
    source: chart.source,
    fetched_at: chart.fetched_at,
    is_stale: chart.is_stale,
    coin_id: coinId,
    days: lookbackDays,
    strategy:
      "Deterministic 7D Momentum + 30D Volume Confirmation (buy when 7d mom > 0 & vol > 30d avg; sell when 7d mom < 0; 0.1% fee + 0.1% slippage)",
    return_pct: Number(returnPct.toFixed(2)),
    max_drawdown_pct: Number(maxDrawdownPct.toFixed(2)),
    final_equity_usd: Number(finalEquity.toFixed(2)),
    trades_count: trades.length,
    trades,
    series: series.slice(-30),
  };
}
