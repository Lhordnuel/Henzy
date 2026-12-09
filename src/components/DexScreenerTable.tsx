import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CandlestickChart,
  Flame,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchSolanaRadarData, normalizeCoinId } from "../services/coingecko";
import {
  fetchSolanaNewLaunches,
  loadRecentRugScans,
} from "../services/rugAnalyzer";
import type {
  AfterReportData,
  AuditLogEntry,
  DraftedPost,
  HenzyUserMemory,
  MorningBriefData,
  PortfolioSnapshot,
  SolanaLaunchItem,
  SolanaRadarItem,
  SolanaRugAnalysis,
  VoiceProfile,
} from "../types/henzy";
import { StudioPanel, type StudioTab } from "./StudioPanel";

export type ScreenerFeedTab = "launches" | "trending" | "positions" | "studio";

export interface InspectedTokenTarget {
  mint?: string;
  coinId: string;
  symbol: string;
  name: string;
  priceUsd?: number;
  defaultSide?: "buy" | "sell";
  defaultTab?: "rug" | "swap" | "holders" | "json";
  launchItem?: SolanaLaunchItem;
}

export interface ChartModalTarget {
  mint?: string;
  coinId: string;
  symbol: string;
  name: string;
  priceUsd?: number;
}

interface DexScreenerTableProps {
  activeFeed: ScreenerFeedTab;
  onFeedChange: (feed: ScreenerFeedTab) => void;
  selectedMint: string | null;
  selectedSymbol: string | null;
  onSelectToken: (target: InspectedTokenTarget) => void;
  onOpenChart: (target: ChartModalTarget) => void;
  portfolio: PortfolioSnapshot;
  refreshingPortfolio: boolean;
  onRefreshPortfolio: () => Promise<void>;
  studioProps: {
    morningBrief: MorningBriefData | null;
    afterReport: AfterReportData | null;
    pastPostsRaw: string;
    voiceProfile: VoiceProfile | null;
    drafts: DraftedPost[];
    auditLog: AuditLogEntry[];
    userMemory: HenzyUserMemory;
    onTriggerPrompt: (prompt: string) => void;
  };
}

type LaunchSubFilter = "all" | "new" | "boosted";
type LaunchSortKey =
  | "age"
  | "price"
  | "change5m"
  | "change1h"
  | "change6h"
  | "change24h"
  | "txns"
  | "volume24h"
  | "liquidity"
  | "fdv";

type RadarSubFilter = "all" | "trending" | "meme" | "solana_ecosystem";
type RadarSortKey = "rank" | "price" | "change24h" | "volume24h" | "mcap";

function formatPriceUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  return `$${val.toPrecision(4)}`;
}

function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "—";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function formatAge(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

function formatPct(val: number | undefined | null): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`;
}

function pctColor(val: number | undefined | null): string {
  if (val === undefined || val === null || !Number.isFinite(val)) {
    return "text-slate-500 dark:text-[#71717A]";
  }
  if (val > 0) return "text-emerald-600 dark:text-emerald-400";
  if (val < 0) return "text-red-600 dark:text-red-400";
  return "text-slate-500 dark:text-[#8E8E98]";
}

function scoreColor(score: number): string {
  if (score < 25) return "text-emerald-600 dark:text-emerald-400";
  if (score < 50) return "text-amber-600 dark:text-amber-300";
  return "text-red-600 dark:text-red-400";
}

function SortIcon({
  active,
  dir,
}: {
  active: boolean;
  dir: "asc" | "desc";
}) {
  if (!active) {
    return <ArrowUpDown className="w-3 h-3 opacity-40 shrink-0" />;
  }
  return dir === "asc" ? (
    <ArrowUp className="w-3 h-3 text-slate-900 dark:text-white shrink-0" />
  ) : (
    <ArrowDown className="w-3 h-3 text-slate-900 dark:text-white shrink-0" />
  );
}

export function DexScreenerTable({
  activeFeed,
  onFeedChange,
  selectedMint,
  selectedSymbol,
  onSelectToken,
  onOpenChart,
  portfolio,
  refreshingPortfolio,
  onRefreshPortfolio,
  studioProps,
}: DexScreenerTableProps) {
  // Launches state (default live feed)
  const [launches, setLaunches] = useState<SolanaLaunchItem[]>([]);
  const [launchesLoading, setLaunchesLoading] = useState(true);
  const [launchesError, setLaunchesError] = useState<string | null>(null);
  const [launchesFetchedAt, setLaunchesFetchedAt] = useState<string | null>(null);
  const [launchFilter, setLaunchFilter] = useState<LaunchSubFilter>("all");
  const [minLiq, setMinLiq] = useState<number>(0);
  const [launchQuery, setLaunchQuery] = useState("");
  const [launchSortKey, setLaunchSortKey] = useState<LaunchSortKey>("volume24h");
  const [launchSortDir, setLaunchSortDir] = useState<"asc" | "desc">("desc");

  // Trending & Flow (CoinGecko Solana radar)
  const [radarItems, setRadarItems] = useState<SolanaRadarItem[]>([]);
  const [radarLoading, setRadarLoading] = useState(false);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarFetchedAt, setRadarFetchedAt] = useState<string | null>(null);
  const [radarFilter, setRadarFilter] = useState<RadarSubFilter>("all");
  const [radarQuery, setRadarQuery] = useState("");
  const [radarSortKey, setRadarSortKey] = useState<RadarSortKey>("volume24h");
  const [radarSortDir, setRadarSortDir] = useState<"asc" | "desc">("desc");

  // Studio sub-tab when activeFeed === "studio"
  const [studioTab, setStudioTab] = useState<StudioTab>("briefs");

  // Cached Rug Scores keyed by mint for inline table visibility
  const [rugCacheMap, setRugCacheMap] = useState<Map<string, SolanaRugAnalysis>>(
    () => new Map(loadRecentRugScans().map((s) => [s.mint, s]))
  );

  useEffect(() => {
    const syncScans = () => {
      setRugCacheMap(new Map(loadRecentRugScans().map((s) => [s.mint, s])));
    };
    window.addEventListener("henzy-state-updated", syncScans);
    window.addEventListener("henzy-rug-scan-saved", syncScans);
    return () => {
      window.removeEventListener("henzy-state-updated", syncScans);
      window.removeEventListener("henzy-rug-scan-saved", syncScans);
    };
  }, []);

  const loadLaunches = useCallback(async () => {
    setLaunchesLoading(true);
    setLaunchesError(null);
    try {
      const res = await fetchSolanaNewLaunches();
      setLaunches(res.items);
      setLaunchesFetchedAt(res.fetchedAt);
    } catch (err) {
      setLaunchesError(
        err instanceof Error
          ? err.message
          : "Unable to load live Solana DEX pairs."
      );
    } finally {
      setLaunchesLoading(false);
    }
  }, []);

  const loadRadar = useCallback(async () => {
    setRadarLoading(true);
    setRadarError(null);
    try {
      const res = await fetchSolanaRadarData();
      setRadarItems(res.items);
      setRadarFetchedAt(res.fetched_at);
    } catch (err) {
      setRadarError(
        err instanceof Error ? err.message : "Unable to load Solana radar."
      );
    } finally {
      setRadarLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLaunches();
  }, [loadLaunches]);

  useEffect(() => {
    if (activeFeed === "trending" && radarItems.length === 0 && !radarLoading) {
      void loadRadar();
    }
  }, [activeFeed, radarItems.length, radarLoading, loadRadar]);

  const handleSortLaunches = (key: LaunchSortKey) => {
    if (launchSortKey === key) {
      setLaunchSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setLaunchSortKey(key);
      setLaunchSortDir(key === "age" ? "asc" : "desc");
    }
  };

  const handleSortRadar = (key: RadarSortKey) => {
    if (radarSortKey === key) {
      setRadarSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setRadarSortKey(key);
      setRadarSortDir(key === "rank" ? "asc" : "desc");
    }
  };

  const visibleLaunches = useMemo(() => {
    const q = launchQuery.trim().toLowerCase();
    const filtered = launches.filter((item) => {
      if (launchFilter === "new" && !item.isNewLaunch) return false;
      if (launchFilter === "boosted" && !item.isBoosted) return false;
      if (item.liquidityUsd < minLiq) return false;
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !item.mint.toLowerCase().includes(q) &&
        !item.dexId.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const mult = launchSortDir === "asc" ? 1 : -1;
      const getVal = (it: SolanaLaunchItem): number => {
        switch (launchSortKey) {
          case "age":
            return it.pairAgeHours ?? 999999;
          case "price":
            return it.priceUsd;
          case "change5m":
            return it.priceChange5m ?? 0;
          case "change1h":
            return it.priceChange1h;
          case "change6h":
            return it.priceChange6h ?? 0;
          case "change24h":
            return it.priceChange24h;
          case "txns":
            return it.txns1h.buys + it.txns1h.sells;
          case "volume24h":
            return it.volume24hUsd;
          case "liquidity":
            return it.liquidityUsd;
          case "fdv":
            return it.marketCapUsd || it.fdvUsd;
        }
      };
      return (getVal(a) - getVal(b)) * mult;
    });
  }, [launches, launchFilter, minLiq, launchQuery, launchSortKey, launchSortDir]);

  const visibleRadar = useMemo(() => {
    const q = radarQuery.trim().toLowerCase();
    const filtered = radarItems.filter((item) => {
      if (radarFilter === "trending" && !item.isTrending) return false;
      if (radarFilter === "meme" && item.category !== "meme") return false;
      if (
        radarFilter === "solana_ecosystem" &&
        item.category !== "solana_ecosystem"
      ) {
        return false;
      }
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !(item.mint || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const mult = radarSortDir === "asc" ? 1 : -1;
      const getVal = (it: SolanaRadarItem): number => {
        switch (radarSortKey) {
          case "rank":
            return it.marketCapRank ?? 99999;
          case "price":
            return it.priceUsd;
          case "change24h":
            return it.change24hPct;
          case "volume24h":
            return it.volume24hUsd;
          case "mcap":
            return it.marketCapUsd;
        }
      };
      return (getVal(a) - getVal(b)) * mult;
    });
  }, [radarItems, radarFilter, radarQuery, radarSortKey, radarSortDir]);

  const feedTabs: Array<{ id: ScreenerFeedTab; label: string }> = [
    { id: "launches", label: "New Pairs & Boosted" },
    { id: "trending", label: "Trending & Flow" },
    {
      id: "positions",
      label: `Positions (${portfolio.positions.length})`,
    },
    { id: "studio", label: "Briefs & Studio" },
  ];

  return (
    <section className="flex-1 min-w-0 h-full flex flex-col bg-slate-50 dark:bg-black overflow-hidden">
      {/* Screener Top Feed Switcher + Filter Toolbar */}
      <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0B0B0E] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] overflow-x-auto no-scrollbar">
            {feedTabs.map((tab) => {
              const active = activeFeed === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onFeedChange(tab.id)}
                  className={`min-h-[30px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                      : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeFeed === "launches" && (
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#8E8E98] tabular-nums">
              <span>{visibleLaunches.length} Solana DEX pairs</span>
              {launchesFetchedAt && (
                <span className="hidden sm:inline">
                  ·{" "}
                  {new Date(launchesFetchedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadLaunches()}
                disabled={launchesLoading}
                className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3 h-3 ${launchesLoading ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>
          )}

          {activeFeed === "trending" && (
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#8E8E98] tabular-nums">
              <span>{visibleRadar.length} tracked assets</span>
              {radarFetchedAt && (
                <span className="hidden sm:inline">
                  ·{" "}
                  {new Date(radarFetchedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadRadar()}
                disabled={radarLoading}
                className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3 h-3 ${radarLoading ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>
          )}

          {activeFeed === "positions" && (
            <div className="flex items-center gap-2.5 text-xs tabular-nums">
              <span className="text-slate-500 dark:text-[#8E8E98]">
                Equity{" "}
                <strong className="text-slate-900 dark:text-white">
                  ${portfolio.total_value.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                </strong>{" "}
                · Cash{" "}
                <strong className="text-slate-900 dark:text-white">
                  ${portfolio.cash.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => void onRefreshPortfolio()}
                disabled={refreshingPortfolio}
                className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3 h-3 ${refreshingPortfolio ? "animate-spin" : ""}`}
                />
                <span>Mark Prices</span>
              </button>
            </div>
          )}
        </div>

        {/* Feed-Specific Filter Controls */}
        {activeFeed === "launches" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                {(
                  [
                    { id: "all", label: "All Pairs" },
                    { id: "new", label: "New (<48h)" },
                    { id: "boosted", label: "Boosted" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLaunchFilter(tab.id)}
                    className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      launchFilter === tab.id
                        ? "bg-white dark:bg-[#18181D] text-slate-900 dark:text-white font-semibold shadow-xs dark:shadow-none"
                        : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                value={minLiq}
                onChange={(e) => setMinLiq(Number(e.target.value))}
                aria-label="Minimum liquidity filter"
                className="min-h-[30px] px-2.5 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] focus:outline-none"
              >
                <option value={0}>Any Liquidity</option>
                <option value={5000}>$5K+ Liquidity</option>
                <option value={25000}>$25K+ Liquidity</option>
                <option value={100000}>$100K+ Liquidity</option>
              </select>
            </div>

            <div className="relative flex-1 sm:flex-initial sm:w-64 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={launchQuery}
                onChange={(e) => setLaunchQuery(e.target.value)}
                placeholder="Filter pairs by ticker, DEX, or CA..."
                className="w-full min-h-[30px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/30"
              />
            </div>
          </div>
        )}

        {activeFeed === "trending" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] overflow-x-auto no-scrollbar">
              {(
                [
                  { id: "all", label: "All Flow" },
                  { id: "trending", label: "CG Trending" },
                  { id: "meme", label: "Memes" },
                  { id: "solana_ecosystem", label: "Solana SPL" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRadarFilter(tab.id)}
                  className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                    radarFilter === tab.id
                      ? "bg-white dark:bg-[#18181D] text-slate-900 dark:text-white font-semibold shadow-xs dark:shadow-none"
                      : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:flex-initial sm:w-56 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={radarQuery}
                onChange={(e) => setRadarQuery(e.target.value)}
                placeholder="Filter ticker or name..."
                className="w-full min-h-[30px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/30"
              />
            </div>
          </div>
        )}
      </div>

      {/* BODY: FEED 1 — LIVE NEW PAIRS & BOOSTED RUNNERS TABLE */}
      {activeFeed === "launches" && (
        <div className="flex-1 min-h-0 overflow-auto bg-white dark:bg-black">
          {launchesLoading && launches.length === 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[44px] px-4 flex items-center justify-between gap-4 animate-pulse"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-white/[0.08]" />
                    <div className="space-y-1">
                      <div className="h-3 w-24 rounded bg-slate-200 dark:bg-white/[0.08]" />
                      <div className="h-2.5 w-32 rounded bg-slate-100 dark:bg-white/[0.05]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-6">
                    <div className="h-3 w-14 rounded bg-slate-200 dark:bg-white/[0.07]" />
                    <div className="h-3 w-12 rounded bg-slate-100 dark:bg-white/[0.05]" />
                    <div className="h-3 w-14 rounded bg-slate-100 dark:bg-white/[0.05]" />
                    <div className="h-3 w-14 rounded bg-slate-100 dark:bg-white/[0.05]" />
                  </div>
                </div>
              ))}
            </div>
          ) : launchesError ? (
            <div className="p-6 max-w-md mx-auto text-center space-y-3">
              <p className="text-xs text-red-700 dark:text-red-300">
                {launchesError}
              </p>
              <button
                type="button"
                onClick={() => void loadLaunches()}
                className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
              >
                Retry Live Feed
              </button>
            </div>
          ) : launches.length === 0 ? (
            <div className="p-8 max-w-md mx-auto text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No live Solana pairs loaded yet
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8E8E98]">
                Upstream DexScreener and pool feeds returned an empty batch. Retry to fetch the latest pairs.
              </p>
              <button
                type="button"
                onClick={() => void loadLaunches()}
                className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
              >
                Retry Live Feed
              </button>
            </div>
          ) : visibleLaunches.length === 0 ? (
            <div className="p-8 max-w-md mx-auto text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No Solana pairs match your filters
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8E8E98]">
                Lower the minimum liquidity threshold or clear your search query to restore live DexScreener pairs.
              </p>
              <button
                type="button"
                onClick={() => {
                  setLaunchFilter("all");
                  setMinLiq(0);
                  setLaunchQuery("");
                }}
                className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-[#0B0B0E]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8E8E98]">
                <tr>
                  <th className="py-2.5 pl-3 sm:pl-4 pr-2 whitespace-nowrap">
                    Token / Pair
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("age")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Age</span>
                      <SortIcon
                        active={launchSortKey === "age"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("price")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Price</span>
                      <SortIcon
                        active={launchSortKey === "price"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden xl:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("change5m")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>5m</span>
                      <SortIcon
                        active={launchSortKey === "change5m"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("change1h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>1h</span>
                      <SortIcon
                        active={launchSortKey === "change1h"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden 2xl:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("change6h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>6h</span>
                      <SortIcon
                        active={launchSortKey === "change6h"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden md:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("change24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h</span>
                      <SortIcon
                        active={launchSortKey === "change24h"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden lg:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("txns")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>1h Txns</span>
                      <SortIcon
                        active={launchSortKey === "txns"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("liquidity")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Liq</span>
                      <SortIcon
                        active={launchSortKey === "liquidity"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden sm:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("volume24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h Vol</span>
                      <SortIcon
                        active={launchSortKey === "volume24h"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden md:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("fdv")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>FDV / MCap</span>
                      <SortIcon
                        active={launchSortKey === "fdv"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                {visibleLaunches.map((item, idx) => {
                  const isSelected = selectedMint === item.mint;
                  const cachedScan = rugCacheMap.get(item.mint);
                  const total1hTxns = item.txns1h.buys + item.txns1h.sells;
                  const buyPct =
                    total1hTxns > 0
                      ? Math.round((item.txns1h.buys / total1hTxns) * 100)
                      : 50;

                  return (
                    <tr
                      key={item.pairAddress || item.mint}
                      onClick={() =>
                        onSelectToken({
                          mint: item.mint,
                          coinId: normalizeCoinId(item.symbol),
                          symbol: item.symbol,
                          name: item.name,
                          priceUsd: item.priceUsd,
                          launchItem: item,
                          defaultTab: "rug",
                        })
                      }
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-slate-100 dark:bg-white/[0.08]"
                          : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                      }`}
                    >
                      {/* Token / Pair Identity */}
                      <td className="py-2 pl-3 sm:pl-4 pr-2 max-w-[230px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-[#71717A] w-5 shrink-0">
                            {idx + 1}
                          </span>
                          {item.iconUrl ? (
                            <img
                              src={item.iconUrl}
                              alt=""
                              className="w-6 h-6 rounded-full object-cover bg-slate-100 dark:bg-white/[0.06] shrink-0"
                              loading="lazy"
                            />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-white/[0.1] text-[10px] font-bold text-slate-700 dark:text-white flex items-center justify-center shrink-0">
                              {item.symbol.slice(0, 2)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-bold text-slate-900 dark:text-white truncate">
                                {item.symbol}
                              </span>
                              <span className="text-[11px] text-slate-400 dark:text-[#71717A] truncate">
                                / SOL
                              </span>
                              {item.boostsCount > 0 && (
                                <span
                                  title={`${item.boostsCount} active DexScreener boosts`}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300 tabular-nums shrink-0"
                                >
                                  <Flame className="w-3 h-3" />
                                  {item.boostsCount}
                                </span>
                              )}
                              {cachedScan && (
                                <span
                                  className={`text-[10px] font-mono font-semibold tabular-nums shrink-0 ${scoreColor(
                                    cachedScan.verdict.riskScore
                                  )}`}
                                  title={`Cached AI Rug Score: ${cachedScan.verdict.riskScore}/100`}
                                >
                                  · {cachedScan.verdict.riskScore}/100
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate">
                              {item.name} · {item.dexId}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Age */}
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
                        {formatAge(item.pairAgeHours)}
                      </td>

                      {/* Price */}
                      <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {formatPriceUsd(item.priceUsd)}
                      </td>

                      {/* 5m % */}
                      <td
                        className={`hidden xl:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
                          item.priceChange5m
                        )}`}
                      >
                        {formatPct(item.priceChange5m)}
                      </td>

                      {/* 1h % */}
                      <td
                        className={`py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
                          item.priceChange1h
                        )}`}
                      >
                        {formatPct(item.priceChange1h)}
                      </td>

                      {/* 6h % */}
                      <td
                        className={`hidden 2xl:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
                          item.priceChange6h
                        )}`}
                      >
                        {formatPct(item.priceChange6h)}
                      </td>

                      {/* 24h % */}
                      <td
                        className={`hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
                          item.priceChange24h
                        )}`}
                      >
                        {formatPct(item.priceChange24h)}
                      </td>

                      {/* 1h Txns + Buy/Sell Flow Bar */}
                      <td className="hidden lg:table-cell py-2 px-2 text-right tabular-nums whitespace-nowrap">
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className="font-mono text-[11px] text-slate-700 dark:text-[#D4D4D8]">
                            {total1hTxns.toLocaleString()}
                          </span>
                          <div className="w-16 h-1 rounded-full bg-red-500/30 dark:bg-red-500/40 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 dark:bg-emerald-400"
                              style={{ width: `${buyPct}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* Liquidity */}
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800 dark:text-[#E4E4E7] whitespace-nowrap">
                        {formatCompactUsd(item.liquidityUsd)}
                      </td>

                      {/* 24h Volume */}
                      <td className="hidden sm:table-cell py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-[#D4D4D8] whitespace-nowrap">
                        {formatCompactUsd(item.volume24hUsd)}
                      </td>

                      {/* FDV / MCap */}
                      <td className="hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
                        {formatCompactUsd(item.marketCapUsd || item.fdvUsd)}
                      </td>

                      {/* Click-Only Chart + Audit Actions */}
                      <td className="py-2 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenChart({
                                mint: item.mint,
                                coinId: normalizeCoinId(item.symbol),
                                symbol: item.symbol,
                                name: item.name,
                                priceUsd: item.priceUsd,
                              });
                            }}
                            title={`Open ${item.symbol} chart`}
                            aria-label={`Open ${item.symbol} chart`}
                            className="min-h-[28px] px-2 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <CandlestickChart className="w-3 h-3" />
                            <span className="hidden xl:inline">Chart</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectToken({
                                mint: item.mint,
                                coinId: normalizeCoinId(item.symbol),
                                symbol: item.symbol,
                                name: item.name,
                                priceUsd: item.priceUsd,
                                launchItem: item,
                                defaultTab: "rug",
                              });
                            }}
                            className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${
                              isSelected
                                ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black"
                                : "bg-slate-900/90 hover:bg-slate-900 text-white dark:bg-white/[0.12] dark:hover:bg-white/[0.2] dark:text-white"
                            }`}
                          >
                            <ShieldAlert className="w-3 h-3" />
                            <span>Audit</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* BODY: FEED 2 — TRENDING & FLOW RADAR TABLE */}
      {activeFeed === "trending" && (
        <div className="flex-1 min-h-0 overflow-auto bg-white dark:bg-black">
          {radarLoading && radarItems.length === 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[44px] px-4 flex items-center justify-between animate-pulse"
                >
                  <div className="h-3 w-36 rounded bg-slate-200 dark:bg-white/[0.08]" />
                  <div className="h-3 w-20 rounded bg-slate-100 dark:bg-white/[0.05]" />
                  <div className="h-3 w-16 rounded bg-slate-100 dark:bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : radarError ? (
            <div className="p-6 max-w-md mx-auto text-center space-y-3">
              <p className="text-xs text-red-700 dark:text-red-300">
                {radarError}
              </p>
              <button
                type="button"
                onClick={() => void loadRadar()}
                className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
              >
                Retry Radar
              </button>
            </div>
          ) : visibleRadar.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-[#8E8E98]">
              No trending Solana assets matched "{radarQuery || radarFilter}".
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-[#0B0B0E]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8E8E98]">
                <tr>
                  <th className="py-2.5 pl-3 sm:pl-4 pr-2 whitespace-nowrap">
                    Token
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortRadar("rank")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Rank</span>
                      <SortIcon
                        active={radarSortKey === "rank"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortRadar("price")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>Price</span>
                      <SortIcon
                        active={radarSortKey === "price"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortRadar("change24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h %</span>
                      <SortIcon
                        active={radarSortKey === "change24h"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden sm:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortRadar("volume24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h Vol</span>
                      <SortIcon
                        active={radarSortKey === "volume24h"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  <th className="hidden md:table-cell py-2.5 px-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSortRadar("mcap")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>MCap</span>
                      <SortIcon
                        active={radarSortKey === "mcap"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  <th className="py-2.5 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                {visibleRadar.map((item) => {
                  const isSelected =
                    (item.mint && selectedMint === item.mint) ||
                    selectedSymbol === item.symbol;
                  const cachedScan = item.mint
                    ? rugCacheMap.get(item.mint)
                    : undefined;
                  return (
                    <tr
                      key={item.id}
                      onClick={() =>
                        onSelectToken({
                          mint: item.mint,
                          coinId: item.id,
                          symbol: item.symbol,
                          name: item.name,
                          priceUsd: item.priceUsd,
                          defaultTab: item.mint ? "rug" : "swap",
                        })
                      }
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-slate-100 dark:bg-white/[0.08]"
                          : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                      }`}
                    >
                      <td className="py-2.5 pl-3 sm:pl-4 pr-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-white/[0.1] text-[10px] font-bold text-slate-700 dark:text-white flex items-center justify-center shrink-0">
                            {item.symbol.slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-900 dark:text-white">
                                {item.symbol}
                              </span>
                              {item.isTrending && (
                                <Flame className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
                              )}
                              {cachedScan && (
                                <span
                                  className={`text-[10px] font-mono font-semibold tabular-nums ${scoreColor(
                                    cachedScan.verdict.riskScore
                                  )}`}
                                >
                                  · {cachedScan.verdict.riskScore}/100
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate">
                              {item.name} ·{" "}
                              {item.category === "meme" ? "Meme" : "Solana SPL"}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500 dark:text-[#8E8E98]">
                        {item.marketCapRank ? `#${item.marketCapRank}` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {formatPriceUsd(item.priceUsd)}
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
                          item.change24hPct
                        )}`}
                      >
                        {formatPct(item.change24hPct)}
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-[#D4D4D8] whitespace-nowrap">
                        {formatCompactUsd(item.volume24hUsd)}
                      </td>
                      <td className="hidden md:table-cell py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
                        {formatCompactUsd(item.marketCapUsd)}
                      </td>
                      <td className="py-2.5 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenChart({
                                mint: item.mint,
                                coinId: item.id,
                                symbol: item.symbol,
                                name: item.name,
                                priceUsd: item.priceUsd,
                              });
                            }}
                            title={`Open ${item.symbol} chart`}
                            className="min-h-[28px] px-2 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <CandlestickChart className="w-3 h-3" />
                            <span className="hidden lg:inline">Chart</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectToken({
                                mint: item.mint,
                                coinId: item.id,
                                symbol: item.symbol,
                                name: item.name,
                                priceUsd: item.priceUsd,
                                defaultTab: item.mint ? "rug" : "swap",
                              });
                            }}
                            className="min-h-[28px] px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-white/[0.12] dark:hover:bg-white/[0.2] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <ShieldAlert className="w-3 h-3" />
                            <span>{item.mint ? "Audit" : "Swap"}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* BODY: FEED 3 — OPEN POSITIONS & PAPER HISTORY */}
      {activeFeed === "positions" && (
        <div className="flex-1 min-h-0 overflow-auto p-4 space-y-5 bg-slate-50 dark:bg-black">
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                <span>Open Solana Paper Positions ({portfolio.positions.length})</span>
                <span
                  className={`font-mono tabular-nums ${pctColor(
                    portfolio.pnl_pct
                  )}`}
                >
                  Total P&amp;L {portfolio.pnl_usd >= 0 ? "+" : ""}$
                  {portfolio.pnl_usd.toFixed(2)} ({formatPct(portfolio.pnl_pct)})
                </span>
              </div>

              {portfolio.positions.length === 0 ? (
                <div className="p-6 text-center space-y-2 text-xs text-slate-500 dark:text-[#8E8E98]">
                  <p>No open paper positions yet.</p>
                  <button
                    type="button"
                    onClick={() => onFeedChange("launches")}
                    className="min-h-[32px] px-3 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
                  >
                    Browse New Pairs
                  </button>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-black border-b border-slate-200 dark:border-white/[0.06] text-[11px] font-semibold uppercase text-slate-500 dark:text-[#8E8E98]">
                    <tr>
                      <th className="py-2 px-4">Asset</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Entry</th>
                      <th className="py-2 px-2 text-right">Mark</th>
                      <th className="py-2 px-2 text-right">Value</th>
                      <th className="py-2 px-2 text-right">P&amp;L</th>
                      <th className="py-2 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {portfolio.positions.map((pos) => (
                      <tr
                        key={`${pos.coin_id}_${pos.venue || "spot"}`}
                        onClick={() =>
                          onSelectToken({
                            mint: pos.mint,
                            coinId: pos.coin_id,
                            symbol: pos.symbol,
                            name: pos.symbol,
                            priceUsd: pos.current_price,
                            defaultSide: "sell",
                            defaultTab: "swap",
                          })
                        }
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                      >
                        <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white">
                          {pos.symbol}
                          <span className="ml-1.5 text-[11px] font-normal text-slate-500 dark:text-[#8E8E98]">
                            {pos.venue === "jupiter_sim" ? "Jupiter" : "Spot"}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-[#D4D4D8]">
                          {pos.qty.toLocaleString(undefined, {
                            maximumFractionDigits: 4,
                          })}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500 dark:text-[#8E8E98]">
                          {formatPriceUsd(pos.avg_entry_price)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                          {formatPriceUsd(pos.current_price)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                          ${pos.amount_usd.toFixed(2)}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${pctColor(
                            pos.unrealized_pnl_pct
                          )}`}
                        >
                          {formatPct(pos.unrealized_pnl_pct)}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart({
                                  mint: pos.mint,
                                  coinId: pos.coin_id,
                                  symbol: pos.symbol,
                                  name: pos.symbol,
                                  priceUsd: pos.current_price,
                                });
                              }}
                              className="min-h-[28px] px-2 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-[11px] font-medium text-slate-800 dark:text-white inline-flex items-center gap-1"
                            >
                              <CandlestickChart className="w-3 h-3" />
                              <span>Chart</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectToken({
                                  mint: pos.mint,
                                  coinId: pos.coin_id,
                                  symbol: pos.symbol,
                                  name: pos.symbol,
                                  priceUsd: pos.current_price,
                                  defaultSide: "sell",
                                  defaultTab: "swap",
                                });
                              }}
                              className="min-h-[28px] px-2.5 rounded-md bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-[11px] font-semibold"
                            >
                              Sell / Audit
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {portfolio.trades.length > 0 && (
              <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-900 dark:text-white">
                  Recent Paper Executions ({portfolio.trades.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                  {portfolio.trades.slice(0, 15).map((t) => (
                    <div
                      key={t.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 tabular-nums"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-semibold uppercase text-[11px] ${
                            t.side === "buy"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-red-600 dark:text-red-400"
                          }`}
                        >
                          {t.side}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {t.symbol}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-[#8E8E98]">
                          @ {formatPriceUsd(t.exec_price)} ·{" "}
                          {new Date(t.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <span className="font-mono font-medium text-slate-900 dark:text-white shrink-0">
                        ${t.amount_usd.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BODY: FEED 4 — BRIEFS & CREATOR STUDIO */}
      {activeFeed === "studio" && (
        <div className="flex-1 min-h-0 overflow-hidden bg-slate-50 dark:bg-black">
          <div className="h-full max-w-4xl mx-auto border-x border-slate-200/80 dark:border-white/[0.06]">
            <StudioPanel
              activeTab={studioTab === "trade_desk" ? "briefs" : studioTab}
              onTabChange={(t) => setStudioTab(t === "trade_desk" ? "briefs" : t)}
              morningBrief={studioProps.morningBrief}
              afterReport={studioProps.afterReport}
              pastPostsRaw={studioProps.pastPostsRaw}
              voiceProfile={studioProps.voiceProfile}
              drafts={studioProps.drafts}
              auditLog={studioProps.auditLog}
              userMemory={studioProps.userMemory}
              onTriggerPrompt={studioProps.onTriggerPrompt}
              hideTradeDeskTab
            />
          </div>
        </div>
      )}
    </section>
  );
}
