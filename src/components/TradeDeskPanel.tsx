import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Maximize2,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  ALPACA_CRYPTO_PAIRS,
  type AlpacaDeskStatus,
  fetchAlpacaStatus,
} from "../services/alpaca";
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
  JupiterQuoteSummary,
  MandateCheckResult,
  MemeResearchReport,
  PortfolioSnapshot,
} from "../types/henzy";
import {
  type ChartTimeframe,
  PriceChart,
} from "./PriceChart";

interface AssetItem {
  symbol: string;
  name: string;
  coinId: string;
  mint?: string;
  alpacaPair?: string;
  isMeme?: boolean;
}

const WATCHLIST_ASSETS: AssetItem[] = [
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

function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function formatPriceUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  return `$${val.toPrecision(4)}`;
}

function buildDexFallbackCandles(report: MemeResearchReport): OhlcCandle[] {
  const now = Date.now();
  const pNow = report.priceUsd;
  if (pNow <= 0) return [];
  const calcPrev = (pct: number) => {
    const factor = 1 + pct / 100;
    return factor > 0.05 ? pNow / factor : pNow;
  };
  const pts = [
    { ts: now - 24 * 3600_000, p: calcPrev(report.priceChange24h), v: report.volume24hUsd * 0.35 },
    { ts: now - 6 * 3600_000, p: calcPrev(report.priceChange6h), v: report.volume24hUsd * 0.25 },
    { ts: now - 1 * 3600_000, p: calcPrev(report.priceChange1h), v: report.volume1hUsd },
    { ts: now - 5 * 60_000, p: calcPrev(report.priceChange5m), v: report.volume1hUsd * 0.2 },
    { ts: now, p: pNow, v: report.volume1hUsd * 0.15 },
  ];
  return pts.map((pt, idx) => {
    const prev = idx > 0 ? pts[idx - 1].p : pt.p;
    return {
      ts: pt.ts,
      open: prev,
      high: Math.max(prev, pt.p) * 1.003,
      low: Math.min(prev, pt.p) * 0.997,
      close: pt.p,
      volume: pt.v,
    };
  });
}

interface TradeDeskPanelProps {
  onTriggerPrompt: (prompt: string) => void;
  onOpenFullChart?: () => void;
}

type DeskSection = "ticket" | "research";
type ExecutionVenue = "alpaca" | "jupiter";

export function TradeDeskPanel({
  onTriggerPrompt,
  onOpenFullChart,
}: TradeDeskPanelProps) {
  const [selectedAsset, setSelectedAsset] = useState<AssetItem>(
    WATCHLIST_ASSETS[0]
  );
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);

  // Chart state
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("7D");
  const [chartCandles, setChartCandles] = useState<OhlcCandle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartSource, setChartSource] = useState("Data by CoinGecko API");
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(0);

  // Portfolio & Desk State
  const [portfolioSnap, setPortfolioSnap] = useState<PortfolioSnapshot | null>(
    null
  );
  const [alpacaStatus, setAlpacaStatus] = useState<AlpacaDeskStatus | null>(
    null
  );
  const [section, setSection] = useState<DeskSection>("ticket");
  const [venue, setVenue] = useState<ExecutionVenue>("alpaca");

  // Unified Order Ticket State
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

  // Meme Research State
  const [memeLoading, setMemeLoading] = useState(false);
  const [memeError, setMemeError] = useState<string | null>(null);
  const [memeReport, setMemeReport] = useState<MemeResearchReport | null>(null);

  const loadPortfolioState = useCallback(() => {
    getLivePaperPortfolio()
      .then(setPortfolioSnap)
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchAlpacaStatus().then(setAlpacaStatus).catch(() => {});
    loadPortfolioState();
    window.addEventListener("henzy-state-updated", loadPortfolioState);
    return () =>
      window.removeEventListener("henzy-state-updated", loadPortfolioState);
  }, [loadPortfolioState]);

  // Auto-select appropriate default venue when switching asset
  useEffect(() => {
    if (selectedAsset.alpacaPair) {
      setVenue("alpaca");
    } else if (selectedAsset.mint) {
      setVenue("jupiter");
    }
    setMandateResult(null);
    setJupQuote(null);
    setOrderNotice(null);
    setOrderError(null);
  }, [selectedAsset]);

  // Load real OHLC chart series when asset or timeframe changes
  useEffect(() => {
    let cancelled = false;

    const loadChart = async () => {
      setChartLoading(true);
      setChartError(null);
      try {
        const days = TIMEFRAME_DAYS[timeframe];
        const res = await fetchHistoricalOhlc(selectedAsset.coinId, days);
        if (cancelled) return;

        setChartCandles(res.candles);
        setChartSource(res.source);
        if (res.candles.length > 0) {
          setLiveSpotPrice(res.candles[res.candles.length - 1].close);
        }
      } catch {
        // Fallback: try DexScreener live Solana curve if asset has mint or is meme
        try {
          const report = await runMemeResearch(
            selectedAsset.mint || selectedAsset.symbol
          );
          if (cancelled) return;
          if (report.found) {
            setMemeReport(report);
            setLiveSpotPrice(report.priceUsd);
            setChartCandles(buildDexFallbackCandles(report));
            setChartSource("DexScreener Solana Pool Curve");
            setChartError(null);
          } else {
            setChartCandles([]);
            setChartError(`No price series available for ${selectedAsset.symbol}.`);
          }
        } catch (err2) {
          if (cancelled) return;
          setChartCandles([]);
          setChartError(
            err2 instanceof Error
              ? err2.message
              : "Temporarily unable to load chart data."
          );
        }
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    };

    void loadChart();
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
        setChartCandles((prev) => {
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
      const report = await runMemeResearch(query);
      setMemeReport(report);
      if (report.found && report.priceUsd > 0) {
        setLiveSpotPrice(report.priceUsd);
      }
    } catch (err) {
      setMemeError(
        err instanceof Error ? err.message : "Failed to research Solana pool."
      );
    } finally {
      setMemeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === "research" && selectedAsset.mint) {
      void handleLoadResearch(selectedAsset.mint || selectedAsset.symbol);
    }
  }, [section, selectedAsset, handleLoadResearch]);

  const handleSearchToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    const presetMatch = WATCHLIST_ASSETS.find(
      (a) =>
        a.symbol.toLowerCase() === q.toLowerCase() ||
        a.coinId.toLowerCase() === q.toLowerCase() ||
        a.mint === q
    );
    if (presetMatch) {
      setSelectedAsset(presetMatch);
      setSearchInput("");
      return;
    }

    setSearching(true);
    setMemeError(null);
    try {
      const report = await runMemeResearch(q);
      if (report.found && report.mint) {
        setMemeReport(report);
        setSelectedAsset({
          symbol: report.symbol,
          name: report.name,
          coinId: normalizeCoinId(report.symbol),
          mint: report.mint,
          isMeme: true,
        });
        setSection("research");
        setSearchInput("");
      } else {
        // Try CoinGecko market match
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
          setSection("research");
        }
      }
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "Token search failed.");
      setSection("research");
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

      const check = await checkMandate(
        selectedAsset.coinId,
        side,
        amountUsd,
        {
          spotPriceOverride: spotOverride,
          symbolOverride: selectedAsset.symbol,
        }
      );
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
          `Filled ${side.toUpperCase()} $${amountUsd} ${selectedAsset.symbol} @ ${formatPriceUsd(res.trade?.exec_price || liveSpotPrice)} via ${venue === "jupiter" ? "Jupiter Sim" : "Alpaca Paper"}.`
        );
        setMandateResult(null);
      }
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  const currentCash = portfolioSnap?.cash ?? loadPortfolio().cash;
  const openPos = portfolioSnap?.positions.find(
    (p) => p.coin_id === selectedAsset.coinId
  );
  const estUnits =
    liveSpotPrice > 0 && amountUsd > 0 ? amountUsd / liveSpotPrice : 0;

  return (
    <div className="space-y-3.5">
      {/* Search + Asset Strip */}
      <div className="space-y-2.5">
        <form onSubmit={handleSearchToken} className="flex items-center gap-2">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Load any ticker or Solana mint (e.g. BONK, SOL, BTC)..."
            className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-[#0B0B0E] border border-white/[0.1] text-xs text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35"
          />
          <button
            type="submit"
            disabled={searching || !searchInput.trim()}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {searching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>Load</span>
          </button>
        </form>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {WATCHLIST_ASSETS.map((asset) => {
              const active = selectedAsset.coinId === asset.coinId;
              return (
                <button
                  key={asset.coinId}
                  type="button"
                  onClick={() => setSelectedAsset(asset)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
          {onOpenFullChart && (
            <button
              type="button"
              onClick={onOpenFullChart}
              title="Open Full TradingView Chart, Drawing Tools & Chat"
              className="min-h-[34px] px-2.5 rounded-lg bg-[#0B0B0E] hover:bg-white/[0.08] border border-white/[0.12] text-[11px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Full Chart</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Interactive Chart */}
      <PriceChart
        coinId={selectedAsset.coinId}
        symbol={selectedAsset.symbol}
        name={selectedAsset.name}
        candles={chartCandles}
        points={[]}
        timeframe={timeframe}
        onTimeframeChange={setTimeframe}
        loading={chartLoading}
        error={chartError}
        entryPrice={openPos?.avg_entry_price ?? null}
        sourceLabel={chartSource}
      />

      {/* Open Position Context Bar if holding */}
      {openPos && (
        <div className="rounded-xl bg-[#0B0B0E] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between text-xs tabular-nums">
          <div className="text-[#8E8E98]">
            Paper Pos:{" "}
            <span className="text-white font-medium">
              {openPos.qty.toLocaleString(undefined, {
                maximumFractionDigits: 4,
              })}{" "}
              {openPos.symbol}
            </span>{" "}
            · Avg {formatPriceUsd(openPos.avg_entry_price)}
          </div>
          <span
            className={
              openPos.unrealized_pnl_pct >= 0
                ? "text-emerald-400 font-semibold"
                : "text-red-400 font-semibold"
            }
          >
            {openPos.unrealized_pnl_pct >= 0 ? "+" : ""}
            {openPos.unrealized_pnl_pct.toFixed(2)}%
          </span>
        </div>
      )}

      {/* Section Switcher: Order Ticket vs Meme Research */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0B0B0E] border border-white/[0.08]">
        <button
          type="button"
          onClick={() => setSection("ticket")}
          className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            section === "ticket"
              ? "bg-[#F4F4F5] text-black font-semibold"
              : "text-[#8E8E98] hover:text-white"
          }`}
        >
          Order Ticket
        </button>
        <button
          type="button"
          onClick={() => setSection("research")}
          className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
            section === "research"
              ? "bg-[#F4F4F5] text-black font-semibold"
              : "text-[#8E8E98] hover:text-white"
          }`}
        >
          DEX &amp; Meme Scan
        </button>
      </div>

      {/* ORDER TICKET */}
      {section === "ticket" && (
        <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3.5">
          {/* Venue + Side Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-black border border-white/[0.08]">
              <button
                type="button"
                disabled={!selectedAsset.alpacaPair && Boolean(selectedAsset.isMeme)}
                onClick={() => {
                  setVenue("alpaca");
                  setMandateResult(null);
                }}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap disabled:opacity-35 ${
                  venue === "alpaca"
                    ? "bg-white/[0.14] text-white font-semibold"
                    : "text-[#71717A] hover:text-white"
                }`}
              >
                Alpaca Paper
              </button>
              <button
                type="button"
                disabled={!selectedAsset.mint}
                onClick={() => {
                  setVenue("jupiter");
                  setMandateResult(null);
                }}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap disabled:opacity-35 ${
                  venue === "jupiter"
                    ? "bg-white/[0.14] text-white font-semibold"
                    : "text-[#71717A] hover:text-white"
                }`}
              >
                Jupiter Sim
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black border border-white/[0.08]">
              {(["buy", "sell"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setSide(s);
                    setMandateResult(null);
                  }}
                  className={`min-h-[30px] px-3 rounded-lg text-[11px] font-semibold uppercase ${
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

          {venue === "alpaca" && alpacaStatus && (
            <div className="text-[11px] text-[#71717A]">
              {alpacaStatus.note}
            </div>
          )}

          {/* Amount Input + % Cash Presets */}
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#8E8E98] mb-1.5 tabular-nums">
              <span>Size (USD) · Cash ${currentCash.toFixed(0)}</span>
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
                    className="text-[11px] text-[#A1A1AA] hover:text-white font-medium"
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
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-black border border-white/[0.1] text-sm font-medium text-white tabular-nums focus:outline-none focus:border-white/35"
            />
          </div>

          {/* Order Math Preview */}
          <div className="rounded-xl bg-black border border-white/[0.06] p-3 space-y-1.5 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#71717A]">Est. Quantity</span>
              <span className="text-white font-medium">
                {venue === "jupiter" && jupQuote
                  ? `${jupQuote.outAmountUi.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                  : estUnits > 0
                    ? `${estUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                    : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#71717A]">Fee + Est. Slippage</span>
              <span className="text-[#D4D4D8]">
                0.1% +{" "}
                {venue === "jupiter" && jupQuote
                  ? `${jupQuote.priceImpactPct}% Jupiter`
                  : "0.1% Spot"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckAndStage}
            disabled={checking || amountUsd <= 0}
            className="w-full min-h-[44px] rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-40 whitespace-nowrap"
          >
            {checking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {venue === "jupiter"
                ? "Quote Jupiter & Check Mandate"
                : "Verify Mandate & Stage Order"}
            </span>
          </button>

          {mandateResult && (
            <div
              className={`rounded-xl p-3 border text-xs space-y-2.5 ${
                mandateResult.pass
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                  : "bg-red-500/10 border-red-500/30 text-red-200"
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {mandateResult.pass
                    ? "Mandate Approved"
                    : "Blocked by Mandate"}
                </span>
              </div>
              <p className="leading-relaxed">
                {mandateResult.pass
                  ? mandateResult.math_summary
                  : mandateResult.violations.map((v) => v.detail).join(" ")}
              </p>

              {mandateResult.pass ? (
                <button
                  type="button"
                  onClick={handleConfirmPaperOrder}
                  disabled={executing}
                  className="w-full min-h-[42px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-semibold flex items-center justify-center gap-2"
                >
                  {executing && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    Confirm Paper {side.toUpperCase()} ({selectedAsset.symbol})
                  </span>
                </button>
              ) : (
                mandateResult.suggested_amount_usd > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmountUsd(mandateResult.suggested_amount_usd);
                      setMandateResult(null);
                    }}
                    className="w-full min-h-[38px] rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-white text-xs font-medium"
                  >
                    Resize to ${mandateResult.suggested_amount_usd}
                  </button>
                )
              )}
            </div>
          )}

          {orderNotice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">
              {orderNotice}
            </div>
          )}

          {orderError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-300">
              {orderError}
            </div>
          )}
        </div>
      )}

      {/* DEX & MEME RESEARCH */}
      {section === "research" && (
        <div className="space-y-3">
          {!selectedAsset.mint ? (
            <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-2.5 text-xs">
              <div className="font-semibold text-white">
                {selectedAsset.symbol} is a major spot asset
              </div>
              <p className="text-[#8E8E98] leading-relaxed">
                DexScreener &amp; Jupiter deep meme research applies to Solana tokens (e.g. BONK, WIF, POPCAT, PENGU, FARTCOIN, or any Solana mint). Select a meme above or ask Henzy for a CoinGecko + 7D momentum backtest.
              </p>
              <button
                type="button"
                onClick={() =>
                  onTriggerPrompt(
                    `Run a 60-day backtest on ${selectedAsset.coinId} and check my mandate before buying.`
                  )
                }
                className="w-full min-h-[42px] rounded-xl bg-[#F4F4F5] hover:bg-white text-black font-semibold"
              >
                Ask Henzy to Backtest {selectedAsset.symbol}
              </button>
            </div>
          ) : memeLoading ? (
            <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-6 flex items-center justify-center gap-2 text-xs text-[#8E8E98]">
              <Loader2 className="w-4 h-4 animate-spin text-white" />
              <span>Scanning DexScreener &amp; Jupiter liquidity...</span>
            </div>
          ) : memeError ? (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-300">
              {memeError}
            </div>
          ) : (
            memeReport && (
              <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      {memeReport.symbol}{" "}
                      <span className="text-[#71717A] font-normal">
                        · {memeReport.dexId}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#71717A]">
                      Pool age:{" "}
                      {memeReport.pairAgeHours !== null
                        ? `${Math.round(memeReport.pairAgeHours)}h`
                        : "Unknown"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleLoadResearch(
                        selectedAsset.mint || selectedAsset.symbol
                      )
                    }
                    className="min-h-[32px] px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11px] text-white"
                  >
                    Refresh
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div className="rounded-xl bg-black border border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-[#71717A] block">
                      Liquidity
                    </span>
                    <span className="font-semibold text-white">
                      {formatCompactUsd(memeReport.liquidityUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black border border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-[#71717A] block">
                      24h Volume
                    </span>
                    <span className="font-semibold text-white">
                      {formatCompactUsd(memeReport.volume24hUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black border border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-[#71717A] block">
                      FDV
                    </span>
                    <span className="font-semibold text-white">
                      {formatCompactUsd(memeReport.fdvUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black border border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-[#71717A] block">
                      Jupiter $500 / $2.5K
                    </span>
                    <span className="font-semibold text-white">
                      {memeReport.jupiterImpact500Pct ?? "—"}% /{" "}
                      {memeReport.jupiterImpact2500Pct ?? "—"}%
                    </span>
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-[11px] text-[#8E8E98] tabular-nums">
                    <span>1h Buy vs Sell Flow</span>
                    <span>
                      {memeReport.txns1h.buys}B / {memeReport.txns1h.sells}S (
                      {Math.round(memeReport.buyPressureRatio1h * 100)}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-red-500/35 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400"
                      style={{
                        width: `${Math.round(memeReport.buyPressureRatio1h * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                <div
                  className={`rounded-xl p-3 border text-xs space-y-1.5 ${
                    memeReport.verdict === "CONSIDER_STARTER"
                      ? "bg-emerald-500/10 border-emerald-500/30"
                      : memeReport.verdict === "WAIT_FOR_PULLBACK"
                        ? "bg-amber-500/10 border-amber-500/30"
                        : "bg-red-500/10 border-red-500/30"
                  }`}
                >
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    {memeReport.verdict === "CONSIDER_STARTER" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                    )}
                    <span>{memeReport.verdictLabel}</span>
                  </div>
                  <p className="text-[#E4E4E7] leading-relaxed">
                    <strong className="text-white">When to buy: </strong>
                    {memeReport.whenToBuy}
                  </p>
                </div>

                <p className="text-[11px] text-[#8E8E98] leading-relaxed">
                  {memeReport.mandateFitNote}
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVenue("jupiter");
                      setSection("ticket");
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold whitespace-nowrap"
                  >
                    Stage on Ticket
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onTriggerPrompt(
                        `Analyze ${memeReport.symbol} (${memeReport.mint}) and check my mandate for a small starter vs waiting.`
                      )
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white whitespace-nowrap"
                  >
                    Ask Coach
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
