import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CandlestickChart,
  Flame,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Wallet as WalletIcon,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchSolanaRadarData, normalizeCoinId } from "../services/coingecko";
import { runMemeResearch } from "../services/memeResearch";
import {
  fetchSolanaLivePrices,
  fetchSolanaNewLaunches,
  isValidSolanaMintFormat,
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
  WalletContextData,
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
  pairAddress?: string;
  launchItem?: SolanaLaunchItem;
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
  onScanMint: (mint: string) => void;
  onOpenChart: (target: ChartModalTarget) => void;
  portfolio: PortfolioSnapshot;
  refreshingPortfolio: boolean;
  onRefreshPortfolio: (liveMintPrices?: Record<string, number>) => Promise<void>;
  walletContext: WalletContextData;
  onAuditWallet: (ctx: WalletContextData) => void;
  onOpenMandateDrawer: () => void;
  onOpenAuthGate: () => void;
  isOccluded?: boolean;
  compactSplit?: boolean;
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

const SCANNER_TIP_KEY = "henzy_scanner_tip_dismissed_v1";

function readTipDismissed(): boolean {
  try {
    return localStorage.getItem(SCANNER_TIP_KEY) === "1";
  } catch {
    return false;
  }
}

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

function isLaunchUnchanged(a: SolanaLaunchItem, b: SolanaLaunchItem): boolean {
  return (
    a.priceUsd === b.priceUsd &&
    a.liquidityUsd === b.liquidityUsd &&
    a.fdvUsd === b.fdvUsd &&
    a.marketCapUsd === b.marketCapUsd &&
    a.volume24hUsd === b.volume24hUsd &&
    a.volume1hUsd === b.volume1hUsd &&
    a.priceChange5m === b.priceChange5m &&
    a.priceChange1h === b.priceChange1h &&
    a.priceChange6h === b.priceChange6h &&
    a.priceChange24h === b.priceChange24h &&
    a.txns5m?.buys === b.txns5m?.buys &&
    a.txns5m?.sells === b.txns5m?.sells &&
    a.txns1h.buys === b.txns1h.buys &&
    a.txns1h.sells === b.txns1h.sells &&
    a.txns24h?.buys === b.txns24h?.buys &&
    a.txns24h?.sells === b.txns24h?.sells &&
    a.pairAgeHours === b.pairAgeHours &&
    a.boostsCount === b.boostsCount
  );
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

const CaQuickScanBar = memo(function CaQuickScanBar({
  onScanMint,
  onSelectToken,
}: {
  onScanMint: (mint: string) => void;
  onSelectToken: (target: InspectedTokenTarget) => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    if (!q || resolving) return;
    setError(null);

    if (isValidSolanaMintFormat(q)) {
      onScanMint(q);
      setValue("");
      return;
    }

    setResolving(true);
    try {
      const rep = await runMemeResearch(q);
      if (rep.found && rep.mint) {
        onSelectToken({
          mint: rep.mint,
          coinId: normalizeCoinId(rep.symbol),
          symbol: rep.symbol,
          name: rep.name,
          priceUsd: rep.priceUsd,
          defaultTab: "rug",
        });
        setValue("");
      } else {
        setError("Enter a valid Solana mint address or active ticker.");
      }
    } catch {
      setError("Could not resolve ticker. Paste the full mint address.");
    } finally {
      setResolving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-center gap-1.5 flex-1 min-w-[200px] max-w-md"
    >
      <div className="relative flex-1 min-w-0">
        <ShieldAlert className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder={error || "Paste Solana mint or ticker to audit..."}
          aria-label="Paste Solana contract address or ticker"
          className={`w-full min-h-[32px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border text-xs font-mono text-slate-900 dark:text-white placeholder:font-sans focus:outline-none ${
            error
              ? "border-red-400 dark:border-red-500/60 placeholder:text-red-600 dark:placeholder:text-red-300"
              : "border-slate-200 dark:border-white/[0.1] placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:border-slate-400 dark:focus:border-white/30"
          }`}
        />
      </div>
      <button
        type="submit"
        disabled={resolving || !value.trim()}
        className="min-h-[32px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
      >
        {resolving && <Loader2 className="w-3 h-3 animate-spin" />}
        <span>Audit</span>
      </button>
    </form>
  );
});

const LaunchTableRow = memo(function LaunchTableRow({
  item,
  index,
  isSelected,
  isNewArrival,
  priceFlash,
  riskScore,
  compactSplit,
  onSelectToken,
  onOpenChart,
}: {
  item: SolanaLaunchItem;
  index: number;
  isSelected: boolean;
  isNewArrival: boolean;
  priceFlash: "up" | "down" | undefined;
  riskScore: number | undefined;
  compactSplit: boolean;
  onSelectToken: (target: InspectedTokenTarget) => void;
  onOpenChart: (target: ChartModalTarget) => void;
}) {
  const total1hTxns = item.txns1h.buys + item.txns1h.sells;
  const buyWidth =
    total1hTxns > 0
      ? Math.round((item.txns1h.buys / total1hTxns) * 64)
      : 32;

  const handleSelect = () => {
    onSelectToken({
      mint: item.mint,
      coinId: normalizeCoinId(item.symbol),
      symbol: item.symbol,
      name: item.name,
      priceUsd: item.priceUsd,
      launchItem: item,
      defaultTab: "rug",
    });
  };

  return (
    <tr
      onClick={handleSelect}
      className={`dex-row cursor-pointer transition-colors duration-150 ${
        isSelected
          ? "bg-slate-100 dark:bg-white/[0.08]"
          : isNewArrival
            ? "bg-emerald-500/[0.07] dark:bg-emerald-500/[0.1] hover:bg-emerald-500/[0.12]"
            : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
      }`}
    >
      <td className="py-2 pl-3 sm:pl-4 pr-2 max-w-[220px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-[#71717A] w-5 shrink-0">
            {index + 1}
          </span>
          {item.iconUrl ? (
            <img
              src={item.iconUrl}
              alt=""
              width={24}
              height={24}
              className="w-6 h-6 rounded-full object-cover bg-slate-100 dark:bg-white/[0.06] shrink-0"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-white/[0.1] text-[10px] font-bold text-slate-700 dark:text-white flex items-center justify-center shrink-0">
              {item.symbol.slice(0, 2)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {item.symbol}
              </span>
              {!compactSplit && (
                <span className="text-[11px] text-slate-400 dark:text-[#71717A] truncate">
                  / SOL
                </span>
              )}
              {isNewArrival && (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                  · New
                </span>
              )}
              {item.boostsCount > 0 && (
                <span
                  title={`${item.boostsCount} active DexScreener boosts`}
                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300 tabular-nums shrink-0"
                >
                  <Flame className="w-3 h-3" />
                  {item.boostsCount}
                </span>
              )}
              {riskScore !== undefined && (
                <span
                  className={`text-[10px] font-mono font-semibold tabular-nums shrink-0 ${scoreColor(
                    riskScore
                  )}`}
                  title={`Cached rug score: ${riskScore}/100`}
                >
                  · {riskScore}/100
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate">
              {item.name} · {item.dexId}
            </div>
          </div>
        </div>
      </td>

      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
        {formatAge(item.pairAgeHours)}
      </td>

      <td
        className={`py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap transition-colors duration-200 ${
          priceFlash === "up"
            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            : priceFlash === "down"
              ? "bg-red-500/15 text-red-700 dark:text-red-300"
              : "text-slate-900 dark:text-white"
        }`}
      >
        {formatPriceUsd(item.priceUsd)}
      </td>

      {!compactSplit && (
        <td
          className={`hidden xl:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
            item.priceChange5m
          )}`}
        >
          {formatPct(item.priceChange5m)}
        </td>
      )}

      <td
        className={`py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
          item.priceChange1h
        )}`}
      >
        {formatPct(item.priceChange1h)}
      </td>

      {!compactSplit && (
        <td
          className={`hidden 2xl:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
            item.priceChange6h
          )}`}
        >
          {formatPct(item.priceChange6h)}
        </td>
      )}

      {!compactSplit && (
        <td
          className={`hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
            item.priceChange24h
          )}`}
        >
          {formatPct(item.priceChange24h)}
        </td>
      )}

      {!compactSplit && (
        <td className="hidden lg:table-cell py-2 px-2 text-right tabular-nums whitespace-nowrap">
          <div className="inline-flex flex-col items-end gap-1">
            <span className="font-mono text-[11px] text-slate-700 dark:text-[#D4D4D8]">
              {total1hTxns.toLocaleString()}
            </span>
            <svg
              width="64"
              height="4"
              viewBox="0 0 64 4"
              className="rounded-full overflow-hidden"
              aria-hidden="true"
            >
              <rect
                x="0"
                y="0"
                width="64"
                height="4"
                className="fill-red-500/35 dark:fill-red-500/45"
              />
              <rect
                x="0"
                y="0"
                width={buyWidth}
                height="4"
                className="fill-emerald-500 dark:fill-emerald-400"
              />
            </svg>
          </div>
        </td>
      )}

      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-800 dark:text-[#E4E4E7] whitespace-nowrap">
        {formatCompactUsd(item.liquidityUsd)}
      </td>

      <td
        className={`${
          compactSplit ? "hidden 2xl:table-cell" : "hidden sm:table-cell"
        } py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-[#D4D4D8] whitespace-nowrap`}
      >
        {formatCompactUsd(item.volume24hUsd)}
      </td>

      {!compactSplit && (
        <td className="hidden md:table-cell py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
          {formatCompactUsd(item.marketCapUsd || item.fdvUsd)}
        </td>
      )}

      <td className="py-2 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap">
        <div className="inline-flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenChart({
                mint: item.mint,
                pairAddress: item.pairAddress,
                launchItem: item,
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
            {!compactSplit && <span className="hidden xl:inline">Chart</span>}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSelect();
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
});

const RadarTableRow = memo(function RadarTableRow({
  item,
  isSelected,
  priceFlash,
  riskScore,
  compactSplit,
  onSelectToken,
  onOpenChart,
}: {
  item: SolanaRadarItem;
  isSelected: boolean;
  priceFlash: "up" | "down" | undefined;
  riskScore: number | undefined;
  compactSplit: boolean;
  onSelectToken: (target: InspectedTokenTarget) => void;
  onOpenChart: (target: ChartModalTarget) => void;
}) {
  const handleSelect = () => {
    onSelectToken({
      mint: item.mint,
      coinId: item.id,
      symbol: item.symbol,
      name: item.name,
      priceUsd: item.priceUsd,
      defaultTab: item.mint ? "rug" : "swap",
    });
  };

  return (
    <tr
      onClick={handleSelect}
      className={`dex-row cursor-pointer transition-colors duration-150 ${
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
              <span className="font-semibold text-slate-900 dark:text-white">
                {item.symbol}
              </span>
              {item.isTrending && (
                <Flame className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
              )}
              {riskScore !== undefined && (
                <span
                  className={`text-[10px] font-mono font-semibold tabular-nums ${scoreColor(
                    riskScore
                  )}`}
                >
                  · {riskScore}/100
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate">
              {item.name} · {item.category === "meme" ? "Meme" : "Solana SPL"}
            </div>
          </div>
        </div>
      </td>

      {!compactSplit && (
        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500 dark:text-[#8E8E98]">
          {item.marketCapRank ? `#${item.marketCapRank}` : "—"}
        </td>
      )}

      <td
        className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap transition-colors duration-200 ${
          priceFlash === "up"
            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            : priceFlash === "down"
              ? "bg-red-500/15 text-red-700 dark:text-red-300"
              : "text-slate-900 dark:text-white"
        }`}
      >
        {formatPriceUsd(item.priceUsd)}
      </td>

      <td
        className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${pctColor(
          item.change24hPct
        )}`}
      >
        {formatPct(item.change24hPct)}
      </td>

      <td
        className={`${
          compactSplit ? "hidden xl:table-cell" : "hidden sm:table-cell"
        } py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-[#D4D4D8] whitespace-nowrap`}
      >
        {formatCompactUsd(item.volume24hUsd)}
      </td>

      {!compactSplit && (
        <td className="hidden md:table-cell py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-[#A1A1AA] whitespace-nowrap">
          {formatCompactUsd(item.marketCapUsd)}
        </td>
      )}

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
            aria-label={`Open ${item.symbol} chart`}
            className="min-h-[28px] px-2 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] inline-flex items-center gap-1 whitespace-nowrap"
          >
            <CandlestickChart className="w-3 h-3" />
            {!compactSplit && <span className="hidden lg:inline">Chart</span>}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSelect();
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
});

export const DexScreenerTable = memo(function DexScreenerTable({
  activeFeed,
  onFeedChange,
  selectedMint,
  selectedSymbol,
  onSelectToken,
  onScanMint,
  onOpenChart,
  portfolio,
  refreshingPortfolio,
  onRefreshPortfolio,
  walletContext,
  onAuditWallet,
  onOpenMandateDrawer,
  onOpenAuthGate,
  isOccluded = false,
  compactSplit = false,
  studioProps,
}: DexScreenerTableProps) {
  // Launches state (default live feed)
  const [launches, setLaunches] = useState<SolanaLaunchItem[]>([]);
  const [launchesLoading, setLaunchesLoading] = useState(true);
  const [launchesError, setLaunchesError] = useState<string | null>(null);
  const [launchesFetchedAt, setLaunchesFetchedAt] = useState<string | null>(
    null
  );
  const [launchFilter, setLaunchFilter] = useState<LaunchSubFilter>("all");
  const [minLiq, setMinLiq] = useState<number>(0);
  const [launchQuery, setLaunchQuery] = useState("");
  const [launchSortKey, setLaunchSortKey] =
    useState<LaunchSortKey>("volume24h");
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

  // Dismissible first-visit newcomer hint
  const [tipDismissed, setTipDismissed] = useState<boolean>(readTipDismissed);

  // Cached Rug Scores keyed by mint for inline table visibility
  const [rugCacheMap, setRugCacheMap] = useState<Map<string, SolanaRugAnalysis>>(
    () => new Map(loadRecentRugScans().map((s) => [s.mint, s]))
  );

  // Live auto-refresh controls + batched directional tick flashes + batched new arrival highlights
  const [isLiveStream, setIsLiveStream] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document !== "undefined" ? !document.hidden : true
  );
  const [priceFlashMap, setPriceFlashMap] = useState<
    Record<string, "up" | "down">
  >({});
  const [newArrivalSet, setNewArrivalSet] = useState<Set<string>>(
    () => new Set()
  );

  const prevPricesRef = useRef<Map<string, number>>(new Map());
  const knownMintsRef = useRef<Set<string>>(new Set());
  const initialLaunchLoadedRef = useRef(false);
  const launchesInFlightRef = useRef(false);
  const pricesTickInFlightRef = useRef(false);

  // Single rolling sweep timer for price flashes and new arrivals
  const flashEntriesRef = useRef<
    Map<string, { dir: "up" | "down"; expiresAt: number }>
  >(new Map());
  const flashSweepTimerRef = useRef<number | null>(null);
  const arrivalEntriesRef = useRef<Map<string, number>>(new Map());
  const arrivalSweepTimerRef = useRef<number | null>(null);

  const scheduleFlashSweep = useCallback(() => {
    if (flashSweepTimerRef.current !== null) {
      window.clearTimeout(flashSweepTimerRef.current);
      flashSweepTimerRef.current = null;
    }
    const entries = flashEntriesRef.current;
    if (entries.size === 0) return;
    let earliest = Infinity;
    for (const val of entries.values()) {
      if (val.expiresAt < earliest) earliest = val.expiresAt;
    }
    const delay = Math.max(40, earliest - Date.now());
    flashSweepTimerRef.current = window.setTimeout(() => {
      flashSweepTimerRef.current = null;
      const now = Date.now();
      let changed = false;
      for (const [k, v] of entries.entries()) {
        if (v.expiresAt <= now) {
          entries.delete(k);
          changed = true;
        }
      }
      if (changed) {
        const next: Record<string, "up" | "down"> = {};
        for (const [k, v] of entries.entries()) {
          next[k] = v.dir;
        }
        setPriceFlashMap(next);
      }
      if (entries.size > 0) {
        scheduleFlashSweep();
      }
    }, delay);
  }, []);

  const batchPriceFlashes = useCallback(
    (updates: Array<{ key: string; prev: number; next: number }>) => {
      if (updates.length === 0) return;
      const now = Date.now();
      const entries = flashEntriesRef.current;
      let changed = false;
      for (const { key, prev, next } of updates) {
        if (
          !Number.isFinite(prev) ||
          !Number.isFinite(next) ||
          prev <= 0 ||
          next <= 0
        ) {
          continue;
        }
        if (Math.abs(next - prev) / prev < 1e-6) continue;
        const dir: "up" | "down" = next > prev ? "up" : "down";
        entries.set(key, { dir, expiresAt: now + 850 });
        changed = true;
      }
      if (!changed) return;
      const snapshot: Record<string, "up" | "down"> = {};
      for (const [k, v] of entries.entries()) {
        snapshot[k] = v.dir;
      }
      setPriceFlashMap(snapshot);
      scheduleFlashSweep();
    },
    [scheduleFlashSweep]
  );

  const scheduleArrivalSweep = useCallback(() => {
    if (arrivalSweepTimerRef.current !== null) {
      window.clearTimeout(arrivalSweepTimerRef.current);
      arrivalSweepTimerRef.current = null;
    }
    const entries = arrivalEntriesRef.current;
    if (entries.size === 0) return;
    let earliest = Infinity;
    for (const exp of entries.values()) {
      if (exp < earliest) earliest = exp;
    }
    const delay = Math.max(100, earliest - Date.now());
    arrivalSweepTimerRef.current = window.setTimeout(() => {
      arrivalSweepTimerRef.current = null;
      const now = Date.now();
      let changed = false;
      for (const [mint, exp] of entries.entries()) {
        if (exp <= now) {
          entries.delete(mint);
          changed = true;
        }
      }
      if (changed) {
        setNewArrivalSet(new Set(entries.keys()));
      }
      if (entries.size > 0) {
        scheduleArrivalSweep();
      }
    }, delay);
  }, []);

  const batchNewArrivals = useCallback(
    (mints: string[]) => {
      if (mints.length === 0) return;
      const expiresAt = Date.now() + 9_000;
      const entries = arrivalEntriesRef.current;
      for (const mint of mints) {
        entries.set(mint, expiresAt);
      }
      setNewArrivalSet(new Set(entries.keys()));
      scheduleArrivalSweep();
    },
    [scheduleArrivalSweep]
  );

  useEffect(() => {
    const onVis = () => setIsTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (flashSweepTimerRef.current !== null) {
        window.clearTimeout(flashSweepTimerRef.current);
      }
      if (arrivalSweepTimerRef.current !== null) {
        window.clearTimeout(arrivalSweepTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let lastSig = "";
    const syncScans = () => {
      const scans = loadRecentRugScans();
      const sig = scans
        .map((s) => `${s.mint}:${s.verdict.riskScore}`)
        .join("|");
      if (sig === lastSig) return;
      lastSig = sig;
      setRugCacheMap(new Map(scans.map((s) => [s.mint, s])));
    };
    window.addEventListener("henzy-state-updated", syncScans);
    window.addEventListener("henzy-rug-scan-saved", syncScans);
    return () => {
      window.removeEventListener("henzy-state-updated", syncScans);
      window.removeEventListener("henzy-rug-scan-saved", syncScans);
    };
  }, []);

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
  }, [
    launches,
    launchFilter,
    minLiq,
    launchQuery,
    launchSortKey,
    launchSortDir,
  ]);

  // Mutable refs keep 5s price ticks & 15s discovery timers rock-steady without re-subscribing
  const launchesRef = useRef(launches);
  launchesRef.current = launches;
  const visibleLaunchesRef = useRef(visibleLaunches);
  visibleLaunchesRef.current = visibleLaunches;
  const selectedMintRef = useRef(selectedMint);
  selectedMintRef.current = selectedMint;
  const positionsRef = useRef(portfolio.positions);
  positionsRef.current = portfolio.positions;
  const onRefreshPortfolioRef = useRef(onRefreshPortfolio);
  onRefreshPortfolioRef.current = onRefreshPortfolio;
  const activeFeedRef = useRef(activeFeed);
  activeFeedRef.current = activeFeed;

  const loadLaunches = useCallback(
    async (opts?: { background?: boolean; forceFresh?: boolean }) => {
      if (launchesInFlightRef.current) return;
      launchesInFlightRef.current = true;
      const background = Boolean(opts?.background);
      if (!background) {
        setLaunchesLoading(true);
        setLaunchesError(null);
      }
      try {
        const res = await fetchSolanaNewLaunches({
          forceFresh: opts?.forceFresh,
        });
        const incoming = res.items;

        const isSubsequentDiscovery = initialLaunchLoadedRef.current;
        const flashes: Array<{ key: string; prev: number; next: number }> = [];
        const arrivals: string[] = [];

        for (const item of incoming) {
          const prevPx = prevPricesRef.current.get(item.mint);
          if (prevPx !== undefined) {
            flashes.push({ key: item.mint, prev: prevPx, next: item.priceUsd });
          }
          prevPricesRef.current.set(item.mint, item.priceUsd);

          if (isSubsequentDiscovery && !knownMintsRef.current.has(item.mint)) {
            arrivals.push(item.mint);
          }
          knownMintsRef.current.add(item.mint);
        }
        initialLaunchLoadedRef.current = true;

        batchPriceFlashes(flashes);
        batchNewArrivals(arrivals);

        setLaunches((prev) => {
          if (prev.length === 0) return incoming;
          const prevByMint = new Map(prev.map((it) => [it.mint, it]));
          const incomingByMint = new Map<string, SolanaLaunchItem>();
          let anyChanged = false;

          const merged: SolanaLaunchItem[] = incoming.map((inc, i) => {
            incomingByMint.set(inc.mint, inc);
            const existing = prevByMint.get(inc.mint);
            if (existing && isLaunchUnchanged(existing, inc)) {
              if (prev[i]?.mint !== existing.mint) anyChanged = true;
              return existing;
            }
            anyChanged = true;
            return inc;
          });

          const curSelected = selectedMintRef.current;
          const curPositions = positionsRef.current;
          for (const old of prev) {
            if (incomingByMint.has(old.mint)) continue;
            const heldOrSelected =
              old.mint === curSelected ||
              curPositions.some((p) => p.mint === old.mint);
            if (heldOrSelected || merged.length < 48) {
              if (prev[merged.length]?.mint !== old.mint) anyChanged = true;
              merged.push(old);
            } else {
              anyChanged = true;
            }
          }

          if (!anyChanged && merged.length === prev.length) {
            return prev;
          }
          return merged;
        });
        setLaunchesFetchedAt(res.fetchedAt);
        setLaunchesError(null);
      } catch (err) {
        if (!background) {
          setLaunchesError(
            err instanceof Error
              ? err.message
              : "Unable to load live Solana DEX pairs."
          );
        }
      } finally {
        launchesInFlightRef.current = false;
        if (!background) {
          setLaunchesLoading(false);
        }
      }
    },
    [batchNewArrivals, batchPriceFlashes]
  );

  const loadRadar = useCallback(
    async (opts?: { background?: boolean; forceFresh?: boolean }) => {
      const background = Boolean(opts?.background);
      if (!background) {
        setRadarLoading(true);
        setRadarError(null);
      }
      try {
        const res = await fetchSolanaRadarData({
          forceFresh: opts?.forceFresh,
        });
        const flashes: Array<{ key: string; prev: number; next: number }> = [];
        for (const item of res.items) {
          const key = `radar:${item.id}`;
          const prevPx = prevPricesRef.current.get(key);
          if (prevPx !== undefined) {
            flashes.push({ key, prev: prevPx, next: item.priceUsd });
          }
          prevPricesRef.current.set(key, item.priceUsd);
        }
        batchPriceFlashes(flashes);
        setRadarItems((prev) => {
          if (prev.length === 0) return res.items;
          const prevById = new Map(prev.map((it) => [it.id, it]));
          let anyChanged = prev.length !== res.items.length;
          const next = res.items.map((item, i) => {
            const existing = prevById.get(item.id);
            if (
              existing &&
              existing.priceUsd === item.priceUsd &&
              existing.change24hPct === item.change24hPct &&
              existing.volume24hUsd === item.volume24hUsd &&
              existing.marketCapUsd === item.marketCapUsd &&
              existing.marketCapRank === item.marketCapRank
            ) {
              if (prev[i]?.id !== existing.id) anyChanged = true;
              return existing;
            }
            anyChanged = true;
            return item;
          });
          return anyChanged ? next : prev;
        });
        setRadarFetchedAt(res.fetched_at);
        setRadarError(null);
      } catch (err) {
        if (!background) {
          setRadarError(
            err instanceof Error ? err.message : "Unable to load Solana radar."
          );
        }
      } finally {
        if (!background) {
          setRadarLoading(false);
        }
      }
    },
    [batchPriceFlashes]
  );

  useEffect(() => {
    void loadLaunches();
  }, [loadLaunches]);

  useEffect(() => {
    if (activeFeed === "trending" && radarItems.length === 0 && !radarLoading) {
      void loadRadar();
    }
  }, [activeFeed, radarItems.length, radarLoading, loadRadar]);

  // 5-second live price ticker (syncs visible launches, audit drawer & open paper positions)
  const runLivePriceTick = useCallback(
    async (forceFresh = false) => {
      if (pricesTickInFlightRef.current) return;
      const curSelected = selectedMintRef.current;
      const curPositions = positionsRef.current;
      const curVisible = visibleLaunchesRef.current;
      const curLaunches = launchesRef.current;

      const mintSet = new Set<string>();
      if (curSelected) mintSet.add(curSelected);
      for (const pos of curPositions) {
        if (pos.mint) mintSet.add(pos.mint);
      }
      for (const it of curVisible) {
        if (mintSet.size >= 30) break;
        mintSet.add(it.mint);
      }
      for (const it of curLaunches) {
        if (mintSet.size >= 30) break;
        mintSet.add(it.mint);
      }

      const mintsToPoll = Array.from(mintSet);
      if (mintsToPoll.length === 0) return;

      pricesTickInFlightRef.current = true;
      try {
        const res = await fetchSolanaLivePrices(mintsToPoll, { forceFresh });
        const ticks = res.prices;
        if (Object.keys(ticks).length === 0) return;

        const priceMapForPositions: Record<string, number> = {};
        const flashes: Array<{ key: string; prev: number; next: number }> = [];

        for (const [mint, tick] of Object.entries(ticks)) {
          priceMapForPositions[mint] = tick.priceUsd;
          const prevPx = prevPricesRef.current.get(mint);
          if (prevPx !== undefined) {
            flashes.push({ key: mint, prev: prevPx, next: tick.priceUsd });
          }
          prevPricesRef.current.set(mint, tick.priceUsd);
        }

        let positionPriceMoved = false;
        for (const pos of curPositions) {
          const nextPx = pos.mint ? priceMapForPositions[pos.mint] : undefined;
          if (nextPx && pos.current_price > 0) {
            if (Math.abs(nextPx - pos.current_price) / pos.current_price >= 1e-6) {
              positionPriceMoved = true;
              flashes.push({
                key: `pos:${pos.coin_id}`,
                prev: pos.current_price,
                next: nextPx,
              });
            }
          }
        }

        batchPriceFlashes(flashes);

        setLaunches((prev) => {
          let anyChanged = false;
          const next = prev.map((item) => {
            const tick = ticks[item.mint];
            if (!tick) return item;
            const candidate: SolanaLaunchItem = {
              ...item,
              priceUsd: tick.priceUsd,
              liquidityUsd: tick.liquidityUsd || item.liquidityUsd,
              fdvUsd: tick.fdvUsd || item.fdvUsd,
              marketCapUsd: tick.marketCapUsd || item.marketCapUsd,
              volume24hUsd: tick.volume24hUsd || item.volume24hUsd,
              volume1hUsd: tick.volume1hUsd || item.volume1hUsd,
              priceChange5m: tick.priceChange5m,
              priceChange1h: tick.priceChange1h,
              priceChange6h: tick.priceChange6h,
              priceChange24h: tick.priceChange24h,
              txns5m: tick.txns5m,
              txns1h: tick.txns1h,
              txns24h: tick.txns24h,
              pairAgeHours: tick.pairAgeHours ?? item.pairAgeHours,
            };
            if (isLaunchUnchanged(item, candidate)) return item;
            anyChanged = true;
            return candidate;
          });
          return anyChanged ? next : prev;
        });

        setLaunchesFetchedAt(res.fetchedAt);

        window.dispatchEvent(
          new CustomEvent("henzy-live-prices", {
            detail: {
              pricesByMint: priceMapForPositions,
              fetchedAt: res.fetchedAt,
            },
          })
        );

        if (positionPriceMoved) {
          void onRefreshPortfolioRef.current(priceMapForPositions);
        }
      } catch {
        // non-blocking background tick
      } finally {
        pricesTickInFlightRef.current = false;
      }
    },
    [batchPriceFlashes]
  );

  // Stable 5s price ticker + 15s launch/radar discovery (pauses when hidden, paused, or occluded by full-screen chat)
  const streamActive = isLiveStream && isTabVisible && !isOccluded;
  useEffect(() => {
    if (!streamActive) return;

    const priceTimer = window.setInterval(() => {
      void runLivePriceTick(false);
    }, 5_000);

    const discoveryTimer = window.setInterval(() => {
      if (activeFeedRef.current === "trending") {
        void loadRadar({ background: true });
      } else {
        void loadLaunches({ background: true });
      }
    }, 15_000);

    return () => {
      window.clearInterval(priceTimer);
      window.clearInterval(discoveryTimer);
    };
  }, [streamActive, loadLaunches, loadRadar, runLivePriceTick]);

  // Immediate catch-up tick when returning from hidden tab, full-screen chat, or Pause
  const prevStreamActiveRef = useRef(streamActive);
  useEffect(() => {
    if (streamActive && !prevStreamActiveRef.current) {
      void runLivePriceTick(false);
      if (activeFeedRef.current === "trending") {
        void loadRadar({ background: true });
      } else {
        void loadLaunches({ background: true });
      }
    }
    prevStreamActiveRef.current = streamActive;
  }, [streamActive, loadLaunches, loadRadar, runLivePriceTick]);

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

  const handleDismissTip = () => {
    setTipDismissed(true);
    try {
      localStorage.setItem(SCANNER_TIP_KEY, "1");
    } catch {
      // ignore storage quota failures
    }
  };

  const isScannerFeed = activeFeed === "launches" || activeFeed === "trending";
  const activeFetchedAt =
    activeFeed === "launches" ? launchesFetchedAt : radarFetchedAt;
  const activeCountLabel =
    activeFeed === "launches"
      ? `${visibleLaunches.length} pairs`
      : `${visibleRadar.length} assets`;

  return (
    <section className="flex-1 min-w-0 h-full flex flex-col bg-slate-50 dark:bg-black overflow-hidden">
      {/* Unified Scanner Toolbar (only shown for New Launches / Trending feeds) */}
      {isScannerFeed && (
        <div className="shrink-0 px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0A0A0D] space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] shrink-0">
              <button
                type="button"
                onClick={() => onFeedChange("launches")}
                className={`min-h-[28px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  activeFeed === "launches"
                    ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                    : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                }`}
              >
                New launches
              </button>
              <button
                type="button"
                onClick={() => onFeedChange("trending")}
                className={`min-h-[28px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  activeFeed === "trending"
                    ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                    : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                }`}
              >
                Trending
              </button>
            </div>

            <CaQuickScanBar
              onScanMint={onScanMint}
              onSelectToken={onSelectToken}
            />

            <div className="flex items-center gap-2 ml-auto text-[11px] text-slate-500 dark:text-[#8E8E98] tabular-nums shrink-0">
              <span className="hidden sm:inline whitespace-nowrap">
                {activeCountLabel}
                {!compactSplit && activeFetchedAt && (
                  <span className="font-mono">
                    {" "}
                    ·{" "}
                    {new Date(activeFetchedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setIsLiveStream((v) => !v)}
                title={
                  isLiveStream
                    ? "Live refresh active (5s prices, 15s discovery). Click to pause."
                    : "Live refresh paused. Click to resume."
                }
                className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  streamActive
                    ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/[0.06]"
                    : "border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#8E8E98] bg-slate-50 dark:bg-white/[0.04]"
                }`}
              >
                {isLiveStream ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>Live</span>
                    <Pause className="w-2.5 h-2.5 opacity-70" />
                  </>
                ) : (
                  <>
                    <Play className="w-2.5 h-2.5" />
                    <span>Paused</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeFeed === "launches") {
                    void loadLaunches({ forceFresh: true });
                    void runLivePriceTick(true);
                  } else {
                    void loadRadar({ forceFresh: true });
                  }
                }}
                disabled={
                  activeFeed === "launches" ? launchesLoading : radarLoading
                }
                aria-label="Refresh feed"
                title="Refresh now"
                className="min-h-[28px] min-w-[28px] px-2 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-white inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${
                    (activeFeed === "launches" ? launchesLoading : radarLoading)
                      ? "animate-spin"
                      : ""
                  }`}
                />
              </button>
            </div>
          </div>

          {activeFeed === "launches" ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "new", label: "New <48h" },
                      { id: "boosted", label: "Boosted" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setLaunchFilter(tab.id)}
                      className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                        launchFilter === tab.id
                          ? "bg-white dark:bg-[#18181D] text-slate-900 dark:text-white font-semibold"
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
                  className="min-h-[28px] px-2.5 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] focus:outline-none"
                >
                  <option value={0}>Any liquidity</option>
                  <option value={5000}>$5K+ liquidity</option>
                  <option value={25000}>$25K+ liquidity</option>
                  <option value={100000}>$100K+ liquidity</option>
                </select>
              </div>

              <div className="relative flex-1 sm:flex-initial sm:w-52 min-w-[150px]">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={launchQuery}
                  onChange={(e) => setLaunchQuery(e.target.value)}
                  placeholder="Filter pairs..."
                  aria-label="Filter visible pairs"
                  className="w-full min-h-[28px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/30"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: "all", label: "All flow" },
                    { id: "trending", label: "Trending" },
                    { id: "meme", label: "Memes" },
                    { id: "solana_ecosystem", label: "Solana SPL" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRadarFilter(tab.id)}
                    className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      radarFilter === tab.id
                        ? "bg-white dark:bg-[#18181D] text-slate-900 dark:text-white font-semibold"
                        : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 sm:flex-initial sm:w-52 min-w-[150px]">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={radarQuery}
                  onChange={(e) => setRadarQuery(e.target.value)}
                  placeholder="Filter assets..."
                  aria-label="Filter visible trending assets"
                  className="w-full min-h-[28px] pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/30"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* One-line dismissible newcomer tip */}
      {isScannerFeed && !selectedMint && !tipDismissed && (
        <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0D0D11] flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-[#A1A1AA]">
          <span>
            Click any pair or paste a Solana mint above to open its rug audit
            and paper swap drawer.
          </span>
          <button
            type="button"
            onClick={handleDismissTip}
            aria-label="Dismiss tip"
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:text-[#71717A] dark:hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* BODY: FEED 1 — LIVE NEW PAIRS & BOOSTED RUNNERS TABLE */}
      {activeFeed === "launches" && (
        <div className="flex-1 min-h-0 overflow-auto bg-white dark:bg-black">
          {launchesLoading && launches.length === 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[46px] px-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full bg-slate-200/80 dark:bg-white/[0.07]" />
                    <div className="space-y-1.5">
                      <div className="h-3 w-24 rounded bg-slate-200/80 dark:bg-white/[0.07]" />
                      <div className="h-2.5 w-32 rounded bg-slate-100 dark:bg-white/[0.04]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-6">
                    <div className="h-3 w-14 rounded bg-slate-200/70 dark:bg-white/[0.06]" />
                    <div className="h-3 w-12 rounded bg-slate-100 dark:bg-white/[0.04]" />
                    <div className="h-3 w-14 rounded bg-slate-100 dark:bg-white/[0.04]" />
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
                Retry live feed
              </button>
            </div>
          ) : launches.length === 0 ? (
            <div className="p-8 max-w-md mx-auto text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No live Solana pairs loaded yet
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8E8E98]">
                Upstream DexScreener and pool feeds returned an empty batch.
                Retry to fetch the latest pairs.
              </p>
              <button
                type="button"
                onClick={() => void loadLaunches()}
                className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
              >
                Retry live feed
              </button>
            </div>
          ) : visibleLaunches.length === 0 ? (
            <div className="p-8 max-w-md mx-auto text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No Solana pairs match your filters
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8E8E98]">
                Lower the minimum liquidity threshold or clear your search query
                to restore live pairs.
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
                Reset filters
              </button>
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0A0A0D] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-500 dark:text-[#8E8E98]">
                <tr>
                  <th className="py-2 pl-3 sm:pl-4 pr-2 whitespace-nowrap font-medium">
                    Token
                  </th>
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  {!compactSplit && (
                    <th className="hidden xl:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  {!compactSplit && (
                    <th className="hidden 2xl:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  {!compactSplit && (
                    <th className="hidden md:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  {!compactSplit && (
                    <th className="hidden lg:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
                      <button
                        type="button"
                        onClick={() => handleSortLaunches("txns")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        <span>1h txns</span>
                        <SortIcon
                          active={launchSortKey === "txns"}
                          dir={launchSortDir}
                        />
                      </button>
                    </th>
                  )}
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  <th
                    className={`${
                      compactSplit
                        ? "hidden 2xl:table-cell"
                        : "hidden sm:table-cell"
                    } py-2 px-2 text-right whitespace-nowrap font-medium`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSortLaunches("volume24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h vol</span>
                      <SortIcon
                        active={launchSortKey === "volume24h"}
                        dir={launchSortDir}
                      />
                    </button>
                  </th>
                  {!compactSplit && (
                    <th className="hidden md:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  <th className="py-2 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap font-medium">
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                {visibleLaunches.map((item, idx) => (
                  <LaunchTableRow
                    key={item.pairAddress || item.mint}
                    item={item}
                    index={idx}
                    isSelected={selectedMint === item.mint}
                    isNewArrival={newArrivalSet.has(item.mint)}
                    priceFlash={priceFlashMap[item.mint]}
                    riskScore={rugCacheMap.get(item.mint)?.verdict.riskScore}
                    compactSplit={compactSplit}
                    onSelectToken={onSelectToken}
                    onOpenChart={onOpenChart}
                  />
                ))}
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
                  className="h-[46px] px-4 flex items-center justify-between"
                >
                  <div className="h-3 w-36 rounded bg-slate-200/80 dark:bg-white/[0.07]" />
                  <div className="h-3 w-20 rounded bg-slate-100 dark:bg-white/[0.04]" />
                  <div className="h-3 w-16 rounded bg-slate-100 dark:bg-white/[0.04]" />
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
                Retry radar
              </button>
            </div>
          ) : visibleRadar.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-[#8E8E98]">
              No trending Solana assets matched &ldquo;
              {radarQuery || radarFilter}&rdquo;.
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0A0A0D] border-b border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-500 dark:text-[#8E8E98]">
                <tr>
                  <th className="py-2 pl-3 sm:pl-4 pr-2 whitespace-nowrap font-medium">
                    Token
                  </th>
                  {!compactSplit && (
                    <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  <th className="py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  <th
                    className={`${
                      compactSplit
                        ? "hidden xl:table-cell"
                        : "hidden sm:table-cell"
                    } py-2 px-2 text-right whitespace-nowrap font-medium`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSortRadar("volume24h")}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      <span>24h vol</span>
                      <SortIcon
                        active={radarSortKey === "volume24h"}
                        dir={radarSortDir}
                      />
                    </button>
                  </th>
                  {!compactSplit && (
                    <th className="hidden md:table-cell py-2 px-2 text-right whitespace-nowrap font-medium">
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
                  )}
                  <th className="py-2 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                {visibleRadar.map((item) => (
                  <RadarTableRow
                    key={item.id}
                    item={item}
                    isSelected={Boolean(
                      (item.mint && selectedMint === item.mint) ||
                        selectedSymbol === item.symbol
                    )}
                    priceFlash={priceFlashMap[`radar:${item.id}`]}
                    riskScore={
                      item.mint
                        ? rugCacheMap.get(item.mint)?.verdict.riskScore
                        : undefined
                    }
                    compactSplit={compactSplit}
                    onSelectToken={onSelectToken}
                    onOpenChart={onOpenChart}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* BODY: FEED 3 — UNIFIED POSITIONS, WALLET SUMMARY & RISK MANDATE ACCESS */}
      {activeFeed === "positions" && (
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 bg-slate-50 dark:bg-black">
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                  Positions
                </h1>
                <p className="text-xs text-slate-500 dark:text-[#8E8E98] mt-0.5">
                  Paper Solana holdings, execution history, and your risk
                  mandate.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onRefreshPortfolio()}
                  disabled={refreshingPortfolio}
                  className="min-h-[32px] px-3 rounded-lg bg-white hover:bg-slate-100 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-800 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      refreshingPortfolio ? "animate-spin" : ""
                    }`}
                  />
                  <span>Mark prices</span>
                </button>
                {walletContext.address ? (
                  <button
                    type="button"
                    onClick={() => onAuditWallet(walletContext)}
                    className="min-h-[32px] px-3 rounded-lg bg-white hover:bg-slate-100 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-800 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <WalletIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Audit wallet</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAuthGate}
                    className="min-h-[32px] px-3 rounded-lg bg-white hover:bg-slate-100 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-800 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <WalletIcon className="w-3.5 h-3.5 text-slate-500 dark:text-[#8E8E98]" />
                    <span>Link wallet</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenMandateDrawer}
                  className="min-h-[32px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Risk mandate</span>
                </button>
              </div>
            </div>

            {/* Flat hairline KPI strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-white/[0.08] tabular-nums">
              <div className="p-4">
                <div className="text-xs text-slate-500 dark:text-[#8E8E98]">
                  Total equity
                </div>
                <div className="mt-1 text-lg font-semibold font-mono text-slate-900 dark:text-white">
                  $
                  {portfolio.total_value.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs text-slate-500 dark:text-[#8E8E98]">
                  Paper cash
                </div>
                <div className="mt-1 text-lg font-semibold font-mono text-slate-900 dark:text-white">
                  $
                  {portfolio.cash.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs text-slate-500 dark:text-[#8E8E98]">
                  Total P&amp;L
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono ${pctColor(
                    portfolio.pnl_pct
                  )}`}
                >
                  {portfolio.pnl_usd >= 0 ? "+" : ""}$
                  {portfolio.pnl_usd.toFixed(2)}{" "}
                  <span className="text-xs font-medium">
                    ({formatPct(portfolio.pnl_pct)})
                  </span>
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs text-slate-500 dark:text-[#8E8E98]">
                  Linked wallet
                </div>
                {walletContext.address ? (
                  <div className="mt-1 flex items-baseline gap-2 min-w-0">
                    <span className="text-lg font-semibold font-mono text-slate-900 dark:text-white truncate">
                      $
                      {(walletContext.totalUsdValue ?? 0).toLocaleString(
                        undefined,
                        { maximumFractionDigits: 2 }
                      )}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-[#8E8E98] shrink-0">
                      {walletContext.address.slice(0, 4)}..
                      {walletContext.address.slice(-4)}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAuthGate}
                    className="mt-1 text-sm font-medium text-slate-700 hover:text-slate-900 dark:text-[#D4D4D8] dark:hover:text-white underline underline-offset-4 decoration-slate-300 dark:decoration-white/25"
                  >
                    Not linked
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                <span>
                  Open paper positions ({portfolio.positions.length})
                </span>
              </div>

              {portfolio.positions.length === 0 ? (
                <div className="p-8 text-center space-y-2.5 text-xs text-slate-500 dark:text-[#8E8E98]">
                  <p>
                    No open paper positions yet. Pick a pair from the scanner to
                    audit it and test a simulated swap.
                  </p>
                  <button
                    type="button"
                    onClick={() => onFeedChange("launches")}
                    className="min-h-[32px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-xs font-semibold"
                  >
                    Browse scanner
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#0A0A0D] border-b border-slate-200 dark:border-white/[0.06] text-[11px] font-medium text-slate-500 dark:text-[#8E8E98]">
                      <tr>
                        <th className="py-2 px-4 font-medium">Asset</th>
                        <th className="py-2 px-2 text-right font-medium">Qty</th>
                        <th className="py-2 px-2 text-right font-medium">
                          Entry
                        </th>
                        <th className="py-2 px-2 text-right font-medium">
                          Mark
                        </th>
                        <th className="py-2 px-2 text-right font-medium">
                          Value
                        </th>
                        <th className="py-2 px-2 text-right font-medium">
                          P&amp;L
                        </th>
                        <th className="py-2 px-4 text-right font-medium">
                          Actions
                        </th>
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
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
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
                          <td
                            className={`py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap transition-colors duration-200 ${
                              priceFlashMap[`pos:${pos.coin_id}`] === "up"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : priceFlashMap[`pos:${pos.coin_id}`] === "down"
                                  ? "bg-red-500/15 text-red-700 dark:text-red-300"
                                  : "text-slate-900 dark:text-white"
                            }`}
                          >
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
                </div>
              )}
            </div>

            {portfolio.trades.length > 0 && (
              <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] text-xs font-semibold text-slate-900 dark:text-white">
                  Recent paper executions ({portfolio.trades.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06] text-xs">
                  {portfolio.trades.slice(0, 15).map((t) => (
                    <div
                      key={t.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 tabular-nums"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-semibold text-[11px] capitalize ${
                            t.side === "buy"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-red-600 dark:text-red-400"
                          }`}
                        >
                          {t.side}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {t.symbol}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-[#8E8E98] truncate">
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
              onTabChange={(t) =>
                setStudioTab(t === "trade_desk" ? "briefs" : t)
              }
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
});
