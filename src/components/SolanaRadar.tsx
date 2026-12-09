import { Flame, Loader2, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchSolanaRadarData } from "../services/coingecko";
import type { SolanaRadarItem } from "../types/henzy";

interface SolanaRadarProps {
  onSelectToken: (item: SolanaRadarItem) => void;
  onSafetyCheckToken?: (item: SolanaRadarItem) => void;
  compact?: boolean;
}

type RadarFilter = "all" | "trending" | "meme" | "solana_ecosystem";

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
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(0)}K`;
  return `$${val.toFixed(0)}`;
}

export function SolanaRadar({
  onSelectToken,
  onSafetyCheckToken,
  compact = false,
}: SolanaRadarProps) {
  const [items, setItems] = useState<SolanaRadarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RadarFilter>("all");
  const [search, setSearch] = useState("");
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);

  const loadRadar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSolanaRadarData();
      setItems(res.items);
      setFetchedAt(res.fetched_at);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load Solana radar."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRadar();
  }, [loadRadar]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === "trending" && !item.isTrending) return false;
      if (filter === "meme" && item.category !== "meme") return false;
      if (
        filter === "solana_ecosystem" &&
        item.category !== "solana_ecosystem"
      ) {
        return false;
      }
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name.toLowerCase().includes(q) &&
        !item.id.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, filter, search]);

  return (
    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] overflow-hidden shadow-xs dark:shadow-none">
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            Solana Trending &amp; Flow Radar
          </span>
          <span className="text-[10px] text-slate-500 dark:text-[#71717A] tabular-nums">
            {fetchedAt
              ? new Date(fetchedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "Live"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="w-3 h-3 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter ticker..."
              className="w-28 sm:w-36 min-h-[28px] pl-7 pr-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 dark:bg-black dark:border-white/[0.08] dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/30"
            />
          </div>
          <button
            type="button"
            onClick={loadRadar}
            disabled={loading}
            aria-label="Refresh Solana radar"
            className="min-h-[28px] min-w-[28px] rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 text-slate-600 hover:text-slate-900 dark:bg-black dark:border-white/[0.08] dark:hover:border-white/25 flex items-center justify-center dark:text-[#A1A1AA] dark:hover:text-white"
          >
            {loading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
          </button>
        </div>
      </div>

      <div className="px-3.5 py-2 border-b border-slate-100 dark:border-white/[0.06] flex items-center gap-1 overflow-x-auto no-scrollbar">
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
            onClick={() => setFilter(tab.id)}
            className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
              filter === tab.id
                ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-[#8E8E98] dark:hover:text-white dark:hover:bg-white/[0.04]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && items.length === 0 ? (
        <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-10 px-3.5 flex items-center justify-between animate-pulse"
            >
              <div className="h-3 w-24 rounded bg-slate-200 dark:bg-white/[0.08]" />
              <div className="h-3 w-16 rounded bg-slate-200 dark:bg-white/[0.06]" />
              <div className="h-3 w-12 rounded bg-slate-200 dark:bg-white/[0.06]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-4 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadRadar}
            className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-900 dark:bg-white/[0.08] dark:text-white text-[11px]"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-4 text-xs text-slate-500 dark:text-[#71717A] text-center">
          No Solana tokens matched "{search || filter}".
        </div>
      ) : (
        <div
          className={`divide-y divide-slate-100 dark:divide-white/[0.05] overflow-y-auto ${
            compact ? "max-h-48" : "max-h-72"
          }`}
        >
          {filtered.slice(0, 14).map((item) => {
            const pos = item.change24hPct >= 0;
            return (
              <div
                key={item.id}
                className="min-h-[40px] px-3.5 py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors text-xs tabular-nums"
              >
                <button
                  type="button"
                  onClick={() => onSelectToken(item)}
                  className="flex items-center gap-2 min-w-0 text-left flex-1"
                >
                  <span className="font-semibold text-slate-900 dark:text-white truncate">
                    {item.symbol}
                  </span>
                  {item.isTrending && (
                    <Flame className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
                  )}
                  <span className="text-[11px] text-slate-500 dark:text-[#71717A] truncate hidden sm:inline">
                    {item.name}
                  </span>
                </button>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-slate-700 dark:text-[#E4E4E7] font-mono text-[11px]">
                    {formatPriceUsd(item.priceUsd)}
                  </span>
                  <span
                    className={`w-14 text-right font-mono text-[11px] font-medium ${
                      pos
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }`}
                  >
                    {pos ? "+" : ""}
                    {item.change24hPct.toFixed(1)}%
                  </span>
                  <span className="hidden sm:inline w-14 text-right text-slate-500 dark:text-[#71717A] text-[11px]">
                    {formatCompactUsd(item.volume24hUsd)}
                  </span>

                  <div className="flex items-center gap-1">
                    {onSafetyCheckToken && (
                      <button
                        type="button"
                        onClick={() => onSafetyCheckToken(item)}
                        title={`Run CoinGecko + Jupiter safety check on ${item.symbol}`}
                        className="min-h-[26px] px-2 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[10px] font-medium text-slate-700 hover:text-slate-900 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:border-white/[0.08] dark:text-[#D4D4D8] dark:hover:text-white flex items-center gap-1"
                      >
                        <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        <span>Check</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectToken(item)}
                      className="min-h-[26px] px-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-[10px] font-semibold"
                    >
                      Load
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="px-3.5 py-1.5 border-t border-slate-100 dark:border-white/[0.06] text-[10px] text-slate-500 dark:text-[#71717A] flex items-center justify-between">
        <span>Data by CoinGecko API</span>
        <span>{filtered.length} assets</span>
      </div>
    </div>
  );
}
