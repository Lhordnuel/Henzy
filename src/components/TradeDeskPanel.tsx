import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type OhlcCandle,
  fetchCoinMarketData,
  fetchHistoricalOhlc,
  fetchSolanaTokenPriceByMint,
  normalizeCoinId,
  resolveCoinGeckoToken,
} from "../services/coingecko";
import {
  SOLANA_MEME_AND_CORE_TOKENS,
  type SolanaTokenSpec,
  fetchJupiterSwapQuote,
} from "../services/jupiter";
import {
  runMemeResearch,
  runPreSwapSafetyCheck,
} from "../services/memeResearch";
import {
  checkMandate,
  getLivePaperPortfolio,
  placePaperTrade,
} from "../services/portfolio";
import { loadOnboarding, loadPortfolio } from "../services/storage";
import type {
  JupiterQuoteSummary,
  MandateCheckResult,
  MemeResearchReport,
  PortfolioSnapshot,
  SolanaLaunchItem,
  SolanaPreSwapSafety,
  SolanaRadarItem,
  TradingMarketFocus,
} from "../types/henzy";
import { NewLaunchesFeed } from "./NewLaunchesFeed";
import { type ChartTimeframe, PriceChart } from "./PriceChart";
import { RugAnalyzerPanel } from "./RugAnalyzerPanel";
import { SolanaRadar } from "./SolanaRadar";

interface AssetItem {
  symbol: string;
  name: string;
  coinId: string;
  mint?: string;
  isMeme?: boolean;
}

const SPOT_ASSETS: AssetItem[] = [
  {
    symbol: "SOL",
    name: "Solana",
    coinId: "solana",
    mint: "So11111111111111111111111111111111111111112",
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    coinId: "jupiter-exchange-solana",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  },
  {
    symbol: "RAY",
    name: "Raydium",
    coinId: "raydium",
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
  },
  {
    symbol: "PYTH",
    name: "Pyth Network",
    coinId: "pyth-network",
    mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
  },
  {
    symbol: "JTO",
    name: "Jito",
    coinId: "jito-governance-token",
    mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
  },
];

const MEME_ASSETS: AssetItem[] = [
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
    symbol: "FARTCOIN",
    name: "Fartcoin",
    coinId: "fartcoin",
    mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    isMeme: true,
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    coinId: "jupiter-exchange-solana",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    isMeme: true,
  },
];

const TIMEFRAME_DAYS: Record<ChartTimeframe, number> = {
  "24H": 1,
  "7D": 7,
  "30D": 30,
  "90D": 90,
  "1Y": 365,
  "5Y": 1825,
  ALL: 9999,
};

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
  scanMintRequest?: string | null;
  onScanMintConsumed?: () => void;
}

type DeskSection = "rug" | "launches" | "ticket" | "radar";
type MarketSubMode = "spot" | "memes";

function resolveSubModeFromFocus(focus: TradingMarketFocus): MarketSubMode {
  if (focus === "meme") return "memes";
  return "spot";
}

export function TradeDeskPanel({
  onTriggerPrompt,
  onOpenFullChart,
  scanMintRequest,
  onScanMintConsumed,
}: TradeDeskPanelProps) {
  const [tradingFocus, setTradingFocus] = useState<TradingMarketFocus>(
    () => loadOnboarding().tradingFocus
  );
  const [subMode, setSubMode] = useState<MarketSubMode>(() =>
    resolveSubModeFromFocus(loadOnboarding().tradingFocus)
  );

  const activeWatchlist = useMemo(
    () => (subMode === "memes" ? MEME_ASSETS : SPOT_ASSETS),
    [subMode]
  );

  const [selectedAsset, setSelectedAsset] = useState<AssetItem>(
    () => activeWatchlist[0]
  );
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);

  // Chart state
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("7D");
  const [chartCandles, setChartCandles] = useState<OhlcCandle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartSource, setChartSource] = useState("Data by CoinGecko API");
  const [chartRetryKey, setChartRetryKey] = useState(0);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(0);

  // Portfolio & Desk State
  const [portfolioSnap, setPortfolioSnap] = useState<PortfolioSnapshot | null>(
    null
  );
  const [section, setSection] = useState<DeskSection>("rug");
  const [activeScanMint, setActiveScanMint] = useState<string | null>(null);

  // Paper Order Ticket State
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amountUsd, setAmountUsd] = useState<number>(100);
  const [checking, setChecking] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [jupQuote, setJupQuote] = useState<JupiterQuoteSummary | null>(null);
  const [safetyCheck, setSafetyCheck] = useState<SolanaPreSwapSafety | null>(
    null
  );
  const [mandateResult, setMandateResult] = useState<MandateCheckResult | null>(
    null
  );
  const [orderNotice, setOrderNotice] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [memeError, setMemeError] = useState<string | null>(null);

  const loadPortfolioState = useCallback(() => {
    getLivePaperPortfolio()
      .then(setPortfolioSnap)
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadPortfolioState();
    const onState = () => {
      loadPortfolioState();
      const nextFocus = loadOnboarding().tradingFocus;
      setTradingFocus(nextFocus);
      if (nextFocus !== "all") {
        setSubMode(resolveSubModeFromFocus(nextFocus));
      }
    };
    window.addEventListener("henzy-state-updated", onState);
    return () => window.removeEventListener("henzy-state-updated", onState);
  }, [loadPortfolioState]);

  useEffect(() => {
    if (scanMintRequest) {
      setActiveScanMint(scanMintRequest);
      setSection("rug");
      onScanMintConsumed?.();
    }
  }, [scanMintRequest, onScanMintConsumed]);

  useEffect(() => {
    setMandateResult(null);
    setJupQuote(null);
    setSafetyCheck(null);
    setOrderNotice(null);
    setOrderError(null);
    setLiveSpotPrice(0);
  }, [selectedAsset, subMode]);

  // Load real OHLC chart series when asset or timeframe changes
  useEffect(() => {
    let cancelled = false;

    const loadChart = async () => {
      setChartLoading(true);
      setChartError(null);
      try {
        const days = TIMEFRAME_DAYS[timeframe];
        const res = await fetchHistoricalOhlc(selectedAsset.coinId, days, {
          symbol: selectedAsset.symbol,
          mint: selectedAsset.mint,
        });
        if (cancelled) return;

        setChartCandles(res.candles);
        setChartSource(res.source);
        if (res.candles.length > 0) {
          const lastClose = res.candles[res.candles.length - 1].close;
          setLiveSpotPrice((prev) => (prev > 0 ? prev : lastClose));
        }
      } catch {
        if (selectedAsset.mint || selectedAsset.isMeme) {
          try {
            const report = await runMemeResearch(
              selectedAsset.mint || selectedAsset.symbol
            );
            if (cancelled) return;
            if (report.found) {
              setLiveSpotPrice(report.priceUsd);
              setChartCandles(buildDexFallbackCandles(report));
              setChartSource("DexScreener Solana Pool Curve");
              setChartError(null);
              return;
            }
          } catch {
            // handled below
          }
        }
        if (cancelled) return;
        setChartError(`Temporarily unable to refresh ${selectedAsset.symbol} candles.`);
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    };

    void loadChart();
    return () => {
      cancelled = true;
    };
  }, [selectedAsset, timeframe, chartRetryKey]);

  // Immediate + 25s live spot tick update on latest candle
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
    void tickSpot();
    const timer = window.setInterval(tickSpot, 25_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedAsset]);

  const handleSelectRadarToken = useCallback(
    (item: SolanaRadarItem, runSafety = false) => {
      const isMemeCat = item.category === "meme" || item.isTrending;
      setSelectedAsset({
        symbol: item.symbol,
        name: item.name,
        coinId: item.id,
        mint: item.mint,
        isMeme: isMemeCat,
      });
      if (item.priceUsd > 0) {
        setLiveSpotPrice(item.priceUsd);
      }
      if (runSafety && item.mint) {
        setActiveScanMint(item.mint);
        setSection("rug");
      } else {
        setSection("ticket");
      }
    },
    []
  );

  const handleSelectLaunchChart = useCallback((item: SolanaLaunchItem) => {
    setSelectedAsset({
      symbol: item.symbol,
      name: item.name,
      coinId: normalizeCoinId(item.symbol),
      mint: item.mint,
      isMeme: true,
    });
    if (item.priceUsd > 0) {
      setLiveSpotPrice(item.priceUsd);
    }
    setSection("ticket");
  }, []);

  const handleSearchToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    const presetMatch = activeWatchlist.find(
      (a) =>
        a.symbol.toLowerCase() === q.toLowerCase() ||
        a.coinId.toLowerCase() === q.toLowerCase() ||
        a.mint === q
    );
    if (presetMatch) {
      setSelectedAsset(presetMatch);
      setSearchInput("");
      if (q.length > 20) {
        setActiveScanMint(q);
        setSection("rug");
      }
      return;
    }

    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
      setActiveScanMint(q);
      setSection("rug");
    }

    setSearching(true);
    setMemeError(null);
    try {
      if (subMode === "memes" || q.length > 20) {
        const report = await runMemeResearch(q);
        if (report.found && report.mint) {
          setSelectedAsset({
            symbol: report.symbol,
            name: report.name,
            coinId: normalizeCoinId(report.symbol),
            mint: report.mint,
            isMeme: true,
          });
          setSearchInput("");
          return;
        }
      }

      const cgId = normalizeCoinId(q);
      let cg = await fetchCoinMarketData([cgId]).catch(() => ({
        coins: [],
      }));
      if (cg.coins.length === 0) {
        const resolved = await resolveCoinGeckoToken(q);
        if (resolved) {
          cg = await fetchCoinMarketData([resolved.id]).catch(() => ({
            coins: [],
          }));
          if (cg.coins.length === 0 && resolved.mint) {
            const mintPrice = await fetchSolanaTokenPriceByMint(resolved.mint);
            if (mintPrice && mintPrice.price > 0) {
              setSelectedAsset({
                symbol: resolved.symbol,
                name: resolved.name,
                coinId: resolved.id,
                mint: resolved.mint,
                isMeme: true,
              });
              setLiveSpotPrice(mintPrice.price);
              setSearchInput("");
              return;
            }
          }
        }
      }
      if (cg.coins.length > 0) {
        const c = cg.coins[0];
        setSelectedAsset({
          symbol: c.symbol,
          name: c.name,
          coinId: c.id,
          isMeme: subMode === "memes",
        });
        setSearchInput("");
      } else {
        setMemeError(`No active token found for "${q}".`);
      }
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "Token search failed.");
    } finally {
      setSearching(false);
    }
  };

  const effectiveVenue =
    subMode === "memes" || Boolean(selectedAsset.mint)
      ? "jupiter_sim"
      : "coingecko_paper";

  const handleCheckAndStage = async () => {
    setChecking(true);
    setOrderError(null);
    setOrderNotice(null);
    try {
      let spotOverride = liveSpotPrice > 0 ? liveSpotPrice : undefined;

      if (effectiveVenue === "jupiter_sim") {
        const usdc = SOLANA_MEME_AND_CORE_TOKENS[0];
        const targetSpec: SolanaTokenSpec = {
          symbol: selectedAsset.symbol,
          name: selectedAsset.name,
          mint: selectedAsset.mint || SOLANA_MEME_AND_CORE_TOKENS[1].mint,
          decimals:
            SOLANA_MEME_AND_CORE_TOKENS.find(
              (t) =>
                t.mint === selectedAsset.mint ||
                t.symbol === selectedAsset.symbol
            )?.decimals ?? 6,
          coinGeckoId: selectedAsset.coinId,
        };
        const [quote, safety] = await Promise.all([
          fetchJupiterSwapQuote({
            inputToken: usdc,
            outputToken: targetSpec,
            inAmountUi: Math.max(1, amountUsd),
            slippageBps: 150,
          }),
          runPreSwapSafetyCheck(
            selectedAsset.mint || selectedAsset.symbol,
            Math.max(10, amountUsd)
          ).catch(() => null),
        ]);
        setJupQuote(quote);
        if (safety) setSafetyCheck(safety);
        if (quote.effectivePriceUsd > 0) {
          spotOverride = quote.effectivePriceUsd;
          setLiveSpotPrice(quote.effectivePriceUsd);
        }
      }

      const check = await checkMandate(selectedAsset.coinId, side, amountUsd, {
        venue: effectiveVenue,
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
      const res = await placePaperTrade(
        selectedAsset.coinId,
        side,
        amountUsd,
        {
          venue: effectiveVenue,
          spotPriceOverride:
            effectiveVenue === "jupiter_sim" && jupQuote?.effectivePriceUsd
              ? jupQuote.effectivePriceUsd
              : liveSpotPrice > 0
                ? liveSpotPrice
                : undefined,
          symbolOverride: selectedAsset.symbol,
          mint: selectedAsset.mint,
          slippagePctOverride:
            effectiveVenue === "jupiter_sim" && jupQuote
              ? Math.max(0.1, jupQuote.priceImpactPct)
              : undefined,
        }
      );

      if (!res.executed) {
        setOrderError(res.error || "Order blocked by mandate guard.");
      } else {
        setOrderNotice(
          `Filled ${side.toUpperCase()} $${amountUsd} ${selectedAsset.symbol} @ ${formatPriceUsd(
            res.trade?.exec_price || liveSpotPrice
          )} via ${effectiveVenue === "jupiter_sim" ? "Jupiter Sim" : "Solana Paper"}.`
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
      {/* Sub-mode switcher ONLY when user trades Full Solana DEX */}
      {tradingFocus === "all" && (
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08]">
          {(
            [
              { id: "memes", label: "Memes & Launches" },
              { id: "spot", label: "Solana Core SPL" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setSubMode(m.id)}
              className={`min-h-[32px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                subMode === m.id
                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                  : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      {/* Search + Asset Strip */}
      <div className="space-y-2.5">
        <form onSubmit={handleSearchToken} className="flex items-center gap-2">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Paste Solana CA mint or ticker (BONK, JUP, WIF)..."
            className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.1] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
          />
          <button
            type="submit"
            disabled={searching || !searchInput.trim()}
            className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {searching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>Load</span>
          </button>
        </form>

        {memeError && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-2.5 text-xs text-red-700 dark:text-red-300">
            {memeError}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {activeWatchlist.map((asset) => {
              const active = selectedAsset.symbol === asset.symbol;
              return (
                <button
                  key={asset.symbol}
                  type="button"
                  onClick={() => setSelectedAsset(asset)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                      : "bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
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
              title="Open Full Chart, Drawing Tools & Chat"
              className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.12] text-[11px] font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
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
        mint={selectedAsset.mint}
        candles={chartCandles}
        points={[]}
        timeframe={timeframe}
        onTimeframeChange={setTimeframe}
        loading={chartLoading}
        error={chartError}
        entryPrice={openPos?.avg_entry_price ?? null}
        sourceLabel={chartSource}
        onRetry={() => setChartRetryKey((k) => k + 1)}
        onOpenFullChart={onOpenFullChart}
      />

      {/* Open Position Context Bar if holding */}
      {openPos && (
        <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums">
          <div className="text-slate-500 dark:text-[#8E8E98] min-w-0">
            <span className="text-slate-900 dark:text-white font-medium">
              {openPos.qty.toLocaleString(undefined, { maximumFractionDigits: 4 })}{" "}
              {openPos.symbol}
            </span>{" "}
            · Avg {formatPriceUsd(openPos.avg_entry_price)}
          </div>
          <span
            className={
              openPos.unrealized_pnl_pct >= 0
                ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                : "text-red-600 dark:text-red-400 font-semibold"
            }
          >
            {openPos.unrealized_pnl_pct >= 0 ? "+" : ""}
            {openPos.unrealized_pnl_pct.toFixed(2)}%
          </span>
        </div>
      )}

      {/* 4-Section Switcher: Rug Scan, New Launches, Paper Swap, Solana Radar */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08]">
        {(
          [
            { id: "rug", label: "Rug Scan" },
            { id: "launches", label: "Launches" },
            { id: "ticket", label: "Paper Swap" },
            { id: "radar", label: "Radar" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
              section === tab.id
                ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: AI RUG & RISK ANALYZER */}
      {section === "rug" && (
        <RugAnalyzerPanel
          initialMint={activeScanMint}
          onConsumeInitialMint={() => setActiveScanMint(null)}
          onStagePaperSwap={({ symbol, name, coinId, mint, priceUsd, suggestedUsd }) => {
            setSelectedAsset({ symbol, name, coinId, mint, isMeme: true });
            if (priceUsd > 0) setLiveSpotPrice(priceUsd);
            setSide("buy");
            setAmountUsd(Math.max(5, suggestedUsd));
            setMandateResult(null);
            setOrderNotice(null);
            setOrderError(null);
            setSection("ticket");
          }}
          onLoadChart={({ symbol, name, coinId, mint, priceUsd }) => {
            setSelectedAsset({ symbol, name, coinId, mint, isMeme: true });
            if (priceUsd && priceUsd > 0) setLiveSpotPrice(priceUsd);
          }}
          onAskHenzy={onTriggerPrompt}
        />
      )}

      {/* SECTION 2: NEW LAUNCHES & BOOSTED RUNNERS */}
      {section === "launches" && (
        <NewLaunchesFeed
          onScanMint={(mint) => {
            setActiveScanMint(mint);
            setSection("rug");
          }}
          onSelectChart={handleSelectLaunchChart}
        />
      )}

      {/* SECTION 3: JUPITER PAPER SWAP TICKET */}
      {section === "ticket" && (
        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-[#D4D4D8] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
              {effectiveVenue === "jupiter_sim"
                ? "Jupiter Solana Paper"
                : "Solana Spot Paper"}
            </span>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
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
                        ? "bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                        : "bg-red-500/15 dark:bg-red-500/20 text-red-700 dark:text-red-300"
                      : "text-slate-500 dark:text-[#71717A]"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {selectedAsset.mint && (
            <button
              type="button"
              onClick={() => {
                setActiveScanMint(selectedAsset.mint!);
                setSection("rug");
              }}
              className="w-full min-h-[34px] px-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-black dark:hover:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] flex items-center justify-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Run Full AI Rug Scan on {selectedAsset.symbol}</span>
            </button>
          )}

          <div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#8E8E98] mb-1.5 tabular-nums">
              <span>Size (USD) · Cash ${currentCash.toFixed(0)}</span>
              <div className="flex items-center gap-2">
                {side === "sell" && openPos && openPos.amount_usd > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmountUsd(Number(openPos.amount_usd.toFixed(2)));
                      setMandateResult(null);
                      setJupQuote(null);
                    }}
                    className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 font-medium"
                  >
                    Max
                  </button>
                )}
                {[5, 10, 25].map((pct) => (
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
                    className="text-[11px] text-slate-500 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white font-medium"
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
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
            />
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-3 space-y-1.5 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-[#71717A]">
                Est. Quantity
              </span>
              <span className="text-slate-900 dark:text-white font-medium">
                {effectiveVenue === "jupiter_sim" && jupQuote
                  ? `${jupQuote.outAmountUi.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                  : estUnits > 0
                    ? `${estUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                    : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-[#71717A]">
                Fee + Est. Slippage
              </span>
              <span className="text-slate-700 dark:text-[#D4D4D8]">
                0.1% +{" "}
                {jupQuote
                  ? `${jupQuote.priceImpactPct}% Jupiter`
                  : "0.1% Spot"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckAndStage}
            disabled={checking || amountUsd <= 0}
            className="w-full min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-40 whitespace-nowrap"
          >
            {checking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {effectiveVenue === "jupiter_sim"
                ? "Safety Check, Jupiter Quote & Mandate"
                : "Verify Mandate & Stage Order"}
            </span>
          </button>

          {safetyCheck && (
            <div
              className={`rounded-xl p-3 border text-xs space-y-2 ${
                safetyCheck.verdict === "SAFE"
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-900 dark:text-emerald-100"
                  : safetyCheck.verdict === "CAUTION"
                    ? "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-100"
                    : "bg-red-500/10 border-red-500/30 text-red-900 dark:text-red-200"
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                {safetyCheck.verdict === "SAFE" ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : safetyCheck.verdict === "CAUTION" ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                )}
                <span>Pre-Swap Safety · {safetyCheck.verdictLabel}</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {safetyCheck.checks.map((chk) => (
                  <div
                    key={chk.label}
                    className="rounded-lg bg-white/80 dark:bg-black/50 border border-slate-200/80 dark:border-white/[0.06] px-2 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">
                        {chk.label}
                      </span>
                      <span
                        className={
                          chk.status === "pass"
                            ? "text-emerald-600 dark:text-emerald-400 font-semibold uppercase text-[10px]"
                            : chk.status === "warn"
                              ? "text-amber-600 dark:text-amber-300 font-semibold uppercase text-[10px]"
                              : "text-red-600 dark:text-red-400 font-semibold uppercase text-[10px]"
                        }
                      >
                        {chk.status}
                      </span>
                    </div>
                    <div className="text-slate-800 dark:text-[#E4E4E7] truncate mt-0.5">
                      {chk.detail}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {mandateResult && (
            <div
              className={`rounded-xl p-3 border text-xs space-y-2.5 ${
                mandateResult.pass
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
                  : "bg-red-500/10 border-red-500/30 text-red-900 dark:text-red-200"
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {mandateResult.pass
                    ? "Mandate Approved (Paper Only)"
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
                  className="w-full min-h-[42px] rounded-xl bg-emerald-500 hover:bg-emerald-400 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2"
                >
                  {executing && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {effectiveVenue === "jupiter_sim"
                      ? `Confirm Paper Swap (${selectedAsset.symbol})`
                      : `Confirm Paper ${side.toUpperCase()} (${selectedAsset.symbol})`}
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
                    className="w-full min-h-[38px] rounded-xl bg-slate-900/10 hover:bg-slate-900/15 dark:bg-white/[0.1] dark:hover:bg-white/[0.16] text-slate-900 dark:text-white text-xs font-medium"
                  >
                    Resize to ${mandateResult.suggested_amount_usd}
                  </button>
                )
              )}
            </div>
          )}

          {orderNotice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-800 dark:text-emerald-300">
              {orderNotice}
            </div>
          )}

          {orderError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-700 dark:text-red-300">
              {orderError}
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: SOLANA TRENDING RADAR */}
      {section === "radar" && (
        <SolanaRadar
          onSelectToken={(item) => handleSelectRadarToken(item, false)}
          onSafetyCheckToken={(item) => handleSelectRadarToken(item, true)}
        />
      )}
    </div>
  );
}
