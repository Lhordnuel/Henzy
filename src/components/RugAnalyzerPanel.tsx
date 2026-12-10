import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { normalizeCoinId } from "../services/coingecko";
import {
  analyzeSolanaTokenRugRisk,
  fetchGeminiHealth,
  isValidSolanaMintFormat,
  loadRecentRugScans,
} from "../services/rugAnalyzer";
import type {
  GeminiHealthDiagnostic,
  SolanaRugAnalysis,
} from "../types/henzy";

const QUICK_MINTS: Array<{ symbol: string; mint: string }> = [
  { symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { symbol: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { symbol: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { symbol: "POPCAT", mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr" },
  { symbol: "FARTCOIN", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump" },
  { symbol: "RAY", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
];

type DetailTab = "overview" | "holders" | "json";

interface RugAnalyzerPanelProps {
  initialMint?: string | null;
  onConsumeInitialMint?: () => void;
  compact?: boolean;
  onStagePaperSwap: (params: {
    symbol: string;
    name: string;
    coinId: string;
    mint: string;
    priceUsd: number;
    suggestedUsd: number;
  }) => void;
  onLoadChart: (params: {
    symbol: string;
    name: string;
    coinId: string;
    mint: string;
    priceUsd?: number;
  }) => void;
  onAskHenzy: (prompt: string) => void;
}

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
  if (hours === null || !Number.isFinite(hours)) return "Unknown";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

function dedupeErrorText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length >= 20) {
    const half = Math.floor(trimmed.length / 2);
    const first = trimmed.slice(0, half).trim();
    const second = trimmed.slice(half).trim();
    if (first === second) return first;
  }
  const parts = trimmed
    .split(/(?<=[.!?])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const part of parts) {
      if (!seen.has(part)) {
        seen.add(part);
        unique.push(part);
      }
    }
    return unique.join(" ");
  }
  return trimmed;
}

export function RugAnalyzerPanel({
  initialMint,
  onConsumeInitialMint,
  compact = false,
  onStagePaperSwap,
  onLoadChart,
  onAskHenzy,
}: RugAnalyzerPanelProps) {
  const [mintInput, setMintInput] = useState("");
  const [recentScans, setRecentScans] = useState<SolanaRugAnalysis[]>(() =>
    loadRecentRugScans()
  );
  const [analysis, setAnalysis] = useState<SolanaRugAnalysis | null>(
    () => loadRecentRugScans()[0] ?? null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");
  const [copiedMint, setCopiedMint] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [probingGemini, setProbingGemini] = useState(false);
  const [geminiProbe, setGeminiProbe] = useState<GeminiHealthDiagnostic | null>(
    null
  );

  const runScan = useCallback(
    async (targetMint: string, fresh = false) => {
      const cleaned = targetMint.trim();
      if (!isValidSolanaMintFormat(cleaned)) {
        setError(
          "Enter a valid Solana token mint address (Base58, 32-44 characters)."
        );
        return;
      }
      setMintInput(cleaned);
      setLoading(true);
      setError(null);
      setGeminiProbe(null);
      try {
        const res = await analyzeSolanaTokenRugRisk(cleaned, { fresh });
        setAnalysis(res);
        setRecentScans(loadRecentRugScans());
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Solana rug analysis failed.";
        setError(dedupeErrorText(msg));
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (initialMint && isValidSolanaMintFormat(initialMint)) {
      const target = initialMint.trim();
      onConsumeInitialMint?.();
      void runScan(target, false);
    }
  }, [initialMint, onConsumeInitialMint, runScan]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runScan(mintInput, false);
  };

  const handleProbeGemini = async () => {
    setProbingGemini(true);
    try {
      const diag = await fetchGeminiHealth(true);
      setGeminiProbe(diag);
    } catch (err) {
      setGeminiProbe({
        ok: false,
        hasGeminiKey: false,
        probe: {
          ok: false,
          error: err instanceof Error ? err.message : "Health probe failed.",
        },
      });
    } finally {
      setProbingGemini(false);
    }
  };

  const handleCopyMint = (mint: string) => {
    navigator.clipboard?.writeText(mint);
    setCopiedMint(true);
    setTimeout(() => setCopiedMint(false), 1600);
  };

  const handleCopyJson = (data: SolanaRugAnalysis) => {
    navigator.clipboard?.writeText(JSON.stringify(data, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1600);
  };

  const riskBadgeClasses = (level: SolanaRugAnalysis["verdict"]["riskLevel"]) => {
    if (level === "Low") {
      return "bg-emerald-500/12 text-emerald-700 border-emerald-500/30 dark:text-emerald-300";
    }
    if (level === "Medium") {
      return "bg-amber-500/12 text-amber-700 border-amber-500/30 dark:text-amber-300";
    }
    if (level === "High") {
      return "bg-orange-500/15 text-orange-700 border-orange-500/35 dark:text-orange-300";
    }
    return "bg-red-500/15 text-red-700 border-red-500/35 dark:text-red-300";
  };

  const scoreAccentClasses = (score: number) => {
    if (score < 25) return "text-emerald-600 dark:text-emerald-400";
    if (score < 50) return "text-amber-600 dark:text-amber-300";
    if (score < 75) return "text-orange-600 dark:text-orange-400";
    return "text-red-600 dark:text-red-400";
  };

  const total1hTxns = analysis
    ? analysis.market.txns1h.buys + analysis.market.txns1h.sells
    : 0;
  const buyPct1h =
    total1hTxns > 0 && analysis
      ? Math.round((analysis.market.txns1h.buys / total1hTxns) * 100)
      : 50;

  return (
    <div className="space-y-3">
      {/* CA Input & Quick Shortcuts */}
      <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-2.5">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={mintInput}
            onChange={(e) => setMintInput(e.target.value)}
            placeholder="Paste Solana mint address (CA) to audit..."
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.1] text-xs font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
          />
          <button
            type="submit"
            disabled={loading || !mintInput.trim()}
            className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>{loading ? "Auditing" : "Scan CA"}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_MINTS.map((q) => (
            <button
              key={q.mint}
              type="button"
              disabled={loading}
              onClick={() => void runScan(q.mint, false)}
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                analysis?.mint === q.mint
                  ? "bg-slate-900 text-white border-slate-900 dark:bg-[#F4F4F5] dark:text-black dark:border-[#F4F4F5] font-semibold"
                  : "bg-slate-50 dark:bg-black border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {q.symbol}
            </button>
          ))}
          {recentScans
            .filter((s) => !QUICK_MINTS.some((q) => q.mint === s.mint))
            .slice(0, 4)
            .map((s) => (
              <button
                key={s.mint}
                type="button"
                disabled={loading}
                onClick={() => {
                  setAnalysis(s);
                  setMintInput(s.mint);
                  setError(null);
                }}
                className={`min-h-[26px] px-2 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap tabular-nums ${
                  analysis?.mint === s.mint
                    ? "bg-slate-900 text-white border-slate-900 dark:bg-[#F4F4F5] dark:text-black dark:border-[#F4F4F5] font-semibold"
                    : "bg-slate-50 dark:bg-black border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {s.market.symbol} · {s.verdict.riskScore}
              </button>
            ))}
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-[#D4D4D8]">
            <Loader2 className="w-4 h-4 animate-spin text-slate-900 dark:text-white shrink-0" />
            <span>
              Querying Solana RPC authorities &amp; holders, CoinGecko market data, and Gemini rug analysis...
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
            <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
          </div>
        </div>
      )}

      {/* Error State + Live Gemini Connection Test */}
      {!loading && error && (
        <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-4 space-y-3 text-xs text-red-800 dark:text-red-200">
          <div className="flex items-start gap-2">
            <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">Rug Analysis Error</div>
              <p className="leading-relaxed">{dedupeErrorText(error)}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isValidSolanaMintFormat(mintInput) && (
              <button
                type="button"
                onClick={() => void runScan(mintInput, true)}
                className="min-h-[34px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Scan</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleProbeGemini}
              disabled={probingGemini}
              className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-black border border-red-300 dark:border-red-500/30 text-xs font-medium text-slate-900 dark:text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              {probingGemini ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wrench className="w-3.5 h-3.5" />
              )}
              <span>Test Gemini Connection</span>
            </button>
          </div>
          {geminiProbe && (
            <div className="rounded-xl bg-white/90 dark:bg-black/70 border border-slate-200 dark:border-white/[0.1] p-3 text-[11px] text-slate-800 dark:text-[#E4E4E7] space-y-1 tabular-nums">
              <div>
                Runtime: <strong>{geminiProbe.runtime || "unknown"}</strong> · Key Configured:{" "}
                <strong>{geminiProbe.hasGeminiKey ? "Yes" : "No"}</strong>
              </div>
              {geminiProbe.probe && (
                <div>
                  Live Probe:{" "}
                  <strong
                    className={
                      geminiProbe.probe.ok
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }
                  >
                    {geminiProbe.probe.ok ? "OK" : "FAILED"}
                  </strong>
                  {geminiProbe.probe.model ? ` (${geminiProbe.probe.model}, ${geminiProbe.probe.latencyMs ?? 0}ms)` : ""}
                  {geminiProbe.probe.error &&
                  dedupeErrorText(geminiProbe.probe.error) !== dedupeErrorText(error)
                    ? ` — ${dedupeErrorText(geminiProbe.probe.error)}`
                    : geminiProbe.probe.error
                      ? " — Same upstream busy error"
                      : ""}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && !analysis && (
        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-5 space-y-2 text-xs text-slate-600 dark:text-[#A1A1AA]">
          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-slate-700 dark:text-[#D4D4D8]" />
            <span>Solana AI Rug &amp; Risk Analyzer</span>
          </div>
          <p className="leading-relaxed">
            Paste any Solana SPL or Token-2022 mint address above to inspect mint/freeze authorities, top-20 holder concentration, LP depth, CoinGecko history, and receive a skeptical AI rug verdict with mandate-scaled position sizing.
          </p>
        </div>
      )}

      {/* Populated Analysis */}
      {!loading && analysis && (
        <div className="space-y-3">
          {/* Token Identity + Score Summary Header */}
          <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-slate-900 dark:text-white">
                    {analysis.market.symbol}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-[#8E8E98] truncate">
                    {analysis.market.name}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                      analysis.market.coingeckoIndexed
                        ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300"
                        : "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300"
                    }`}
                  >
                    {analysis.market.coingeckoIndexed
                      ? "CoinGecko Indexed"
                      : "Unindexed on CG"}
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-1 text-[11px] font-mono text-slate-500 dark:text-[#71717A] tabular-nums">
                  <span>
                    {analysis.mint.slice(0, 8)}...{analysis.mint.slice(-6)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyMint(analysis.mint)}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-white font-sans"
                  >
                    {copiedMint ? (
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedMint ? "Copied" : "Copy CA"}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right tabular-nums">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {formatPriceUsd(analysis.market.priceUsd)}
                  </div>
                  <div className="text-[11px] flex items-center justify-end gap-1.5">
                    {analysis.market.priceChange1hPct !== null && (
                      <span
                        className={
                          analysis.market.priceChange1hPct >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                        }
                      >
                        1h {analysis.market.priceChange1hPct >= 0 ? "+" : ""}
                        {analysis.market.priceChange1hPct.toFixed(1)}%
                      </span>
                    )}
                    {analysis.market.priceChange24hPct !== null && (
                      <span
                        className={
                          analysis.market.priceChange24hPct >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                        }
                      >
                        24h {analysis.market.priceChange24hPct >= 0 ? "+" : ""}
                        {analysis.market.priceChange24hPct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void runScan(analysis.mint, true)}
                  title="Fresh re-scan bypassing 45s cache"
                  className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-[11px] font-medium text-slate-900 dark:text-white flex items-center gap-1 whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-scan</span>
                </button>
              </div>
            </div>

            {/* AI Risk Verdict Block */}
            <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2.5 tabular-nums">
                  <span
                    className={`text-2xl font-bold tracking-tight ${scoreAccentClasses(
                      analysis.verdict.riskScore
                    )}`}
                  >
                    {analysis.verdict.riskScore}
                    <span className="text-xs font-medium text-slate-400 dark:text-[#71717A]">
                      /100
                    </span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${riskBadgeClasses(
                      analysis.verdict.riskLevel
                    )}`}
                  >
                    {analysis.verdict.riskLevel} Risk
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
                  Model: {analysis.sources.aiModel}
                </span>
              </div>

              <p className="text-xs font-semibold text-slate-900 dark:text-white leading-relaxed">
                {analysis.verdict.summary}
              </p>

              <p className="text-xs text-slate-700 dark:text-[#D4D4D8] leading-relaxed">
                {analysis.verdict.explanation}
              </p>

              {analysis.verdict.redFlags.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                    Key Red Flags
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-[#D4D4D8]">
                    {analysis.verdict.redFlags.map((flag, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                        <span>{flag}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {analysis.verdict.positiveSignals.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Mitigating Signals
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-[#D4D4D8]">
                    {analysis.verdict.positiveSignals.map((sig, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{sig}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  Recommendation:{" "}
                </span>
                <span className="text-slate-700 dark:text-[#E4E4E7]">
                  {analysis.verdict.recommendation}
                </span>
              </div>

              {analysis.verdict.dataQualityNotes.length > 0 && (
                <div className="text-[11px] text-slate-500 dark:text-[#71717A] leading-relaxed">
                  Data notes: {analysis.verdict.dataQualityNotes.join(" · ")}
                </div>
              )}
            </div>

            {/* Mandate Rug-Scaled Sizing Card */}
            <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Mandate Risk Sizing</span>
                </div>
                <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                  {analysis.sizing.recommendedUsd > 0
                    ? `$${analysis.sizing.recommendedUsd.toLocaleString()} (${analysis.sizing.portfolioPct}% port · ${analysis.sizing.scaleFactorPct}% scale)`
                    : "$0 — Do Not Enter"}
                </span>
              </div>

              <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
                {analysis.sizing.rationale}
              </p>

              {analysis.sizing.whitelistBlocked &&
                analysis.sizing.recommendedUsd > 0 && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                    Whitelist guard active — add{" "}
                    {analysis.market.coingeckoId ||
                      normalizeCoinId(analysis.market.symbol)}{" "}
                    or * in Portfolio &amp; Mandate before confirming a paper swap.
                  </div>
                )}

              <div
                className={`grid gap-2 ${
                  compact ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-3"
                }`}
              >
                <button
                  type="button"
                  disabled={analysis.sizing.recommendedUsd <= 0}
                  onClick={() =>
                    onStagePaperSwap({
                      symbol: analysis.market.symbol,
                      name: analysis.market.name,
                      coinId:
                        analysis.market.coingeckoId ||
                        normalizeCoinId(analysis.market.symbol),
                      mint: analysis.mint,
                      priceUsd: analysis.market.priceUsd,
                      suggestedUsd: analysis.sizing.recommendedUsd,
                    })
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  {analysis.sizing.recommendedUsd > 0
                    ? `Stage Paper ($${analysis.sizing.recommendedUsd})`
                    : "Blocked ($0)"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onLoadChart({
                      symbol: analysis.market.symbol,
                      name: analysis.market.name,
                      coinId:
                        analysis.market.coingeckoId ||
                        normalizeCoinId(analysis.market.symbol),
                      mint: analysis.mint,
                      priceUsd: analysis.market.priceUsd,
                    })
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-slate-100 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-900 dark:text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Load Chart</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskHenzy(
                      `Break down this rug audit for ${analysis.market.symbol} (${analysis.mint}): AI Rug Score ${analysis.verdict.riskScore}/100 (${analysis.verdict.riskLevel}), Liquidity ${formatCompactUsd(analysis.market.liquidityUsd)}, Mint revoked=${analysis.onChain.mintAuthorityRevoked}, Freeze revoked=${analysis.onChain.freezeAuthorityRevoked}, Non-pool top 10=${analysis.onChain.nonPoolTop10Pct}%. Should I skip or size $${analysis.sizing.recommendedUsd}?`
                    )
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-slate-100 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-900 dark:text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Ask Henzy</span>
                </button>
              </div>
            </div>

            {/* Sub-Tabs: Overview / Holders & On-Chain / JSON */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
              {(
                [
                  { id: "overview", label: "Pool & Market" },
                  { id: "holders", label: "Holders & RPC" },
                  { id: "json", label: "Structured JSON" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTab(t.id)}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] font-medium whitespace-nowrap ${
                    detailTab === t.id
                      ? "bg-white dark:bg-[#141418] text-slate-900 dark:text-white font-semibold shadow-xs dark:shadow-none"
                      : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Sub-Tab 1: Pool & Market */}
            {detailTab === "overview" && (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-3">
                  <div className="text-[11px] text-slate-500 dark:text-[#71717A] mb-0.5">
                    LP &amp; Pool Status
                  </div>
                  <div className="font-medium text-slate-900 dark:text-white">
                    {analysis.onChain.lpStatus.summary}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Liquidity
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatCompactUsd(analysis.market.liquidityUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      24h Volume
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatCompactUsd(analysis.market.volume24hUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      FDV / MCap
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatCompactUsd(analysis.market.fdvUsd)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Pair Age ({analysis.market.dexId || "DEX"})
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatAge(analysis.market.pairAgeHours)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Jupiter $500 Impact
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {analysis.market.jupiterImpact500Pct !== null
                        ? `${analysis.market.jupiterImpact500Pct}%`
                        : "—"}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      7d Change
                    </span>
                    <span
                      className={`font-semibold ${
                        analysis.market.priceChange7dPct === null
                          ? "text-slate-700 dark:text-[#D4D4D8]"
                          : analysis.market.priceChange7dPct >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {analysis.market.priceChange7dPct !== null
                        ? `${analysis.market.priceChange7dPct >= 0 ? "+" : ""}${analysis.market.priceChange7dPct.toFixed(1)}%`
                        : "—"}
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-[#8E8E98] tabular-nums">
                    <span>1h Swap Flow</span>
                    <span>
                      {analysis.market.txns1h.buys} Buys /{" "}
                      {analysis.market.txns1h.sells} Sells ({buyPct1h}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-red-500/25 dark:bg-red-500/35 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 dark:bg-emerald-400"
                      style={{ width: `${buyPct1h}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Sub-Tab 2: Holders & On-Chain */}
            {detailTab === "holders" && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Mint Authority
                    </span>
                    <span
                      className={`font-semibold ${
                        analysis.onChain.mintAuthorityRevoked
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {analysis.onChain.mintAuthorityRevoked
                        ? "Revoked"
                        : "ACTIVE"}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Freeze Authority
                    </span>
                    <span
                      className={`font-semibold ${
                        analysis.onChain.freezeAuthorityRevoked
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {analysis.onChain.freezeAuthorityRevoked
                        ? "Revoked"
                        : "ACTIVE"}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Non-Pool Top 10
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {analysis.onChain.nonPoolTop10Pct}%
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5">
                    <span className="text-[10px] text-slate-500 dark:text-[#71717A] block">
                      Program
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white uppercase">
                      {analysis.onChain.program}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                  <span className="text-slate-500 dark:text-[#71717A]">
                    Concentration: Top1{" "}
                    <strong className="text-slate-900 dark:text-white">
                      {analysis.onChain.top1Pct}%
                    </strong>{" "}
                    · Top5{" "}
                    <strong className="text-slate-900 dark:text-white">
                      {analysis.onChain.top5Pct}%
                    </strong>{" "}
                    · Top20{" "}
                    <strong className="text-slate-900 dark:text-white">
                      {analysis.onChain.top20Pct}%
                    </strong>
                  </span>
                  {analysis.onChain.deployer && (
                    <span className="font-mono text-slate-600 dark:text-[#A1A1AA]">
                      Deployer: {analysis.onChain.deployer.slice(0, 6)}..
                      {analysis.onChain.deployer.slice(-4)}
                    </span>
                  )}
                </div>

                {analysis.onChain.topHolders.length > 0 && (
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] overflow-hidden">
                    <div className="px-3 py-1.5 border-b border-slate-200 dark:border-white/[0.06] flex justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#71717A]">
                      <span>Top Holders</span>
                      <span>Supply %</span>
                    </div>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-200/70 dark:divide-white/[0.05]">
                      {analysis.onChain.topHolders.slice(0, 12).map((h, i) => {
                        const addr = h.owner || h.tokenAccount;
                        return (
                          <div
                            key={h.tokenAccount}
                            className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-slate-400 dark:text-[#71717A] w-4">
                                #{i + 1}
                              </span>
                              <span className="font-mono text-slate-800 dark:text-[#E4E4E7] truncate">
                                {addr.slice(0, 5)}..{addr.slice(-4)}
                              </span>
                              {h.isLikelyPoolOrProgram && (
                                <span className="text-[10px] text-slate-500 dark:text-[#8E8E98]">
                                  (LP/Prog)
                                </span>
                              )}
                            </div>
                            <span className="font-semibold text-slate-900 dark:text-white shrink-0">
                              {h.pctOfSupply.toFixed(2)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {analysis.onChain.recentLargeSells.length > 0 && (
                  <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-2.5 space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-700 dark:text-[#D4D4D8]">
                      Recent Large Token Transfers
                    </div>
                    {analysis.onChain.recentLargeSells.slice(0, 4).map((tx) => (
                      <div
                        key={tx.signature}
                        className="flex items-center justify-between gap-2 tabular-nums text-slate-600 dark:text-[#A1A1AA]"
                      >
                        <span className="font-mono">
                          {tx.signature.slice(0, 8)}..
                        </span>
                        <span>
                          {tx.amountUi.toLocaleString(undefined, {
                            maximumFractionDigits: 1,
                          })}{" "}
                          ({tx.pctOfSupply.toFixed(2)}% supply)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Sub-Tab 3: Structured JSON */}
            {detailTab === "json" && (
              <div className="space-y-2">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleCopyJson(analysis)}
                    className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-[11px] font-medium text-slate-900 dark:text-white flex items-center gap-1"
                  >
                    {copiedJson ? (
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedJson ? "Copied JSON" : "Copy JSON"}</span>
                  </button>
                </div>
                <pre className="max-h-72 overflow-auto rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.08] p-3 text-[11px] font-mono text-slate-800 dark:text-[#D4D4D8] leading-relaxed">
                  {JSON.stringify(analysis, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
