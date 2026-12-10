import { ShieldAlert, Sparkles, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  type OhlcCandle,
  buildDexPoolCurveCandles,
  fetchCoinMarketData,
  fetchHistoricalOhlc,
} from "../services/coingecko";
import { runMemeResearch } from "../services/memeResearch";
import type { MemeResearchReport, PortfolioSnapshot } from "../types/henzy";
import type {
  ChartModalTarget,
  InspectedTokenTarget,
} from "./DexScreenerTable";
import type { ChartTimeframe } from "./PriceChart";
import { TradingChartCanvas } from "./TradingChartCanvas";

interface ChartModalProps {
  target: ChartModalTarget;
  portfolio: PortfolioSnapshot;
  onClose: () => void;
  onInspectToken: (target: InspectedTokenTarget) => void;
  onAskHenzy: (prompt: string) => void;
}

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

export function ChartModal({
  target,
  portfolio,
  onClose,
  onInspectToken,
  onAskHenzy,
}: ChartModalProps) {
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("7D");
  const [candles, setCandles] = useState<OhlcCandle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState("Data by CoinGecko API");
  const [retryKey, setRetryKey] = useState(0);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(
    target.priceUsd && target.priceUsd > 0 ? target.priceUsd : 0
  );
  const [drawingsSummary, setDrawingsSummary] = useState("");

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchHistoricalOhlc(
          target.coinId,
          TIMEFRAME_DAYS[timeframe],
          {
            symbol: target.symbol,
            mint: target.mint,
            pairAddress: target.pairAddress,
            launchItem: target.launchItem,
          }
        );
        if (cancelled) return;
        setCandles(res.candles);
        setSource(res.source);
        if (res.candles.length > 0) {
          const lastClose = res.candles[res.candles.length - 1].close;
          setLiveSpotPrice((prev) => (prev > 0 ? prev : lastClose));
        }
      } catch {
        if (target.launchItem && target.launchItem.priceUsd > 0) {
          if (cancelled) return;
          setLiveSpotPrice(target.launchItem.priceUsd);
          setCandles(buildDexPoolCurveCandles(target.launchItem));
          setSource("DexScreener Solana Pool Curve");
          setError(null);
          return;
        }
        const researchQuery = target.mint || target.symbol;
        if (researchQuery) {
          try {
            const rep = await runMemeResearch(researchQuery);
            if (cancelled) return;
            if (rep.found && rep.priceUsd > 0) {
              setLiveSpotPrice(rep.priceUsd);
              setCandles(buildDexFallbackCandles(rep));
              setSource("DexScreener Solana Pool Curve");
              setError(null);
              return;
            }
          } catch {
            // handled below
          }
        }
        if (cancelled) return;
        setError(`Temporarily unable to load ${target.symbol} candles.`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [target, timeframe, retryKey]);

  useEffect(() => {
    let active = true;
    const tick = async () => {
      try {
        let nextPrice = 0;
        if (target.mint) {
          const rep = await runMemeResearch(target.mint);
          if (rep.found && rep.priceUsd > 0) nextPrice = rep.priceUsd;
        } else {
          const cg = await fetchCoinMarketData([target.coinId]).catch(
            () => null
          );
          if (cg?.coins[0]?.price) {
            nextPrice = cg.coins[0].price;
          } else if (target.symbol) {
            const rep = await runMemeResearch(target.symbol);
            if (rep.found && rep.priceUsd > 0) nextPrice = rep.priceUsd;
          }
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
        // silent tick
      }
    };
    const timer = window.setInterval(tick, 25_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [target]);

  const openPos = portfolio.positions.find(
    (p) =>
      p.coin_id === target.coinId ||
      (target.mint && p.mint === target.mint) ||
      p.symbol.toUpperCase() === target.symbol.toUpperCase()
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/60 dark:bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 8 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`${target.symbol} interactive chart`}
        className="w-full max-w-5xl h-[90dvh] sm:h-[86dvh] rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.12] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Chart Modal Header */}
        <div className="shrink-0 px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-bold text-slate-900 dark:text-white">
              {target.symbol}
            </span>
            <span className="text-xs text-slate-500 dark:text-[#8E8E98] truncate max-w-[140px] sm:max-w-none">
              {target.name}
            </span>
            {liveSpotPrice > 0 && (
              <span className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                · {formatPriceUsd(liveSpotPrice)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onInspectToken({
                  mint: target.mint,
                  coinId: target.coinId,
                  symbol: target.symbol,
                  name: target.name,
                  priceUsd: liveSpotPrice || target.priceUsd,
                  launchItem: target.launchItem,
                  defaultTab: "rug",
                });
                onClose();
              }}
              className="min-h-[32px] px-2.5 sm:px-3 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-xs font-medium text-slate-900 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Audit &amp; Swap</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const levelsText = drawingsSummary
                  ? ` Chart drawings: ${drawingsSummary}.`
                  : "";
                onAskHenzy(
                  `Review ${target.symbol}${target.mint ? ` (${target.mint})` : ""} on the ${timeframe} chart at ${formatPriceUsd(liveSpotPrice)}.${levelsText} Check rug risks and mandate sizing.`
                );
                onClose();
              }}
              className="min-h-[32px] px-2.5 sm:px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask Henzy</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chart modal"
              className="min-h-[32px] min-w-[32px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-black dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] text-slate-500 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Chart Canvas */}
        <div className="flex-1 min-h-0 p-2 sm:p-3 flex flex-col">
          <TradingChartCanvas
            coinId={target.coinId}
            symbol={target.symbol}
            name={target.name}
            mint={target.mint}
            candles={candles}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            loading={loading}
            error={error}
            entryPrice={openPos?.avg_entry_price ?? null}
            sourceLabel={source}
            onDrawingsSummaryChange={setDrawingsSummary}
            onRetry={() => setRetryKey((k) => k + 1)}
          />
        </div>
      </motion.div>
    </div>
  );
}
