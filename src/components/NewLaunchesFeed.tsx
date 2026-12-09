import {
  BarChart3,
  Flame,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchSolanaNewLaunches } from "../services/rugAnalyzer";
import type { SolanaLaunchItem } from "../types/henzy";

interface NewLaunchesFeedProps {
  compact?: boolean;
  onScanMint: (mint: string) => void;
  onSelectChart: (item: SolanaLaunchItem) => void;
}

type LaunchFilter = "all" | "new" | "boosted";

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

function formatAge(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

export function NewLaunchesFeed({
  compact = false,
  onScanMint,
  onSelectChart,
}: NewLaunchesFeedProps) {
  const [items, setItems] = useState<SolanaLaunchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<LaunchFilter>("all");
  const [minLiq, setMinLiq] = useState<number>(5000);
  const [query, setQuery] = useState("");
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);

  const loadLaunches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSolanaNewLaunches();
      setItems(res.items);
      setFetchedAt(res.fetchedAt);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load live Solana launches."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLaunches();
  }, [loadLaunches]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === "new" && !item.isNewLaunch) return false;
      if (filter === "boosted" && !item.isBoosted) return false;
      if (item.liquidityUsd < minLiq) return false;
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !item.mint.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, filter, minLiq, query]);

  return (
    <div className="space-y-2.5">
      {/* Header + Filter Controls */}
      <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
            {(
              [
                { id: "all", label: "All Launches" },
                { id: "new", label: "New Pairs (<48h)" },
                { id: "boosted", label: "Boosted" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap ${
                  filter === tab.id
                    ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                    : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={minLiq}
              onChange={(e) => setMinLiq(Number(e.target.value))}
              aria-label="Minimum pool liquidity"
              className="min-h-[30px] px-2 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-[11px] text-slate-700 dark:text-[#D4D4D8] focus:outline-none"
            >
              <option value={0}>Any Liq</option>
              <option value={5000}>$5K+ Liq</option>
              <option value={25000}>$25K+ Liq</option>
              <option value={100000}>$100K+ Liq</option>
            </select>
            <button
              type="button"
              onClick={() => void loadLaunches()}
              disabled={loading}
              aria-label="Refresh Solana launches"
              className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-[11px] font-medium text-slate-900 dark:text-white flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3 h-3 ${loading ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter new Solana pairs by ticker or mint..."
            className="w-full min-h-[34px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/30"
          />
        </div>
      </div>

      {/* States */}
      {loading && items.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-5 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-[#8E8E98]">
          <Loader2 className="w-4 h-4 animate-spin text-slate-900 dark:text-white" />
          <span>Fetching newest Solana DEX pairs &amp; boosted runners...</span>
        </div>
      ) : error ? (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 text-xs text-slate-500 dark:text-[#8E8E98]">
          No Solana pairs matched your current liquidity or search filter. Try lowering the minimum liquidity filter.
        </div>
      ) : (
        <div
          className={`space-y-2 ${
            compact ? "max-h-56 overflow-y-auto pr-0.5" : "max-h-[460px] overflow-y-auto pr-0.5"
          }`}
        >
          {filteredItems.map((item) => {
            const isPositive = item.priceChange1h >= 0;
            return (
              <div
                key={item.pairAddress || item.mint}
                className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20 p-3 flex flex-wrap items-center justify-between gap-2.5 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {item.symbol}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate max-w-[130px]">
                      {item.name}
                    </span>
                    <span className="text-[10px] font-medium text-slate-500 dark:text-[#71717A] uppercase">
                      · {item.dexId} · {formatAge(item.pairAgeHours)}
                    </span>
                    {item.boostsCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                        <Flame className="w-3 h-3" />
                        {item.boostsCount}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-600 dark:text-[#A1A1AA] tabular-nums">
                    <span className="font-semibold text-slate-900 dark:text-[#F4F4F5]">
                      {formatPriceUsd(item.priceUsd)}
                    </span>
                    <span
                      className={
                        isPositive
                          ? "text-emerald-600 dark:text-emerald-400 font-medium"
                          : "text-red-600 dark:text-red-400 font-medium"
                      }
                    >
                      1h {isPositive ? "+" : ""}
                      {item.priceChange1h.toFixed(1)}%
                    </span>
                    <span>Liq {formatCompactUsd(item.liquidityUsd)}</span>
                    <span>Vol24h {formatCompactUsd(item.volume24hUsd)}</span>
                    <span>
                      {item.txns1h.buys}B/{item.txns1h.sells}S
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectChart(item)}
                    className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-[11px] font-medium text-slate-800 dark:text-[#E4E4E7] flex items-center gap-1 whitespace-nowrap"
                  >
                    <BarChart3 className="w-3 h-3" />
                    <span>Chart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onScanMint(item.mint)}
                    className="min-h-[30px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <ShieldAlert className="w-3 h-3" />
                    <span>Rug Scan</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {fetchedAt && (
        <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-[#71717A] px-1 tabular-nums">
          <span>DexScreener Solana Profiles &amp; Boosts</span>
          <span>
            Updated{" "}
            {new Date(fetchedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>
      )}
    </div>
  );
}
