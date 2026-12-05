import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ALPACA_CRYPTO_PAIRS } from "../services/alpaca";
import {
  type OhlcCandle,
  fetchCoinMarketData,
  fetchHistoricalOhlc,
  normalizeCoinId,
} from "../services/coingecko";
import {
  SOLANA_MEME_AND_CORE_TOKENS,
  type SolanaTokenSpec,
  fetchJupiterSwapQuote,
} from "../services/jupiter";
import { runMemeResearch } from "../services/memeResearch";
import {
  checkMandate,
  getLivePaperPortfolio,
  placePaperTrade,
} from "../services/portfolio";
import { loadPortfolio } from "../services/storage";
import type {
  ChatMessage,
  JupiterQuoteSummary,
  MandateCheckResult,
  MemeResearchReport,
  PortfolioSnapshot,
  ProactiveOpportunityMeta,
} from "../types/henzy";
import { ChatPanel } from "./ChatPanel";
import type { ChartTimeframe } from "./PriceChart";
import { TradingChartCanvas } from "./TradingChartCanvas";

export interface WatchlistAsset {
  symbol: string;
  name: string;
  coinId: string;
  mint?: string;
  alpacaPair?: string;
  isMeme?: boolean;
}

export const TERMINAL_WATCHLIST: WatchlistAsset[] = [
  {
    symbol: "SOL",
    name: "Solana",
    coinId: "solana",
    mint: "So11111111111111111111111111111111111111112",
    alpacaPair: "SOL/USD",
  },
  {
    symbol: "BTC",
    name: "Bitcoin",
    coinId: "bitcoin",
    alpacaPair: "BTC/USD",
  },
  {
    symbol: "ETH",
    name: "Ethereum",
    coinId: "ethereum",
    alpacaPair: "ETH/USD",
  },
  {
    symbol: "BONK",
    name: "Bonk",
    coinId: "bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    isMeme: true,
  },
  {
    symbol: "WIF",
    name: "dogwifhat",
    coinId: "dogwifcoin",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    isMeme: true,
  },
  {
    symbol: "POPCAT",
    name: "Popcat",
    coinId: "popcat",
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    isMeme: true,
  },
  {
    symbol: "PENGU",
    name: "Pudgy Penguins",
    coinId: "pudgy-penguins",
    mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    isMeme: true,
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    coinId: "jupiter-exchange-solana",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  },
  {
    symbol: "FARTCOIN",
    name: "Fartcoin",
    coinId: "fartcoin",
    mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    isMeme: true,
  },
];

const TIMEFRAME_DAYS: Record<ChartTimeframe, number> = {
  "24H": 1,
  "7D": 7,
  "30D": 30,
  "90D": 90,
};

function formatPriceUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  return `$${val.toPrecision(4)}`;
}

function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function buildDexFallbackCandles(report: MemeResearchReport): OhlcCandle[] {
  const now = Date.now();
  const pNow = report.priceUsd;
  if (pNow <= 0) return [];
  const calcPrev = (pct: number) => {
    const factor = 1 + pct / 100;
    return factor > 0.05 ? pNow / factor : pNow;
  };
  const points = [
    { ts: now - 24 * 3600_000, p: calcPrev(report.priceChange24h), v: report.volume24hUsd * 0.35 },
    { ts: now - 6 * 3600_000, p: calcPrev(report.priceChange6h), v: report.volume24hUsd * 0.25 },
    { ts: now - 1 * 3600_000, p: calcPrev(report.priceChange1h), v: report.volume1hUsd },
    { ts: now - 5 * 60_000, p: calcPrev(report.priceChange5m), v: report.volume1hUsd * 0.2 },
    { ts: now, p: pNow, v: report.volume1hUsd * 0.15 },
  ];
  return points.map((pt, idx) => {
    const prev = idx > 0 ? points[idx - 1].p : pt.p;
    return {
      ts: pt.ts,
      open: prev,
      high: Math.max(prev, pt.p) * 1.004,
      low: Math.min(prev, pt.p) * 0.996,
      close: pt.p,
      volume: pt.v,
    };
  });
}

interface FullTradeChatViewProps {
  messages: ChatMessage[];
  streamingText: string;
  toolStatus: string | null;
  isSending: boolean;
  onSendMessage: (text: string) => void;
  onClearChat: () => void;
  onExitFullView: () => void;
  stagedOpportunity?: ProactiveOpportunityMeta | null;
  onConsumeOpportunity?: () => void;
  onScanNow?: () => void;
  scanningNow?: boolean;
}

type DockTab = "order" | "positions" | "research";

export function FullTradeChatView({
  messages,
  streamingText,
  toolStatus,
  isSending,
  onSendMessage,
  onClearChat,
  onExitFullView,
  stagedOpportunity,
  onConsumeOpportunity,
  onScanNow,
  scanningNow,
}: FullTradeChatViewProps) {
  const [selectedAsset, setSelectedAsset] = useState<WatchlistAsset>(
    TERMINAL_WATCHLIST[0]
  );
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);

  const [timeframe, setTimeframe] = useState<ChartTimeframe>("7D");
  const [candles, setCandles] = useState<OhlcCandle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartSource, setChartSource] = useState("Data by CoinGecko API");
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(0);
  const [drawingsSummary, setDrawingsSummary] = useState("");

  const [portfolioSnap, setPortfolioSnap] = useState<PortfolioSnapshot | null>(
    null
  );
  const [dockTab, setDockTab] = useState<DockTab>("order");
  const [venue, setVenue] = useState<"alpaca" | "jupiter">("alpaca");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amountUsd, setAmountUsd] = useState<number>(250);
  const [checking, setChecking] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [jupQuote, setJupQuote] = useState<JupiterQuoteSummary | null>(null);
  const [mandateResult, setMandateResult] = useState<MandateCheckResult | null>(
    null
  );
  const [orderNotice, setOrderNotice] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);

  const [memeLoading, setMemeLoading] = useState(false);
  const [memeError, setMemeError] = useState<string | null>(null);
  const [memeReport, setMemeReport] = useState<MemeResearchReport | null>(null);

  // Mobile switch inside full view: chart vs chat
  const [mobileFocus, setMobileFocus] = useState<"chart" | "chat">("chart");

  const refreshPortfolio = useCallback(() => {
    getLivePaperPortfolio()
      .then(setPortfolioSnap)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshPortfolio();
    window.addEventListener("henzy-state-updated", refreshPortfolio);
    return () =>
      window.removeEventListener("henzy-state-updated", refreshPortfolio);
  }, [refreshPortfolio]);

  // Apply proactive opportunity when user clicks "Open Chart & Stage"
  useEffect(() => {
    if (!stagedOpportunity) return;
    const match = TERMINAL_WATCHLIST.find(
      (a) =>
        a.coinId === stagedOpportunity.coinId ||
        a.symbol === stagedOpportunity.symbol
    );
    if (match) {
      setSelectedAsset(match);
    } else {
      setSelectedAsset({
        symbol: stagedOpportunity.symbol,
        name: stagedOpportunity.symbol,
        coinId: stagedOpportunity.coinId,
      });
    }
    setSide(stagedOpportunity.side);
    if (stagedOpportunity.suggestedUsd > 0) {
      setAmountUsd(stagedOpportunity.suggestedUsd);
    }
    setDockTab("order");
    setMandateResult(null);
    setOrderNotice(null);
    setOrderError(null);
    setMobileFocus("chart");
    onConsumeOpportunity?.();
  }, [stagedOpportunity, onConsumeOpportunity]);

  // Default venue per asset
  useEffect(() => {
    if (selectedAsset.alpacaPair) setVenue("alpaca");
    else if (selectedAsset.mint) setVenue("jupiter");
    setMandateResult(null);
    setJupQuote(null);
    setOrderNotice(null);
    setOrderError(null);
  }, [selectedAsset]);

  // Load real OHLC candles
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setChartLoading(true);
      setChartError(null);
      try {
        const res = await fetchHistoricalOhlc(
          selectedAsset.coinId,
          TIMEFRAME_DAYS[timeframe]
        );
        if (cancelled) return;
        setCandles(res.candles);
        setChartSource(res.source);
        if (res.candles.length > 0) {
          setLiveSpotPrice(res.candles[res.candles.length - 1].close);
        }
      } catch {
        try {
          const rep = await runMemeResearch(
            selectedAsset.mint || selectedAsset.symbol
          );
          if (cancelled) return;
          if (rep.found) {
            setMemeReport(rep);
            setLiveSpotPrice(rep.priceUsd);
            setCandles(buildDexFallbackCandles(rep));
            setChartSource("DexScreener Solana Pool Curve");
            setChartError(null);
          } else {
            setCandles([]);
            setChartError(`No candle series found for ${selectedAsset.symbol}.`);
          }
        } catch (err2) {
          if (cancelled) return;
          setCandles([]);
          setChartError(
            err2 instanceof Error ? err2.message : "Failed to load chart."
          );
        }
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedAsset, timeframe]);

  // Live 25s spot tick update on latest candle
  useEffect(() => {
    let active = true;
    const tickSpot = async () => {
      try {
        let nextPrice = 0;
        if (selectedAsset.isMeme && selectedAsset.mint) {
          const rep = await runMemeResearch(selectedAsset.mint);
          if (rep.found && rep.priceUsd > 0) nextPrice = rep.priceUsd;
        } else {
          const cg = await fetchCoinMarketData([selectedAsset.coinId]);
          if (cg.coins[0]?.price) nextPrice = cg.coins[0].price;
        }
        if (!active || nextPrice <= 0) return;
        setLiveSpotPrice(nextPrice);
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          const last = next[next.length - 1];
          next[next.length - 1] = {
            ...last,
            close: nextPrice,
            high: Math.max(last.high, nextPrice),
            low: Math.min(last.low, nextPrice),
          };
          return next;
        });
      } catch {
        // silent background tick fallback
      }
    };
    const timer = window.setInterval(tickSpot, 25_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedAsset]);

  const handleLoadResearch = useCallback(async (query: string) => {
    setMemeLoading(true);
    setMemeError(null);
    try {
      const rep = await runMemeResearch(query);
      setMemeReport(rep);
      if (rep.found && rep.priceUsd > 0) setLiveSpotPrice(rep.priceUsd);
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "DEX research failed.");
    } finally {
      setMemeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (dockTab === "research" && selectedAsset.mint) {
      void handleLoadResearch(selectedAsset.mint || selectedAsset.symbol);
    }
  }, [dockTab, selectedAsset, handleLoadResearch]);

  const handleSearchToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    const preset = TERMINAL_WATCHLIST.find(
      (a) =>
        a.symbol.toLowerCase() === q.toLowerCase() ||
        a.coinId.toLowerCase() === q.toLowerCase() ||
        a.mint === q
    );
    if (preset) {
      setSelectedAsset(preset);
      setSearchInput("");
      return;
    }

    setSearching(true);
    setMemeError(null);
    try {
      const rep = await runMemeResearch(q);
      if (rep.found && rep.mint) {
        setMemeReport(rep);
        setSelectedAsset({
          symbol: rep.symbol,
          name: rep.name,
          coinId: normalizeCoinId(rep.symbol),
          mint: rep.mint,
          isMeme: true,
        });
        setSearchInput("");
      } else {
        const cgId = normalizeCoinId(q);
        const cg = await fetchCoinMarketData([cgId]);
        if (cg.coins.length > 0) {
          const c = cg.coins[0];
          const alpacaMatch = ALPACA_CRYPTO_PAIRS.find(
            (p) => p.coinId === c.id
          );
          setSelectedAsset({
            symbol: c.symbol,
            name: c.name,
            coinId: c.id,
            alpacaPair: alpacaMatch?.pair,
          });
          setSearchInput("");
        } else {
          setMemeError(`No active token found for "${q}".`);
          setDockTab("research");
        }
      }
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "Search failed.");
      setDockTab("research");
    } finally {
      setSearching(false);
    }
  };

  const handleCheckAndStage = async () => {
    setChecking(true);
    setOrderError(null);
    setOrderNotice(null);
    try {
      let spotOverride = liveSpotPrice > 0 ? liveSpotPrice : undefined;
      if (venue === "jupiter") {
        const usdc = SOLANA_MEME_AND_CORE_TOKENS[0];
        const targetSpec: SolanaTokenSpec = {
          symbol: selectedAsset.symbol,
          name: selectedAsset.name,
          mint:
            selectedAsset.mint ||
            memeReport?.mint ||
            SOLANA_MEME_AND_CORE_TOKENS[1].mint,
          decimals:
            SOLANA_MEME_AND_CORE_TOKENS.find(
              (t) =>
                t.mint === selectedAsset.mint ||
                t.symbol === selectedAsset.symbol
            )?.decimals ?? 6,
          coinGeckoId: selectedAsset.coinId,
        };
        const quote = await fetchJupiterSwapQuote({
          inputToken: usdc,
          outputToken: targetSpec,
          inAmountUi: Math.max(1, amountUsd),
          slippageBps: 150,
        });
        setJupQuote(quote);
        if (quote.effectivePriceUsd > 0) {
          spotOverride = quote.effectivePriceUsd;
          setLiveSpotPrice(quote.effectivePriceUsd);
        }
      }

      const check = await checkMandate(selectedAsset.coinId, side, amountUsd, {
        spotPriceOverride: spotOverride,
        symbolOverride: selectedAsset.symbol,
      });
      setMandateResult(check);
    } catch (err) {
      setOrderError(
        err instanceof Error ? err.message : "Failed to verify mandate."
      );
    } finally {
      setChecking(false);
    }
  };

  const handleConfirmPaperOrder = async () => {
    if (!mandateResult?.pass) return;
    setExecuting(true);
    setOrderError(null);
    try {
      const res = await placePaperTrade(selectedAsset.coinId, side, amountUsd, {
        venue: venue === "jupiter" ? "jupiter_sim" : "alpaca_paper",
        spotPriceOverride:
          venue === "jupiter" && jupQuote?.effectivePriceUsd
            ? jupQuote.effectivePriceUsd
            : liveSpotPrice > 0
              ? liveSpotPrice
              : undefined,
        symbolOverride: selectedAsset.symbol,
        mint: selectedAsset.mint,
        slippagePctOverride:
          venue === "jupiter" && jupQuote
            ? Math.max(0.1, jupQuote.priceImpactPct)
            : undefined,
      });

      if (!res.executed) {
        setOrderError(res.error || "Order blocked by mandate guard.");
      } else {
        setOrderNotice(
          `Filled ${side.toUpperCase()} $${amountUsd} ${selectedAsset.symbol} @ ${formatPriceUsd(res.trade?.exec_price || liveSpotPrice)}`
        );
        setMandateResult(null);
      }
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  const handleAskHenzyAboutChart = () => {
    const levelsText = drawingsSummary
      ? ` Chart drawings on screen: ${drawingsSummary}.`
      : "";
    const prompt = `Review ${selectedAsset.symbol} (${selectedAsset.coinId}) on the ${timeframe} chart at ${formatPriceUsd(liveSpotPrice)}.${levelsText} Should I paper ${side} $${amountUsd} right now, or wait? Check my mandate first.`;
    setMobileFocus("chat");
    onSendMessage(prompt);
  };

  const currentCash = portfolioSnap?.cash ?? loadPortfolio().cash;
  const openPos = portfolioSnap?.positions.find(
    (p) => p.coin_id === selectedAsset.coinId
  );
  const estUnits =
    liveSpotPrice > 0 && amountUsd > 0 ? amountUsd / liveSpotPrice : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-black overflow-hidden">
      {/* Mobile Chart/Chat Switcher Bar (< lg) */}
      <div className="lg:hidden px-3 py-2 border-b border-white/[0.08] bg-[#0B0B0E] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onExitFullView}
          className="min-h-[34px] px-2.5 rounded-lg bg-white/[0.06] text-xs text-[#E4E4E7] flex items-center gap-1.5 whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>

        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-black border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setMobileFocus("chart")}
            className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap ${
              mobileFocus === "chart"
                ? "bg-[#F4F4F5] text-black font-semibold"
                : "text-[#8E8E98]"
            }`}
          >
            Chart &amp; Trade
          </button>
          <button
            type="button"
            onClick={() => setMobileFocus("chat")}
            className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap flex items-center justify-center gap-1 ${
              mobileFocus === "chat"
                ? "bg-[#F4F4F5] text-black font-semibold"
                : "text-[#8E8E98]"
            }`}
          >
            <MessageSquare className="w-3 h-3" />
            <span>Coach</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_420px]">
        {/* LEFT: FULL CHART + DRAWING TOOLS + PAPER ORDER DOCK */}
        <div
          className={`min-h-0 flex-col p-3 gap-3 overflow-y-auto ${
            mobileFocus === "chart" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Watchlist + Symbol Search Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {TERMINAL_WATCHLIST.map((asset) => {
                const active = selectedAsset.coinId === asset.coinId;
                return (
                  <button
                    key={asset.coinId}
                    type="button"
                    onClick={() => setSelectedAsset(asset)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-[#F4F4F5] text-black font-semibold"
                        : "bg-[#0B0B0E] border border-white/[0.08] text-[#A1A1AA] hover:text-white"
                    }`}
                  >
                    {asset.symbol}
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={handleSearchToken}
              className="flex items-center gap-1.5 w-full sm:w-auto"
            >
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Ticker or Solana mint..."
                className="flex-1 sm:w-44 min-h-[34px] px-3 rounded-lg bg-[#0B0B0E] border border-white/[0.1] text-xs text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35"
              />
              <button
                type="submit"
                disabled={searching || !searchInput.trim()}
                className="min-h-[34px] px-3 rounded-lg bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Load</span>
              </button>
            </form>
          </div>

          {/* Full TradingView-style Chart + Drawing Tools */}
          <div className="flex-1 min-h-[340px]">
            <TradingChartCanvas
              coinId={selectedAsset.coinId}
              symbol={selectedAsset.symbol}
              name={selectedAsset.name}
              candles={candles}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              loading={chartLoading}
              error={chartError}
              entryPrice={openPos?.avg_entry_price ?? null}
              sourceLabel={chartSource}
              onDrawingsSummaryChange={setDrawingsSummary}
            />
          </div>

          {/* Bottom Paper Trading & Positions Dock */}
          <div className="shrink-0 rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black border border-white/[0.08]">
                {(
                  [
                    { id: "order", label: "Paper Order" },
                    {
                      id: "positions",
                      label: `Positions (${portfolioSnap?.positions.length ?? 0})`,
                    },
                    { id: "research", label: "DEX Scan" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDockTab(t.id)}
                    className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap ${
                      dockTab === t.id
                        ? "bg-[#F4F4F5] text-black font-semibold"
                        : "text-[#8E8E98] hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs tabular-nums">
                <span className="text-[#8E8E98]">
                  Cash{" "}
                  <strong className="text-white">
                    ${currentCash.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={handleAskHenzyAboutChart}
                  className="min-h-[32px] px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Ask Henzy About Setup</span>
                </button>
              </div>
            </div>

            {dockTab === "order" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  {/* Venue + Side */}
                  <div className="md:col-span-4 flex items-center gap-2">
                    <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-black border border-white/[0.08]">
                      <button
                        type="button"
                        disabled={
                          !selectedAsset.alpacaPair &&
                          Boolean(selectedAsset.isMeme)
                        }
                        onClick={() => {
                          setVenue("alpaca");
                          setMandateResult(null);
                        }}
                        className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap disabled:opacity-35 ${
                          venue === "alpaca"
                            ? "bg-white/[0.14] text-white font-semibold"
                            : "text-[#71717A]"
                        }`}
                      >
                        Alpaca
                      </button>
                      <button
                        type="button"
                        disabled={!selectedAsset.mint}
                        onClick={() => {
                          setVenue("jupiter");
                          setMandateResult(null);
                        }}
                        className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap disabled:opacity-35 ${
                          venue === "jupiter"
                            ? "bg-white/[0.14] text-white font-semibold"
                            : "text-[#71717A]"
                        }`}
                      >
                        Jupiter
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg bg-black border border-white/[0.08] flex-1">
                      {(["buy", "sell"] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setSide(s);
                            setMandateResult(null);
                          }}
                          className={`min-h-[34px] rounded-md text-[11px] font-semibold uppercase ${
                            side === s
                              ? s === "buy"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-red-500/20 text-red-300"
                              : "text-[#71717A]"
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* USD Amount + Presets */}
                  <div className="md:col-span-4">
                    <div className="flex items-center justify-between text-[11px] text-[#71717A] mb-1 tabular-nums">
                      <span>
                        Est.{" "}
                        {venue === "jupiter" && jupQuote
                          ? `${jupQuote.outAmountUi.toFixed(3)} ${selectedAsset.symbol}`
                          : estUnits > 0
                            ? `${estUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                            : "—"}
                      </span>
                      <div className="flex items-center gap-2">
                        {[10, 25, 50].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              setAmountUsd(
                                Math.max(10, Math.floor((currentCash * pct) / 100))
                              );
                              setMandateResult(null);
                              setJupQuote(null);
                            }}
                            className="text-[#A1A1AA] hover:text-white"
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={5}
                      step={25}
                      value={amountUsd}
                      onChange={(e) => {
                        setAmountUsd(Number(e.target.value));
                        setMandateResult(null);
                        setJupQuote(null);
                      }}
                      className="w-full min-h-[38px] px-3 rounded-lg bg-black border border-white/[0.1] text-xs font-medium text-white tabular-nums focus:outline-none focus:border-white/35"
                    />
                  </div>

                  {/* Action Button */}
                  <div className="md:col-span-4">
                    {mandateResult?.pass ? (
                      <button
                        type="button"
                        onClick={handleConfirmPaperOrder}
                        disabled={executing}
                        className="w-full min-h-[38px] px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        {executing && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>
                          Confirm Paper {side.toUpperCase()} {selectedAsset.symbol}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleCheckAndStage}
                        disabled={checking || amountUsd <= 0}
                        className="w-full min-h-[38px] px-4 rounded-lg bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                      >
                        {checking && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>
                          {venue === "jupiter"
                            ? "Quote & Check Mandate"
                            : "Check Mandate & Stage"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {mandateResult && (
                  <div
                    className={`rounded-xl px-3 py-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      mandateResult.pass
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                        : "bg-red-500/10 border-red-500/30 text-red-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {mandateResult.pass
                          ? mandateResult.math_summary
                          : mandateResult.violations
                              .map((v) => v.detail)
                              .join(" ")}
                      </span>
                    </div>
                    {!mandateResult.pass &&
                      mandateResult.suggested_amount_usd > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setAmountUsd(mandateResult.suggested_amount_usd);
                            setMandateResult(null);
                          }}
                          className="px-2.5 py-1 rounded-md bg-white/[0.1] hover:bg-white/[0.16] text-white text-[11px] font-medium whitespace-nowrap"
                        >
                          Resize to ${mandateResult.suggested_amount_usd}
                        </button>
                      )}
                  </div>
                )}

                {orderNotice && (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300">
                    {orderNotice}
                  </div>
                )}
                {orderError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300">
                    {orderError}
                  </div>
                )}
              </div>
            )}

            {dockTab === "positions" && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {!portfolioSnap || portfolioSnap.positions.length === 0 ? (
                  <div className="text-xs text-[#71717A] py-2">
                    No open paper positions yet. Check mandate and place a paper trade above.
                  </div>
                ) : (
                  portfolioSnap.positions.map((pos) => (
                    <button
                      key={pos.coin_id}
                      type="button"
                      onClick={() => {
                        const match = TERMINAL_WATCHLIST.find(
                          (a) => a.coinId === pos.coin_id
                        );
                        setSelectedAsset(
                          match ?? {
                            symbol: pos.symbol,
                            name: pos.symbol,
                            coinId: pos.coin_id,
                          }
                        );
                      }}
                      className="w-full rounded-xl bg-black border border-white/[0.06] hover:border-white/20 px-3 py-2 flex items-center justify-between text-xs tabular-nums transition-colors"
                    >
                      <div className="text-left">
                        <span className="font-semibold text-white">
                          {pos.symbol}
                        </span>{" "}
                        <span className="text-[#71717A]">
                          {pos.qty.toLocaleString(undefined, {
                            maximumFractionDigits: 4,
                          })}{" "}
                          @ {formatPriceUsd(pos.avg_entry_price)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-white">
                          ${pos.amount_usd.toFixed(0)}
                        </span>
                        <span
                          className={
                            pos.unrealized_pnl_pct >= 0
                              ? "text-emerald-400 font-medium"
                              : "text-red-400 font-medium"
                          }
                        >
                          {pos.unrealized_pnl_pct >= 0 ? "+" : ""}
                          {pos.unrealized_pnl_pct.toFixed(2)}%
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {dockTab === "research" && (
              <div className="text-xs">
                {!selectedAsset.mint ? (
                  <div className="text-[#8E8E98] py-1">
                    Select a Solana meme token (BONK, WIF, POPCAT, PENGU, FARTCOIN) or load a mint address for live DexScreener + Jupiter impact research.
                  </div>
                ) : memeLoading ? (
                  <div className="flex items-center gap-2 text-[#8E8E98] py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                    <span>Scanning DexScreener &amp; Jupiter...</span>
                  </div>
                ) : memeError ? (
                  <div className="text-red-300">{memeError}</div>
                ) : (
                  memeReport && (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4 tabular-nums">
                        <span>
                          Liq:{" "}
                          <strong className="text-white">
                            {formatCompactUsd(memeReport.liquidityUsd)}
                          </strong>
                        </span>
                        <span>
                          24h Vol:{" "}
                          <strong className="text-white">
                            {formatCompactUsd(memeReport.volume24hUsd)}
                          </strong>
                        </span>
                        <span>
                          1h Flow:{" "}
                          <strong className="text-white">
                            {memeReport.txns1h.buys}B/{memeReport.txns1h.sells}S
                          </strong>
                        </span>
                        <span>
                          Jup $500:{" "}
                          <strong className="text-white">
                            {memeReport.jupiterImpact500Pct ?? "—"}%
                          </strong>
                        </span>
                      </div>
                      <span
                        className={`font-semibold inline-flex items-center gap-1 ${
                          memeReport.verdict === "CONSIDER_STARTER"
                            ? "text-emerald-400"
                            : "text-amber-300"
                        }`}
                      >
                        {memeReport.verdict === "CONSIDER_STARTER" ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        <span>{memeReport.verdictLabel}</span>
                      </span>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: FULL HENZY COACH CHAT */}
        <div
          className={`min-h-0 lg:border-l lg:border-white/[0.08] flex-col ${
            mobileFocus === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          <ChatPanel
            messages={messages}
            streamingText={streamingText}
            toolStatus={toolStatus}
            isSending={isSending}
            onSendMessage={onSendMessage}
            onClearChat={onClearChat}
            onOpenOpportunity={(opp) => {
              const match = TERMINAL_WATCHLIST.find(
                (a) => a.coinId === opp.coinId || a.symbol === opp.symbol
              );
              setSelectedAsset(
                match ?? {
                  symbol: opp.symbol,
                  name: opp.symbol,
                  coinId: opp.coinId,
                }
              );
              setSide(opp.side);
              if (opp.suggestedUsd > 0) setAmountUsd(opp.suggestedUsd);
              setDockTab("order");
              setMobileFocus("chart");
            }}
            onScanOpportunities={onScanNow}
            scanningOpportunities={scanningNow}
          />
        </div>
      </div>
    </div>
  );
}
