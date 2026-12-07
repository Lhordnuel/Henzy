import type {
  MandateCheckResult,
  MandateViolation,
  PaperPortfolio,
  PaperTrade,
  PortfolioSnapshot,
  TradeVenue,
} from "../types/henzy";
import { submitAlpacaPaperOrder } from "./alpaca";
import {
  fetchCoinMarketData,
  fetchHistoricalPrices,
  getCachedPriceMap,
  normalizeCoinId,
} from "./coingecko";
import { fetchPerpMarkets } from "./perps";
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
    if (pos.venue === "perp_sim") {
      const lev = Math.max(1, pos.leverage ?? 1);
      const margin =
        pos.margin_usd ?? (pos.qty * pos.avg_entry_price) / lev;
      const delta = (currentPrice - pos.avg_entry_price) * pos.qty;
      const unrealizedPnlUsd = pos.direction === "short" ? -delta : delta;
      const equityUsd = Math.max(0, margin + unrealizedPnlUsd);
      const roePct = margin > 0 ? (unrealizedPnlUsd / margin) * 100 : 0;
      positionsValue += equityUsd;
      return {
        ...pos,
        current_price: currentPrice,
        amount_usd: equityUsd,
        unrealized_pnl_usd: unrealizedPnlUsd,
        unrealized_pnl_pct: roePct,
      };
    }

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

export async function getLivePaperPortfolio(): Promise<PortfolioSnapshot> {
  const portfolio = loadPortfolio();
  const ids = portfolio.positions.map((p) => p.coin_id);
  if (ids.length === 0) {
    return computePortfolioSnapshot(portfolio, {}, new Date().toISOString());
  }

  const hasPerps = portfolio.positions.some((p) => p.venue === "perp_sim");
  try {
    const [market, perpRes] = await Promise.all([
      fetchCoinMarketData(ids).catch(() => null),
      hasPerps ? fetchPerpMarkets().catch(() => null) : Promise.resolve(null),
    ]);
    const liveMap: Record<string, number> = {};
    if (market) {
      for (const c of market.coins) {
        liveMap[c.id] = c.price;
      }
    }
    if (perpRes) {
      for (const m of perpRes.markets) {
        liveMap[m.coinId] = m.markPrice;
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
            // ignore individual lookup error
          }
        })
      );
    }

    return computePortfolioSnapshot(
      portfolio,
      liveMap,
      perpRes?.fetchedAt || market?.fetched_at || new Date().toISOString()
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
    direction?: "long" | "short";
    leverage?: number;
    perpAction?: "open" | "close";
  }
): Promise<MandateCheckResult> {
  const coinId = normalizeBaseId(rawCoinId);
  const mandate = loadMandate();
  const portfolio = loadPortfolio();
  const isPerp = options?.venue === "perp_sim";
  const perpAction = options?.perpAction ?? (side === "buy" ? "open" : "close");
  const isClosing = isPerp ? perpAction === "close" : side === "sell";

  const idsToPrice = Array.from(
    new Set([coinId, ...portfolio.positions.map((p) => p.coin_id)])
  );
  const liveMap: Record<string, number> = {};
  let fetchedAt = new Date().toISOString();

  const hasPerps = isPerp || portfolio.positions.some((p) => p.venue === "perp_sim");
  const [market, perpRes] = await Promise.all([
    fetchCoinMarketData(idsToPrice).catch(() => null),
    hasPerps ? fetchPerpMarkets().catch(() => null) : Promise.resolve(null),
  ]);
  if (market) {
    fetchedAt = market.fetched_at;
    for (const c of market.coins) {
      liveMap[c.id] = c.price;
    }
  }
  if (perpRes) {
    if (!market) fetchedAt = perpRes.fetchedAt;
    for (const m of perpRes.markets) {
      liveMap[m.coinId] = m.markPrice;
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

  const existingPos = snapshot.positions.find((p) => {
    if (p.coin_id !== coinId) return false;
    if (isPerp) {
      return (
        p.venue === "perp_sim" &&
        (!options?.direction || p.direction === options.direction)
      );
    }
    return p.venue !== "perp_sim";
  });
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

    // 4. Cash availability (for perps, amountUsd is margin collateral)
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
          detail: `${isPerp ? "Committing $" + amountUsd.toFixed(2) + " margin" : "Buying $" + amountUsd.toFixed(2)} puts ${coinId} at ${proposedAssetPct.toFixed(1)}% of portfolio (limit: ${mandate.max_single_asset_pct}%). Max allowed addition is $${Math.floor(capUsd)}.`,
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
          detail: `${isPerp ? "Margin $" + amountUsd.toFixed(2) : "Buying $" + amountUsd.toFixed(2)} drops cash+stables to ${proposedStablePct.toFixed(1)}% (floor: ${mandate.min_stablecoin_pct}%). Max spend keeping floor is $${Math.floor(capUsd)}.`,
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
        detail: `No ${coinId} ${isPerp ? "perp " : ""}paper position held to close.`,
      });
      maxAllowedUsd = 0;
    } else if (amountUsd > existingAssetUsd * 1.02) {
      violations.push({
        rule: "Position Size Limit",
        current_pct: Number(((existingAssetUsd / totalValue) * 100).toFixed(2)),
        proposed_pct: 0,
        limit: `$${existingAssetUsd.toFixed(2)}`,
        detail: `Requested close $${amountUsd.toFixed(2)} exceeds current ${coinId} position equity ($${existingAssetUsd.toFixed(2)}).`,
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
    direction?: "long" | "short";
    leverage?: number;
    perpAction?: "open" | "close";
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
  const isPerp = venue === "perp_sim";
  const perpAction = options?.perpAction ?? (side === "buy" ? "open" : "close");
  const direction: "long" | "short" =
    options?.direction ?? (side === "sell" && perpAction === "open" ? "short" : "long");
  const leverage = Math.max(1, Math.min(10, Math.round(options?.leverage ?? 3)));
  const checkSide: "buy" | "sell" = isPerp
    ? perpAction === "close"
      ? "sell"
      : "buy"
    : side;

  const checkKey = makeCheckKey(coinId, checkSide, amountUsd);
  const priorCheck = passedMandateChecks.get(checkKey);

  // Enforce in code: must have a passing check_mandate within last 10 minutes
  if (!priorCheck || Date.now() - priorCheck.checkedAt > 10 * 60 * 1000) {
    return {
      executed: false,
      error:
        "BLOCKED BY MANDATE GUARD: check_mandate must pass for this exact trade size before place_paper_trade can execute.",
    };
  }

  const recheck = await checkMandate(coinId, checkSide, amountUsd, {
    spotPriceOverride: options?.spotPriceOverride,
    symbolOverride: options?.symbolOverride,
    venue,
    direction,
    leverage,
    perpAction,
  });
  if (!recheck.pass) {
    passedMandateChecks.delete(checkKey);
    return {
      executed: false,
      error: `BLOCKED BY MANDATE GUARD: ${recheck.violations.map((v) => v.detail).join(" ")}`,
    };
  }

  let spotPrice = options?.spotPriceOverride ?? 0;
  let resolvedSymbol = (
    options?.symbolOverride || (isPerp ? `${coinId.toUpperCase()}-PERP` : coinId)
  ).toUpperCase();
  let fetchedAt = new Date().toISOString();

  if (spotPrice <= 0 && isPerp) {
    try {
      const perpRes = await fetchPerpMarkets();
      const perpMarket = perpRes.markets.find(
        (m) =>
          m.coinId === coinId ||
          m.symbol.toUpperCase() === resolvedSymbol ||
          m.symbol.replace(/-PERP$/i, "").toUpperCase() ===
            resolvedSymbol.replace(/-PERP$/i, "")
      );
      if (perpMarket && perpMarket.markPrice > 0) {
        spotPrice = perpMarket.markPrice;
        resolvedSymbol = perpMarket.symbol;
        fetchedAt = perpRes.fetchedAt;
      }
    } catch {
      // fallback to CoinGecko below
    }
  }

  if (spotPrice <= 0) {
    try {
      const market = await fetchCoinMarketData([coinId]);
      const coin = market.coins.find((c) => c.id === coinId);
      if (coin && coin.price > 0) {
        spotPrice = coin.price;
        resolvedSymbol = isPerp ? `${coin.symbol}-PERP` : coin.symbol;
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

  // If executing via Alpaca Paper venue, mirror order through /api/alpaca/order
  if (venue === "alpaca_paper") {
    await submitAlpacaPaperOrder({
      symbol: resolvedSymbol,
      side,
      notionalUsd: amountUsd,
    });
  }

  const effectiveSlippageRate =
    typeof options?.slippagePctOverride === "number" &&
    options.slippagePctOverride >= 0
      ? options.slippagePctOverride / 100
      : SLIPPAGE_RATE;

  const portfolio = loadPortfolio();
  let trade: PaperTrade;

  if (isPerp) {
    if (perpAction === "open") {
      const marginUsd = amountUsd;
      const notionalUsd = marginUsd * leverage;
      const execPrice =
        direction === "long"
          ? spotPrice * (1 + effectiveSlippageRate)
          : spotPrice * (1 - effectiveSlippageRate);
      const feeUsd = notionalUsd * FEE_RATE;
      const netNotional = Math.max(0, notionalUsd - feeUsd);
      const qty = netNotional / execPrice;
      const liqPrice =
        direction === "long"
          ? execPrice * (1 - 0.9 / leverage)
          : execPrice * (1 + 0.9 / leverage);

      portfolio.cash = Math.max(0, portfolio.cash - marginUsd);
      const existing = portfolio.positions.find(
        (p) =>
          p.coin_id === coinId &&
          p.venue === "perp_sim" &&
          p.direction === direction
      );
      if (existing) {
        const prevMargin =
          existing.margin_usd ??
          (existing.qty * existing.avg_entry_price) / Math.max(1, existing.leverage ?? leverage);
        const totalQty = existing.qty + qty;
        const totalCost = existing.qty * existing.avg_entry_price + netNotional;
        const nextMargin = prevMargin + marginUsd;
        const nextLev = Number(
          ((totalCost / Math.max(1e-6, nextMargin))).toFixed(2)
        );
        existing.qty = totalQty;
        existing.avg_entry_price = totalCost / totalQty;
        existing.margin_usd = nextMargin;
        existing.leverage = Math.max(1, Math.min(10, Math.round(nextLev)));
        existing.liquidation_price =
          direction === "long"
            ? existing.avg_entry_price * (1 - 0.9 / existing.leverage)
            : existing.avg_entry_price * (1 + 0.9 / existing.leverage);
      } else {
        portfolio.positions.push({
          coin_id: coinId,
          symbol: resolvedSymbol,
          qty,
          avg_entry_price: execPrice,
          venue: "perp_sim",
          direction,
          leverage,
          margin_usd: marginUsd,
          liquidation_price: Math.max(0, liqPrice),
        });
      }

      trade = {
        id: `pt_${Date.now()}`,
        timestamp: new Date().toISOString(),
        venue: "perp_sim",
        coin_id: coinId,
        symbol: resolvedSymbol,
        side: direction === "long" ? "buy" : "sell",
        direction,
        leverage,
        margin_usd: marginUsd,
        liquidation_price: Math.max(0, liqPrice),
        amount_usd: notionalUsd,
        spot_price: spotPrice,
        exec_price: execPrice,
        fee_usd: feeUsd,
        slippage_pct: Number((effectiveSlippageRate * 100).toFixed(3)),
        qty,
      };
    } else {
      const existingIdx = portfolio.positions.findIndex(
        (p) =>
          p.coin_id === coinId &&
          p.venue === "perp_sim" &&
          (!options?.direction || p.direction === options.direction)
      );
      if (existingIdx === -1) {
        return {
          executed: false,
          error: `No open ${resolvedSymbol} perp position found to close.`,
        };
      }
      const existing = portfolio.positions[existingIdx];
      const posDir = existing.direction ?? "long";
      const posLev = Math.max(1, existing.leverage ?? 1);
      const posMargin =
        existing.margin_usd ??
        (existing.qty * existing.avg_entry_price) / posLev;
      const execPrice =
        posDir === "long"
          ? spotPrice * (1 - effectiveSlippageRate)
          : spotPrice * (1 + effectiveSlippageRate);
      const currentDelta = (execPrice - existing.avg_entry_price) * existing.qty;
      const currentUnrealized =
        posDir === "short" ? -currentDelta : currentDelta;
      const currentEquity = Math.max(0.01, posMargin + currentUnrealized);
      const fraction = Math.min(1, Math.max(0.01, amountUsd / currentEquity));
      const closeQty = existing.qty * fraction;
      const releasedMargin = posMargin * fraction;
      const closeNotional = closeQty * execPrice;
      const feeUsd = closeNotional * FEE_RATE;
      const priceDelta = (execPrice - existing.avg_entry_price) * closeQty;
      const rawPnl = posDir === "short" ? -priceDelta : priceDelta;
      const realizedPnl = rawPnl - feeUsd;
      const cashReturned = Math.max(0, releasedMargin + realizedPnl);

      portfolio.cash += cashReturned;
      if (fraction >= 0.995) {
        portfolio.positions.splice(existingIdx, 1);
      } else {
        existing.qty -= closeQty;
        existing.margin_usd = Math.max(0, posMargin - releasedMargin);
      }

      trade = {
        id: `pt_${Date.now()}`,
        timestamp: new Date().toISOString(),
        venue: "perp_sim",
        coin_id: coinId,
        symbol: existing.symbol,
        side: posDir === "long" ? "sell" : "buy",
        direction: posDir,
        leverage: posLev,
        margin_usd: releasedMargin,
        liquidation_price: existing.liquidation_price,
        amount_usd: closeNotional,
        spot_price: spotPrice,
        exec_price: execPrice,
        fee_usd: feeUsd,
        slippage_pct: Number((effectiveSlippageRate * 100).toFixed(3)),
        qty: closeQty,
        realized_pnl_usd: realizedPnl,
      };
    }
  } else if (side === "buy") {
    const execPrice = spotPrice * (1 + effectiveSlippageRate);
    const feeUsd = amountUsd * FEE_RATE;
    const netUsd = amountUsd - feeUsd;
    const qty = netUsd / execPrice;

    portfolio.cash = Math.max(0, portfolio.cash - amountUsd);
    const existing = portfolio.positions.find(
      (p) => p.coin_id === coinId && p.venue !== "perp_sim"
    );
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
      (p) => p.coin_id === coinId && p.venue !== "perp_sim"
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
      : venue === "perp_sim"
        ? `Hyperliquid Live Perp Telemetry + Paper Engine (${fetchedAt})`
        : venue === "alpaca_paper"
          ? `Alpaca Paper Desk + Data by CoinGecko API (${fetchedAt})`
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
