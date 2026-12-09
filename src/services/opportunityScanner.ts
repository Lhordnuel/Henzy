import type { ChatMessage, ProactiveOpportunityMeta } from "../types/henzy";
import {
  fetchCoinMarketData,
  fetchTrendingCoins,
  normalizeCoinId,
} from "./coingecko";
import { getLivePaperPortfolio, getTradesTodayCount } from "./portfolio";
import {
  fetchSolanaWalletContext,
  getLatestWalletContextSnapshot,
} from "./solana";
import {
  appendAuditLog,
  loadChatMessages,
  loadMandate,
  loadOnboarding,
  loadUserMemory,
  saveChatMessages,
} from "./storage";

const SCAN_STATE_KEY = "henzy_proactive_scan_v1";
const MIN_SCAN_GAP_MS = 3 * 60 * 1000;
const SAME_SIGNAL_COOLDOWN_MS = 45 * 60 * 1000;

interface ScanPersistence {
  lastScanAt: number;
  lastAlertAt: number;
  alertedKeys: Record<string, number>;
}

function readScanState(): ScanPersistence {
  try {
    const raw = localStorage.getItem(SCAN_STATE_KEY);
    if (!raw) return { lastScanAt: 0, lastAlertAt: 0, alertedKeys: {} };
    const parsed = JSON.parse(raw) as Partial<ScanPersistence>;
    return {
      lastScanAt: Number(parsed.lastScanAt || 0),
      lastAlertAt: Number(parsed.lastAlertAt || 0),
      alertedKeys: parsed.alertedKeys ?? {},
    };
  } catch {
    return { lastScanAt: 0, lastAlertAt: 0, alertedKeys: {} };
  }
}

function writeScanState(state: ScanPersistence) {
  try {
    localStorage.setItem(SCAN_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

const MEME_WATCH_IDS = [
  "bonk",
  "dogwifcoin",
  "popcat",
  "pudgy-penguins",
  "fartcoin",
  "jupiter-exchange-solana",
];

const SPOT_WATCH_IDS = [
  "solana",
  "jupiter-exchange-solana",
  "raydium",
  "pyth-network",
  "jito-governance-token",
  "bitcoin",
  "ethereum",
];

let scanInFlight = false;

export async function scanAndMaybeTextFirst(options?: {
  force?: boolean;
  isInitialGreeting?: boolean;
}): Promise<{ message?: ChatMessage; skippedReason?: string }> {
  const force = Boolean(options?.force);
  const isInitialGreeting = Boolean(options?.isInitialGreeting);
  if (scanInFlight) return { skippedReason: "scan_in_flight" };

  const state = readScanState();
  const now = Date.now();
  if (!force && now - state.lastScanAt < (isInitialGreeting ? 120_000 : MIN_SCAN_GAP_MS)) {
    return { skippedReason: "cooldown" };
  }

  scanInFlight = true;
  const started = Date.now();

  try {
    const mandate = loadMandate();
    const memory = loadUserMemory();
    const onboarding = loadOnboarding();
    const focus = onboarding.tradingFocus ?? "all";
    const [portfolioSnap, walletSnap] = await Promise.all([
      getLivePaperPortfolio(),
      fetchSolanaWalletContext().catch(() => getLatestWalletContextSnapshot()),
    ]);
    const tradesToday = getTradesTodayCount(portfolioSnap.trades);
    const whitelistSet = new Set(mandate.whitelist.map(normalizeCoinId));

    interface ScoredCandidate {
      coinId: string;
      symbol: string;
      name: string;
      price: number;
      change24h: number;
      volume24h: number;
      isTrending: boolean;
      inWhitelist: boolean;
      heldQty: number;
      heldPnlPct: number | null;
      signalType: ProactiveOpportunityMeta["signalType"];
      priority: number;
      marketKind: "meme" | "spot";
    }

    const watchIds = Array.from(
      new Set(
        (focus === "meme"
          ? [
              ...portfolioSnap.positions.map((p) => p.coin_id),
              ...MEME_WATCH_IDS,
            ]
          : focus === "spot"
            ? [
                ...portfolioSnap.positions.map((p) => p.coin_id),
                ...mandate.whitelist.map(normalizeCoinId),
                ...SPOT_WATCH_IDS,
              ]
            : [
                ...portfolioSnap.positions.map((p) => p.coin_id),
                ...memory.favoriteAssets.map(normalizeCoinId),
                ...mandate.whitelist.map(normalizeCoinId),
                "solana",
                "jupiter-exchange-solana",
                "raydium",
                ...MEME_WATCH_IDS.slice(0, 4),
              ]
        ).filter((id) => id && id !== "usd-coin" && id !== "tether")
      )
    ).slice(0, 10);

    const [marketsRes, trendingRes] = await Promise.all([
      fetchCoinMarketData(watchIds),
      fetchTrendingCoins().catch(() => ({
        source: "Data by CoinGecko API",
        fetched_at: new Date().toISOString(),
        is_stale: false,
        coins: [],
      })),
    ]);
    const dataSource = marketsRes.source;

    const trendingSet = new Set(trendingRes.coins.map((c) => c.id));
    const memeSet = new Set(MEME_WATCH_IDS);

    const candidates: ScoredCandidate[] = marketsRes.coins
      .filter((c) => c.price > 0)
      .map((c) => {
        const pos = portfolioSnap.positions.find((p) => p.coin_id === c.id);
        const isTrending = trendingSet.has(c.id);
        const inWhitelist = whitelistSet.has(c.id);

        let signalType: ProactiveOpportunityMeta["signalType"] = "watchlist";
        let priority = Math.abs(c.change_24h);

        if (pos && (pos.unrealized_pnl_pct >= 10 || pos.unrealized_pnl_pct <= -7)) {
          signalType = "position_review";
          priority = 100 + Math.abs(pos.unrealized_pnl_pct);
        } else if (c.change_24h <= -4.5) {
          signalType = "pullback";
          priority = 60 + Math.abs(c.change_24h) + (inWhitelist ? 10 : 0);
        } else if (
          c.change_24h >= 5.5 ||
          (isTrending && Math.abs(c.change_24h) >= 2.5)
        ) {
          signalType = "momentum";
          priority = 55 + Math.abs(c.change_24h) + (isTrending ? 12 : 0);
        } else if (inWhitelist) {
          priority += 10;
        }

        return {
          coinId: c.id,
          symbol: c.symbol,
          name: c.name,
          price: c.price,
          change24h: Number(c.change_24h.toFixed(2)),
          volume24h: Math.round(c.volume_24h),
          isTrending,
          inWhitelist,
          heldQty: pos?.qty ?? 0,
          heldPnlPct: pos ? Number(pos.unrealized_pnl_pct.toFixed(2)) : null,
          signalType,
          priority,
          marketKind:
            focus === "meme" || memeSet.has(c.id)
              ? ("meme" as const)
              : ("spot" as const),
        };
      })
      .sort((a, b) => b.priority - a.priority);

    writeScanState({ ...state, lastScanAt: now });

    if (candidates.length === 0) {
      return { skippedReason: "no_market_data" };
    }

    const top = candidates[0];
    const hasActionableTrigger = top.signalType !== "watchlist";

    if (!force && !isInitialGreeting && !hasActionableTrigger) {
      return { skippedReason: "markets_quiet" };
    }

    const signalKey = `${focus}:${top.coinId}:${top.signalType}`;
    const lastForKey = state.alertedKeys[signalKey] ?? 0;
    if (!force && now - lastForKey < SAME_SIGNAL_COOLDOWN_MS) {
      return { skippedReason: "already_alerted_recently" };
    }

    const maxNewAssetUsd = Math.max(
      0,
      Math.floor(
        (portfolioSnap.total_value * (mandate.max_single_asset_pct / 100)) * 0.6
      )
    );
    const minStableNeeded =
      portfolioSnap.total_value * (mandate.min_stablecoin_pct / 100);
    const deployableCash = Math.max(0, Math.floor(portfolioSnap.cash - minStableNeeded));
    const suggestedCapUsd =
      tradesToday >= mandate.max_trades_per_day
        ? 0
        : Math.min(maxNewAssetUsd, deployableCash);

    const res = await fetch("/api/gemini/proactive-scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        candidates: candidates.slice(0, 5),
        tradingFocus: focus,
        isInitialGreeting,
        portfolio: {
          total_value: portfolioSnap.total_value,
          cash: portfolioSnap.cash,
          cash_pct:
            portfolioSnap.total_value > 0
              ? Number(
                  ((portfolioSnap.cash / portfolioSnap.total_value) * 100).toFixed(1)
                )
              : 100,
          trades_today: tradesToday,
          max_trades_per_day: mandate.max_trades_per_day,
          suggested_cap_usd: suggestedCapUsd,
          positions: portfolioSnap.positions.map((p) => ({
            coin_id: p.coin_id,
            symbol: p.symbol,
            qty: p.qty,
            venue: p.venue,
            unrealized_pnl_pct: p.unrealized_pnl_pct,
            pct_of_portfolio: p.pct_of_portfolio,
          })),
        },
        walletSummary: walletSnap.connected
          ? {
              address: walletSnap.address,
              totalUsdValue: walletSnap.totalUsdValue ?? 0,
              sol: walletSnap.sol,
              solPortfolioPct: walletSnap.solPortfolioPct ?? 0,
              riskFlags: walletSnap.riskFlags ?? [],
              topHoldings: walletSnap.tokens.slice(0, 4).map((t) => ({
                symbol: t.symbol,
                usdValue: t.usdValue ?? 0,
                portfolioPct: t.portfolioPct ?? 0,
                riskLevel: t.riskLevel ?? "verified",
              })),
            }
          : null,
        mandate,
        userMemory: memory,
      }),
    });

    if (!res.ok) {
      return { skippedReason: `api_${res.status}` };
    }

    const parsed = (await res.json()) as {
      shouldAlert?: boolean;
      coinId?: string;
      symbol?: string;
      side?: string;
      suggestedUsd?: number;
      headline?: string;
      signalType?: ProactiveOpportunityMeta["signalType"];
      marketKind?: "meme" | "spot";
      message?: string;
    };

    if (!parsed.shouldAlert && !force && !isInitialGreeting) {
      return { skippedReason: "model_passed" };
    }
    if (!parsed.message || !parsed.message.trim()) {
      return { skippedReason: "empty_message" };
    }

    const chosenCoinId = parsed.coinId || top.coinId;
    const chosenSymbol = (parsed.symbol || top.symbol).toUpperCase();
    const chosenSide: "buy" | "sell" = parsed.side === "sell" ? "sell" : "buy";
    const chosenAmount = Math.max(
      0,
      Math.min(
        suggestedCapUsd > 0 ? suggestedCapUsd : 250,
        Math.round(Number(parsed.suggestedUsd || 0))
      )
    );
    const chosenKind: "meme" | "spot" =
      parsed.marketKind === "meme" || focus === "meme" ? "meme" : top.marketKind;

    const proactiveMsg: ChatMessage = {
      id: `msg_proactive_${Date.now()}`,
      role: "henzy",
      text: parsed.message.trim(),
      timestamp: new Date().toISOString(),
      toolCalls: ["proactive_market_scan"],
      proactive: {
        coinId: chosenCoinId,
        symbol: chosenSymbol,
        side: chosenSide,
        suggestedUsd: chosenAmount,
        headline: parsed.headline || `${chosenSymbol} ${top.signalType} check`,
        signalType: parsed.signalType || top.signalType,
        marketKind: chosenKind,
      },
    };

    const existing = loadChatMessages();
    const updated = [...existing, proactiveMsg];
    saveChatMessages(updated);

    writeScanState({
      lastScanAt: now,
      lastAlertAt: now,
      alertedKeys: {
        ...state.alertedKeys,
        [signalKey]: now,
      },
    });

    appendAuditLog({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      tool_name: "proactive_market_scan",
      input: {
        focus,
        top_candidate: top.symbol,
        signal_type: top.signalType,
      },
      output_summary: `Proactive ${chosenKind} alert staged for ${chosenSymbol} (${chosenSide.toUpperCase()} $${chosenAmount})`,
      output: proactiveMsg.proactive,
      data_source: dataSource,
      mandate_status:
        tradesToday >= mandate.max_trades_per_day ? "VIOLATION" : "PASS",
      duration_ms: Date.now() - started,
    });

    return { message: proactiveMsg };
  } catch {
    return { skippedReason: "scan_error" };
  } finally {
    scanInFlight = false;
  }
}
