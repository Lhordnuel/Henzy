import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ALPACA_CRYPTO_PAIRS } from "../services/alpaca";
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
import { PERP_CONTRACTS, fetchPerpMarkets } from "../services/perps";
import {
  checkMandate,
  getLivePaperPortfolio,
  placePaperTrade,
} from "../services/portfolio";
import { loadOnboarding, loadPortfolio } from "../services/storage";
import type {
  ChatMessage,
  JupiterQuoteSummary,
  MandateCheckResult,
  MemeResearchReport,
  PerpMarketItem,
  PortfolioSnapshot,
  ProactiveOpportunityMeta,
  SolanaPreSwapSafety,
  SolanaRadarItem,
  TradingMarketFocus,
} from "../types/henzy";
import { ChatPanel } from "./ChatPanel";
import type { ChartTimeframe } from "./PriceChart";
import { SolanaRadar } from "./SolanaRadar";
import { TradingChartCanvas } from "./TradingChartCanvas";

export interface WatchlistAsset {
  symbol: string;
  name: string;
  coinId: string;
  mint?: string;
  alpacaPair?: string;
  isMeme?: boolean;
  isPerp?: boolean;
  baseAsset?: string;
}

const SPOT_TERMINAL_WATCHLIST: WatchlistAsset[] = [
  {
    symbol: "SOL",
    name: "Solana",
    coinId: "solana",
    mint: "So11111111111111111111111111111111111111112",
    alpacaPair: "SOL/USD",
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
  { symbol: "BTC", name: "Bitcoin", coinId: "bitcoin", alpacaPair: "BTC/USD" },
  { symbol: "ETH", name: "Ethereum", coinId: "ethereum", alpacaPair: "ETH/USD" },
];

const MEME_TERMINAL_WATCHLIST: WatchlistAsset[] = [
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

const PERP_TERMINAL_WATCHLIST: WatchlistAsset[] = PERP_CONTRACTS.map((c) => ({
  symbol: c.perpSymbol,
  name: c.name,
  coinId: c.coinId,
  baseAsset: c.baseSymbol,
  isPerp: true,
}));

export const TERMINAL_WATCHLIST: WatchlistAsset[] = [
  ...SPOT_TERMINAL_WATCHLIST,
  ...MEME_TERMINAL_WATCHLIST.filter((m) => m.symbol !== "JUP"),
  ...PERP_TERMINAL_WATCHLIST,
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

type DockTab = "order" | "positions" | "research" | "radar";
type MarketSubMode = "spot" | "perps" | "memes";

function resolveSubModeFromFocus(focus: TradingMarketFocus): MarketSubMode {
  if (focus === "meme") return "memes";
  if (focus === "perpetual") return "perps";
  return "spot";
}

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
  const [tradingFocus, setTradingFocus] = useState<TradingMarketFocus>(
    () => loadOnboarding().tradingFocus
  );
  const [subMode, setSubMode] = useState<MarketSubMode>(() =>
    resolveSubModeFromFocus(loadOnboarding().tradingFocus)
  );

  const activeWatchlist = useMemo(() => {
    if (subMode === "memes") return MEME_TERMINAL_WATCHLIST;
    if (subMode === "perps") return PERP_TERMINAL_WATCHLIST;
    return SPOT_TERMINAL_WATCHLIST;
  }, [subMode]);

  const [selectedAsset, setSelectedAsset] = useState<WatchlistAsset>(
    () => activeWatchlist[0]
  );
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);

  const [timeframe, setTimeframe] = useState<ChartTimeframe>("7D");
  const [candles, setCandles] = useState<OhlcCandle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartSource, setChartSource] = useState("Data by CoinGecko API");
  const [chartRetryKey, setChartRetryKey] = useState(0);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(0);
  const [drawingsSummary, setDrawingsSummary] = useState("");

  const [portfolioSnap, setPortfolioSnap] = useState<PortfolioSnapshot | null>(
    null
  );
  const [perpMarkets, setPerpMarkets] = useState<PerpMarketItem[]>([]);
  const [dockTab, setDockTab] = useState<DockTab>("order");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [perpDirection, setPerpDirection] = useState<"long" | "short">("long");
  const [perpLeverage, setPerpLeverage] = useState<number>(3);
  const [amountUsd, setAmountUsd] = useState<number>(250);
  const [checking, setChecking] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [closingKey, setClosingKey] = useState<string | null>(null);
  const [jupQuote, setJupQuote] = useState<JupiterQuoteSummary | null>(null);
  const [safetyCheck, setSafetyCheck] = useState<SolanaPreSwapSafety | null>(
    null
  );
  const [mandateResult, setMandateResult] = useState<MandateCheckResult | null>(
    null
  );
  const [orderNotice, setOrderNotice] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);

  const [memeLoading, setMemeLoading] = useState(false);
  const [memeError, setMemeError] = useState<string | null>(null);
  const [memeReport, setMemeReport] = useState<MemeResearchReport | null>(null);

  const [mobileFocus, setMobileFocus] = useState<"chart" | "chat">("chart");

  const refreshPortfolio = useCallback(() => {
    getLivePaperPortfolio()
      .then(setPortfolioSnap)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshPortfolio();
    const onState = () => {
      refreshPortfolio();
      const nextFocus = loadOnboarding().tradingFocus;
      setTradingFocus(nextFocus);
      if (nextFocus !== "all") {
        setSubMode(resolveSubModeFromFocus(nextFocus));
      }
    };
    window.addEventListener("henzy-state-updated", onState);
    return () => window.removeEventListener("henzy-state-updated", onState);
  }, [refreshPortfolio]);

  useEffect(() => {
    if (subMode === "perps" && !selectedAsset.isPerp) {
      setSelectedAsset(PERP_TERMINAL_WATCHLIST[0]);
      if (dockTab === "research") setDockTab("order");
    } else if (subMode === "memes" && !selectedAsset.isMeme) {
      setSelectedAsset(MEME_TERMINAL_WATCHLIST[0]);
    } else if (
      subMode === "spot" &&
      (selectedAsset.isPerp || selectedAsset.isMeme)
    ) {
      setSelectedAsset(SPOT_TERMINAL_WATCHLIST[0]);
      if (dockTab === "research") setDockTab("order");
    }
  }, [subMode, selectedAsset.isPerp, selectedAsset.isMeme, dockTab]);

  // Fetch Hyperliquid perp telemetry when viewing perps
  useEffect(() => {
    if (subMode !== "perps") return;
    let active = true;
    const loadPerps = () => {
      fetchPerpMarkets()
        .then((res) => {
          if (active) setPerpMarkets(res.markets);
        })
        .catch(() => {});
    };
    loadPerps();
    const timer = window.setInterval(loadPerps, 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [subMode]);

  const activePerpMarket = useMemo(
    () =>
      selectedAsset.isPerp
        ? perpMarkets.find(
            (m) =>
              m.coinId === selectedAsset.coinId ||
              m.symbol === selectedAsset.symbol
          ) ?? null
        : null,
    [perpMarkets, selectedAsset]
  );

  const markPriceRef = useRef<number>(0);
  markPriceRef.current = activePerpMarket?.markPrice ?? 0;

  useEffect(() => {
    if (activePerpMarket && activePerpMarket.markPrice > 0) {
      const mp = activePerpMarket.markPrice;
      setLiveSpotPrice(mp);
      setCandles((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = {
          ...last,
          close: mp,
          high: Math.max(last.high, mp),
          low: Math.min(last.low, mp),
        };
        return next;
      });
    }
  }, [activePerpMarket]);

  // Apply proactive opportunity when user clicks "Open Chart & Stage"
  useEffect(() => {
    if (!stagedOpportunity) return;
    const targetMode: MarketSubMode =
      stagedOpportunity.marketKind === "perpetual" ||
      stagedOpportunity.symbol.endsWith("-PERP")
        ? "perps"
        : stagedOpportunity.marketKind === "meme"
          ? "memes"
          : "spot";
    if (tradingFocus === "all") {
      setSubMode(targetMode);
    }
    const pool =
      targetMode === "perps"
        ? PERP_TERMINAL_WATCHLIST
        : targetMode === "memes"
          ? MEME_TERMINAL_WATCHLIST
          : SPOT_TERMINAL_WATCHLIST;
    const match = pool.find(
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
        isPerp: targetMode === "perps",
        isMeme: targetMode === "memes",
      });
    }
    if (targetMode === "perps") {
      setPerpDirection(stagedOpportunity.side === "sell" ? "short" : "long");
      if (stagedOpportunity.leverage) {
        setPerpLeverage(stagedOpportunity.leverage);
      }
    } else {
      setSide(stagedOpportunity.side);
    }
    if (stagedOpportunity.suggestedUsd > 0) {
      setAmountUsd(stagedOpportunity.suggestedUsd);
    }
    setDockTab("order");
    setMandateResult(null);
    setOrderNotice(null);
    setOrderError(null);
    setMobileFocus("chart");
    onConsumeOpportunity?.();
  }, [stagedOpportunity, onConsumeOpportunity, tradingFocus]);

  useEffect(() => {
    setMandateResult(null);
    setJupQuote(null);
    setSafetyCheck(null);
    setOrderNotice(null);
    setOrderError(null);
    setLiveSpotPrice(0);
  }, [selectedAsset, subMode]);

  // Load real OHLC candles
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setChartLoading(true);
      setChartError(null);
      try {
        const res = await fetchHistoricalOhlc(
          selectedAsset.coinId,
          TIMEFRAME_DAYS[timeframe],
          {
            symbol: selectedAsset.baseAsset || selectedAsset.symbol,
            mint: selectedAsset.mint,
          }
        );
        if (cancelled) return;
        setCandles(res.candles);
        setChartSource(
          selectedAsset.isPerp
            ? "CoinGecko OHLC + Jupiter Perps Mark"
            : res.source
        );
        if (res.candles.length > 0 && !markPriceRef.current) {
          const lastClose = res.candles[res.candles.length - 1].close;
          setLiveSpotPrice((prev) => (prev > 0 ? prev : lastClose));
        }
      } catch {
        if (selectedAsset.mint || selectedAsset.isMeme) {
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
    void load();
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
        if (selectedAsset.isPerp) {
          const perpRes = await fetchPerpMarkets();
          const m = perpRes.markets.find(
            (x) =>
              x.coinId === selectedAsset.coinId ||
              x.symbol === selectedAsset.symbol
          );
          if (m && m.markPrice > 0) nextPrice = m.markPrice;
        } else if (selectedAsset.isMeme && selectedAsset.mint) {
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
    void tickSpot();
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
      const [rep, safety] = await Promise.all([
        runMemeResearch(query),
        runPreSwapSafetyCheck(query, Math.max(25, amountUsd)).catch(() => null),
      ]);
      setMemeReport(rep);
      if (safety) setSafetyCheck(safety);
      if (rep.found && rep.priceUsd > 0) setLiveSpotPrice(rep.priceUsd);
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "DEX research failed.");
    } finally {
      setMemeLoading(false);
    }
  }, [amountUsd]);

  useEffect(() => {
    if (dockTab === "research" && (selectedAsset.mint || selectedAsset.isMeme)) {
      void handleLoadResearch(selectedAsset.mint || selectedAsset.symbol);
    }
  }, [dockTab, selectedAsset, handleLoadResearch]);

  const handleSelectRadarToken = useCallback(
    (item: SolanaRadarItem, runSafety = false) => {
      const isMemeCat = item.category === "meme" || item.isTrending;
      if (tradingFocus === "all" && subMode === "perps") {
        setSubMode(isMemeCat ? "memes" : "spot");
      }
      setSelectedAsset({
        symbol: item.symbol,
        name: item.name,
        coinId: item.id,
        mint: item.mint,
        isMeme: isMemeCat,
      });
      if (item.priceUsd > 0) setLiveSpotPrice(item.priceUsd);
      if (runSafety) {
        setDockTab("research");
        void handleLoadResearch(item.mint || item.symbol);
      } else {
        setDockTab("order");
      }
    },
    [handleLoadResearch, subMode, tradingFocus]
  );

  const handleSearchToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    const preset = activeWatchlist.find(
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

    if (subMode === "perps") {
      const perpMatch = PERP_TERMINAL_WATCHLIST.find(
        (a) =>
          a.symbol.toLowerCase() === q.toLowerCase() ||
          a.baseAsset?.toLowerCase() === q.toLowerCase()
      );
      if (perpMatch) {
        setSelectedAsset(perpMatch);
        setSearchInput("");
      } else {
        setOrderError(`No perp contract matching "${q}" on desk.`);
      }
      return;
    }

    setSearching(true);
    setMemeError(null);
    try {
      if (subMode === "memes" || q.length > 20) {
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
        const alpacaMatch = ALPACA_CRYPTO_PAIRS.find((p) => p.coinId === c.id);
        setSelectedAsset({
          symbol: c.symbol,
          name: c.name,
          coinId: c.id,
          alpacaPair: alpacaMatch?.pair,
          isMeme: subMode === "memes",
        });
        setSearchInput("");
      } else {
        setMemeError(`No active token found for "${q}".`);
      }
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const isAlpacaSupported = ALPACA_CRYPTO_PAIRS.some(
    (p) => p.coinId === selectedAsset.coinId
  );
  const effectiveVenue =
    subMode === "perps"
      ? "perp_sim"
      : subMode === "memes" || (Boolean(selectedAsset.mint) && !isAlpacaSupported)
        ? "jupiter_sim"
        : isAlpacaSupported
          ? "alpaca_paper"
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
      } else if (selectedAsset.mint && selectedAsset.symbol !== "SOL") {
        const safety = await runPreSwapSafetyCheck(
          selectedAsset.mint,
          Math.max(10, amountUsd)
        ).catch(() => null);
        if (safety) setSafetyCheck(safety);
      }

      const check = await checkMandate(
        selectedAsset.coinId,
        effectiveVenue === "perp_sim" ? "buy" : side,
        amountUsd,
        {
          venue: effectiveVenue,
          spotPriceOverride: spotOverride,
          symbolOverride: selectedAsset.symbol,
          direction: effectiveVenue === "perp_sim" ? perpDirection : undefined,
          leverage: effectiveVenue === "perp_sim" ? perpLeverage : undefined,
          perpAction: effectiveVenue === "perp_sim" ? "open" : undefined,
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
      const res = await placePaperTrade(
        selectedAsset.coinId,
        effectiveVenue === "perp_sim"
          ? perpDirection === "long"
            ? "buy"
            : "sell"
          : side,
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
          direction: effectiveVenue === "perp_sim" ? perpDirection : undefined,
          leverage: effectiveVenue === "perp_sim" ? perpLeverage : undefined,
          perpAction: effectiveVenue === "perp_sim" ? "open" : undefined,
        }
      );

      if (!res.executed) {
        setOrderError(res.error || "Order blocked by mandate guard.");
      } else {
        setOrderNotice(
          effectiveVenue === "perp_sim"
            ? `Opened ${perpDirection.toUpperCase()} ${perpLeverage}x ${selectedAsset.symbol} ($${amountUsd} margin) @ ${formatPriceUsd(res.trade?.exec_price || liveSpotPrice)}`
            : `Filled ${side.toUpperCase()} $${amountUsd} ${selectedAsset.symbol} @ ${formatPriceUsd(res.trade?.exec_price || liveSpotPrice)}`
        );
        setMandateResult(null);
      }
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  const handleClosePerpPosition = async (
    coinId: string,
    symbol: string,
    direction: "long" | "short",
    equityUsd: number,
    price: number
  ) => {
    const key = `${coinId}_${direction}`;
    setClosingKey(key);
    setOrderError(null);
    setOrderNotice(null);
    try {
      const check = await checkMandate(coinId, "sell", Math.max(1, equityUsd), {
        venue: "perp_sim",
        direction,
        perpAction: "close",
        symbolOverride: symbol,
        spotPriceOverride: price,
      });
      if (!check.pass) {
        setOrderError(check.violations.map((v) => v.detail).join(" "));
        return;
      }
      const res = await placePaperTrade(coinId, "sell", Math.max(1, equityUsd), {
        venue: "perp_sim",
        direction,
        perpAction: "close",
        symbolOverride: symbol,
        spotPriceOverride: price,
      });
      if (!res.executed) {
        setOrderError(res.error || "Failed to close perp position.");
      } else {
        setOrderNotice(
          `Closed ${direction.toUpperCase()} ${symbol} · Realized PnL: ${(res.trade?.realized_pnl_usd ?? 0) >= 0 ? "+" : ""}$${(res.trade?.realized_pnl_usd ?? 0).toFixed(2)}`
        );
      }
    } finally {
      setClosingKey(null);
    }
  };

  const handleAskHenzyAboutChart = () => {
    const levelsText = drawingsSummary
      ? ` Chart drawings on screen: ${drawingsSummary}.`
      : "";
    const prompt =
      subMode === "perps"
        ? `Review ${selectedAsset.symbol} on the ${timeframe} chart at ${formatPriceUsd(liveSpotPrice)}${activePerpMarket ? ` (8h funding ${activePerpMarket.fundingRate8hPct.toFixed(4)}%, OI ${formatCompactUsd(activePerpMarket.openInterestUsd)})` : ""}.${levelsText} Should I open a ${perpLeverage}x ${perpDirection.toUpperCase()} with $${amountUsd} margin, or wait? Check my mandate first.`
        : `Review ${selectedAsset.symbol} (${selectedAsset.coinId}) on the ${timeframe} chart at ${formatPriceUsd(liveSpotPrice)}.${levelsText} Should I paper ${side} $${amountUsd} right now, or wait? Check my mandate first.`;
    setMobileFocus("chat");
    onSendMessage(prompt);
  };

  const currentCash = portfolioSnap?.cash ?? loadPortfolio().cash;
  const openPos = portfolioSnap?.positions.find((p) =>
    subMode === "perps"
      ? p.coin_id === selectedAsset.coinId && p.venue === "perp_sim"
      : p.coin_id === selectedAsset.coinId && p.venue !== "perp_sim"
  );
  const perpNotional = amountUsd * perpLeverage;
  const estUnits =
    liveSpotPrice > 0 && amountUsd > 0
      ? (subMode === "perps" ? perpNotional : amountUsd) / liveSpotPrice
      : 0;
  const estPerpLiq =
    liveSpotPrice > 0 && subMode === "perps"
      ? perpDirection === "long"
        ? liveSpotPrice * (1 - 0.9 / perpLeverage)
        : liveSpotPrice * (1 + 0.9 / perpLeverage)
      : 0;

  const dockTabs: Array<{ id: DockTab; label: string }> = [
    {
      id: "order",
      label:
        subMode === "perps"
          ? "Jupiter Perp"
          : effectiveVenue === "jupiter_sim"
            ? "Jupiter Paper"
            : "Paper Order",
    },
    {
      id: "positions",
      label: `Positions (${portfolioSnap?.positions.length ?? 0})`,
    },
    ...(subMode === "memes" || Boolean(selectedAsset.mint)
      ? [{ id: "research" as const, label: "Safety Scan" }]
      : []),
    { id: "radar", label: "Solana Radar" },
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50 dark:bg-black overflow-hidden transition-colors">
      {/* Mobile Chart/Chat Switcher Bar (< lg) */}
      <div className="lg:hidden px-3 py-2 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0B0B0E] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onExitFullView}
          className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-xs text-slate-800 dark:text-[#E4E4E7] flex items-center gap-1.5 whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>

        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => setMobileFocus("chart")}
            className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap ${
              mobileFocus === "chart"
                ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                : "text-slate-500 dark:text-[#8E8E98]"
            }`}
          >
            Chart &amp; Trade
          </button>
          <button
            type="button"
            onClick={() => setMobileFocus("chat")}
            className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap flex items-center justify-center gap-1 ${
              mobileFocus === "chat"
                ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                : "text-slate-500 dark:text-[#8E8E98]"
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
          className={`min-h-0 flex-col p-3 gap-2.5 overflow-y-auto lg:overflow-hidden ${
            mobileFocus === "chart" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Watchlist + Optional All-Markets SubMode Switcher + Search Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {tradingFocus === "all" && (
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.1] shrink-0">
                  {(
                    [
                      { id: "spot", label: "Solana SPL" },
                      { id: "perps", label: "Jupiter Perps" },
                      { id: "memes", label: "Memes" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSubMode(m.id)}
                      className={`min-h-[28px] px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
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

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {activeWatchlist.map((asset) => {
                  const active = selectedAsset.symbol === asset.symbol;
                  return (
                    <button
                      key={asset.symbol}
                      type="button"
                      onClick={() => setSelectedAsset(asset)}
                      className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
            </div>

            <form
              onSubmit={handleSearchToken}
              className="flex items-center gap-1.5 w-full sm:w-auto"
            >
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={
                  subMode === "perps"
                    ? "SOL-PERP, JUP-PERP..."
                    : subMode === "memes"
                      ? "BONK or Solana mint..."
                      : "SOL, JUP, RAY or mint..."
                }
                className="flex-1 sm:w-40 min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.1] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
              />
              <button
                type="submit"
                disabled={searching || !searchInput.trim()}
                className="min-h-[34px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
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

          {/* Live Hyperliquid Perp Strip */}
          {subMode === "perps" && activePerpMarket && (
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] px-3.5 py-2 text-xs tabular-nums">
              <div className="flex items-center gap-4 flex-wrap">
                <span>
                  <span className="text-slate-500 dark:text-[#71717A] mr-1.5">Mark</span>
                  <strong className="text-slate-900 dark:text-white">
                    {formatPriceUsd(activePerpMarket.markPrice)}
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500 dark:text-[#71717A] mr-1.5">24h</span>
                  <strong
                    className={
                      activePerpMarket.change24hPct >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }
                  >
                    {activePerpMarket.change24hPct >= 0 ? "+" : ""}
                    {activePerpMarket.change24hPct.toFixed(2)}%
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500 dark:text-[#71717A] mr-1.5">8h Funding</span>
                  <strong
                    className={
                      activePerpMarket.fundingRate8hPct >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }
                  >
                    {activePerpMarket.fundingRate8hPct >= 0 ? "+" : ""}
                    {activePerpMarket.fundingRate8hPct.toFixed(4)}%
                  </strong>
                </span>
                <span>
                  <span className="text-slate-500 dark:text-[#71717A] mr-1.5">Open Interest</span>
                  <strong className="text-slate-900 dark:text-white">
                    {formatCompactUsd(activePerpMarket.openInterestUsd)}
                  </strong>
                </span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
                Jupiter Perps Paper · Live Mark &amp; Funding
              </span>
            </div>
          )}

          {/* Full TradingView-style Chart + Drawing Tools */}
          <div className="flex-1 min-h-[340px] flex flex-col">
            <TradingChartCanvas
              coinId={selectedAsset.coinId}
              symbol={selectedAsset.symbol}
              name={selectedAsset.name}
              mint={selectedAsset.mint}
              candles={candles}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              loading={chartLoading}
              error={chartError}
              entryPrice={openPos?.avg_entry_price ?? null}
              sourceLabel={chartSource}
              onDrawingsSummaryChange={setDrawingsSummary}
              onRetry={() => setChartRetryKey((k) => k + 1)}
            />
          </div>

          {/* Bottom Paper Trading & Positions Dock */}
          <div className="shrink-0 rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                {dockTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDockTab(t.id)}
                    className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap ${
                      dockTab === t.id
                        ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                        : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs tabular-nums">
                <span className="text-slate-500 dark:text-[#8E8E98]">
                  Cash{" "}
                  <strong className="text-slate-900 dark:text-white">
                    ${currentCash.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={handleAskHenzyAboutChart}
                  className="min-h-[32px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.13] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Ask Henzy About Setup</span>
                </button>
              </div>
            </div>

            {dockTab === "order" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  {/* Side/Direction + Leverage */}
                  <div className="md:col-span-4 flex items-center gap-2">
                    {subMode === "perps" ? (
                      <>
                        <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] flex-1">
                          {(["long", "short"] as const).map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => {
                                setPerpDirection(d);
                                setMandateResult(null);
                              }}
                              className={`min-h-[34px] rounded-md text-[11px] font-semibold uppercase ${
                                perpDirection === d
                                  ? d === "long"
                                    ? "bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                                    : "bg-red-500/15 dark:bg-red-500/20 text-red-700 dark:text-red-300"
                                  : "text-slate-500 dark:text-[#71717A]"
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                          {[2, 3, 5, 10].map((lev) => (
                            <button
                              key={lev}
                              type="button"
                              onClick={() => {
                                setPerpLeverage(lev);
                                setMandateResult(null);
                              }}
                              className={`min-h-[34px] px-2 rounded-md text-[11px] font-semibold ${
                                perpLeverage === lev
                                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black"
                                  : "text-slate-500 dark:text-[#71717A] hover:text-slate-900 dark:hover:text-white"
                              }`}
                            >
                              {lev}x
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] whitespace-nowrap">
                          {effectiveVenue === "jupiter_sim"
                            ? "Jupiter"
                            : isAlpacaSupported
                              ? "Alpaca"
                              : "CG Solana"}
                        </span>
                        <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] flex-1">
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
                                    ? "bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                                    : "bg-red-500/15 dark:bg-red-500/20 text-red-700 dark:text-red-300"
                                  : "text-slate-500 dark:text-[#71717A]"
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {/* USD Amount + Presets */}
                  <div className="md:col-span-4">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#71717A] mb-1 tabular-nums">
                      <span>
                        {subMode === "perps"
                          ? `Notional $${perpNotional.toLocaleString()} · Liq ${estPerpLiq > 0 ? formatPriceUsd(estPerpLiq) : "—"}`
                          : `Est. ${
                              subMode === "memes" && jupQuote
                                ? `${jupQuote.outAmountUi.toFixed(3)} ${selectedAsset.symbol}`
                                : estUnits > 0
                                  ? `${estUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${selectedAsset.symbol}`
                                  : "—"
                            }`}
                      </span>
                      <div className="flex items-center gap-2">
                        {subMode !== "perps" &&
                          side === "sell" &&
                          openPos &&
                          openPos.amount_usd > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setAmountUsd(
                                  Number(openPos.amount_usd.toFixed(2))
                                );
                                setMandateResult(null);
                                setJupQuote(null);
                              }}
                              className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 font-medium"
                            >
                              Max
                            </button>
                          )}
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
                            className="text-slate-500 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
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
                      className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
                    />
                  </div>

                  {/* Action Button */}
                  <div className="md:col-span-4">
                    {mandateResult?.pass ? (
                      <button
                        type="button"
                        onClick={handleConfirmPaperOrder}
                        disabled={executing}
                        className="w-full min-h-[38px] px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-black text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        {executing && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>
                          {subMode === "perps"
                            ? `Confirm ${perpLeverage}x ${perpDirection.toUpperCase()} ${selectedAsset.symbol}`
                            : `Confirm Paper ${side.toUpperCase()} ${selectedAsset.symbol}`}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleCheckAndStage}
                        disabled={checking || amountUsd <= 0}
                        className="w-full min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                      >
                        {checking && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>
                          {effectiveVenue === "jupiter_sim"
                            ? "Safety, Quote & Mandate"
                            : "Check Mandate & Stage"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {safetyCheck && (
                  <div
                    className={`rounded-xl px-3 py-2 border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                      safetyCheck.verdict === "SAFE"
                        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-900 dark:text-emerald-100"
                        : safetyCheck.verdict === "CAUTION"
                          ? "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-100"
                          : "bg-red-500/10 border-red-500/30 text-red-900 dark:text-red-200"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {safetyCheck.verdict === "SAFE" ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : safetyCheck.verdict === "CAUTION" ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                      )}
                      <span>{safetyCheck.verdictLabel}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-700 dark:text-[#D4D4D8]">
                      {safetyCheck.checks.slice(0, 4).map((c) => (
                        <span key={c.label}>
                          {c.label}:{" "}
                          <strong
                            className={
                              c.status === "pass"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : c.status === "warn"
                                  ? "text-amber-600 dark:text-amber-300"
                                  : "text-red-600 dark:text-red-400"
                            }
                          >
                            {c.status.toUpperCase()}
                          </strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {mandateResult && (
                  <div
                    className={`rounded-xl px-3 py-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      mandateResult.pass
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
                        : "bg-red-500/10 border-red-500/30 text-red-900 dark:text-red-200"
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
                          className="px-2.5 py-1 rounded-md bg-slate-900/10 hover:bg-slate-900/15 dark:bg-white/[0.1] dark:hover:bg-white/[0.16] text-slate-900 dark:text-white text-[11px] font-medium whitespace-nowrap"
                        >
                          Resize to ${mandateResult.suggested_amount_usd}
                        </button>
                      )}
                  </div>
                )}

                {orderNotice && (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                    {orderNotice}
                  </div>
                )}
                {orderError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    {orderError}
                  </div>
                )}
              </div>
            )}

            {dockTab === "positions" && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {!portfolioSnap || portfolioSnap.positions.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-[#71717A] py-2">
                    No open paper positions yet. Check mandate and place a paper trade above.
                  </div>
                ) : (
                  portfolioSnap.positions.map((pos) => (
                    <div
                      key={`${pos.coin_id}_${pos.venue || "spot"}_${pos.direction || "long"}`}
                      className="w-full rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] hover:border-slate-300 dark:hover:border-white/20 px-3 py-2 flex items-center justify-between gap-2 text-xs tabular-nums transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const match = TERMINAL_WATCHLIST.find(
                            (a) =>
                              a.coinId === pos.coin_id &&
                              Boolean(a.isPerp) === (pos.venue === "perp_sim")
                          );
                          const isPerpPos = pos.venue === "perp_sim";
                          const isMemePos =
                            pos.venue === "jupiter_sim" || Boolean(pos.mint);
                          const targetAsset: WatchlistAsset = match ?? {
                            symbol: pos.symbol,
                            name: pos.symbol,
                            coinId: pos.coin_id,
                            mint: pos.mint,
                            isPerp: isPerpPos,
                            isMeme: isMemePos,
                          };
                          if (tradingFocus === "all") {
                            setSubMode(
                              targetAsset.isPerp
                                ? "perps"
                                : targetAsset.isMeme
                                  ? "memes"
                                  : "spot"
                            );
                          }
                          setSelectedAsset(targetAsset);
                          setDockTab("order");
                        }}
                        className="text-left flex-1 min-w-0"
                      >
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {pos.symbol}
                        </span>
                        {pos.venue === "perp_sim" && (
                          <span
                            className={`ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              pos.direction === "short"
                                ? "bg-red-500/15 dark:bg-red-500/20 text-red-700 dark:text-red-300"
                                : "bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {(pos.direction || "long").toUpperCase()} {pos.leverage || 1}x
                          </span>
                        )}{" "}
                        <span className="text-slate-500 dark:text-[#71717A]">
                          {pos.qty.toLocaleString(undefined, {
                            maximumFractionDigits: 4,
                          })}{" "}
                          @ {formatPriceUsd(pos.avg_entry_price)}
                          {pos.venue === "perp_sim" && pos.liquidation_price
                            ? ` · Liq ${formatPriceUsd(pos.liquidation_price)}`
                            : ""}
                        </span>
                      </button>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-slate-900 dark:text-white">
                          ${pos.amount_usd.toFixed(0)}
                        </span>
                        <span
                          className={
                            pos.unrealized_pnl_pct >= 0
                              ? "text-emerald-600 dark:text-emerald-400 font-medium"
                              : "text-red-600 dark:text-red-400 font-medium"
                          }
                        >
                          {pos.unrealized_pnl_pct >= 0 ? "+" : ""}
                          {pos.unrealized_pnl_pct.toFixed(2)}%
                        </span>
                        {pos.venue === "perp_sim" && (
                          <button
                            type="button"
                            disabled={
                              closingKey === `${pos.coin_id}_${pos.direction}`
                            }
                            onClick={() =>
                              handleClosePerpPosition(
                                pos.coin_id,
                                pos.symbol,
                                pos.direction ?? "long",
                                pos.amount_usd,
                                pos.current_price
                              )
                            }
                            className="min-h-[26px] px-2 rounded-md bg-slate-200 hover:bg-slate-300 dark:bg-white/[0.1] dark:hover:bg-white/[0.18] text-[11px] font-medium text-slate-900 dark:text-white"
                          >
                            {closingKey === `${pos.coin_id}_${pos.direction}`
                              ? "..."
                              : "Close"}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {dockTab === "research" && (
              <div className="text-xs">
                {memeLoading ? (
                  <div className="flex items-center gap-2 text-slate-500 dark:text-[#8E8E98] py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-900 dark:text-white" />
                    <span>Running CoinGecko + DexScreener + Jupiter safety scan...</span>
                  </div>
                ) : memeError ? (
                  <div className="text-red-600 dark:text-red-300">{memeError}</div>
                ) : (
                  memeReport && (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4 tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                        <span>
                          Liq:{" "}
                          <strong className="text-slate-900 dark:text-white">
                            {formatCompactUsd(memeReport.liquidityUsd)}
                          </strong>
                        </span>
                        <span>
                          24h Vol:{" "}
                          <strong className="text-slate-900 dark:text-white">
                            {formatCompactUsd(memeReport.volume24hUsd)}
                          </strong>
                        </span>
                        <span>
                          1h Flow:{" "}
                          <strong className="text-slate-900 dark:text-white">
                            {memeReport.txns1h.buys}B/{memeReport.txns1h.sells}S
                          </strong>
                        </span>
                        <span>
                          Jup $500:{" "}
                          <strong className="text-slate-900 dark:text-white">
                            {memeReport.jupiterImpact500Pct ?? "—"}%
                          </strong>
                        </span>
                      </div>
                      <span
                        className={`font-semibold inline-flex items-center gap-1 ${
                          memeReport.verdict === "CONSIDER_STARTER"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-300"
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

            {dockTab === "radar" && (
              <SolanaRadar
                compact
                onSelectToken={(item) => handleSelectRadarToken(item, false)}
                onSafetyCheckToken={(item) => handleSelectRadarToken(item, true)}
              />
            )}
          </div>
        </div>

        {/* RIGHT: FULL HENZY COACH CHAT */}
        <div
          className={`min-h-0 lg:border-l lg:border-slate-200 lg:dark:border-white/[0.08] flex-col ${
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
            tradingFocus={tradingFocus}
            onOpenOpportunity={(opp) => {
              const targetMode: MarketSubMode =
                opp.marketKind === "perpetual" || opp.symbol.endsWith("-PERP")
                  ? "perps"
                  : opp.marketKind === "meme"
                    ? "memes"
                    : "spot";
              if (tradingFocus === "all") setSubMode(targetMode);
              const pool =
                targetMode === "perps"
                  ? PERP_TERMINAL_WATCHLIST
                  : targetMode === "memes"
                    ? MEME_TERMINAL_WATCHLIST
                    : SPOT_TERMINAL_WATCHLIST;
              const match = pool.find(
                (a) => a.coinId === opp.coinId || a.symbol === opp.symbol
              );
              setSelectedAsset(
                match ?? {
                  symbol: opp.symbol,
                  name: opp.symbol,
                  coinId: opp.coinId,
                  isPerp: targetMode === "perps",
                  isMeme: targetMode === "memes",
                }
              );
              if (targetMode === "perps") {
                setPerpDirection(opp.side === "sell" ? "short" : "long");
                if (opp.leverage) setPerpLeverage(opp.leverage);
              } else {
                setSide(opp.side);
              }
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
