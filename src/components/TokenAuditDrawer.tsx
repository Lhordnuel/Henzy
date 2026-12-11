import {
  AlertTriangle,
  CandlestickChart,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { memo, useCallback, useEffect, useState } from "react";
import { normalizeCoinId } from "../services/coingecko";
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
import { isValidSolanaMintFormat } from "../services/rugAnalyzer";
import { loadPortfolio } from "../services/storage";
import type {
  JupiterQuoteSummary,
  MandateCheckResult,
  PortfolioSnapshot,
  SolanaPreSwapSafety,
} from "../types/henzy";
import type {
  ChartModalTarget,
  InspectedTokenTarget,
} from "./DexScreenerTable";
import { RugAnalyzerPanel } from "./RugAnalyzerPanel";

interface TokenAuditDrawerProps {
  target: InspectedTokenTarget;
  onClose: () => void;
  onOpenChart: (target: ChartModalTarget) => void;
  onAskHenzy: (prompt: string) => void;
}

type DrawerTab = "rug" | "swap";

function formatPriceUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  return `$${val.toPrecision(4)}`;
}

export const TokenAuditDrawer = memo(function TokenAuditDrawer({
  target,
  onClose,
  onOpenChart,
  onAskHenzy,
}: TokenAuditDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(() =>
    target.defaultTab === "swap" ? "swap" : "rug"
  );
  const [resolvedMint, setResolvedMint] = useState<string | null>(() =>
    target.mint && isValidSolanaMintFormat(target.mint) ? target.mint : null
  );
  const [scanTriggerMint, setScanTriggerMint] = useState<string | null>(() =>
    target.mint && isValidSolanaMintFormat(target.mint) ? target.mint : null
  );
  const [activeSymbol, setActiveSymbol] = useState(target.symbol);
  const [activeName, setActiveName] = useState(target.name);
  const [activeCoinId, setActiveCoinId] = useState(target.coinId);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number>(
    target.priceUsd && target.priceUsd > 0 ? target.priceUsd : 0
  );
  const [spotFlash, setSpotFlash] = useState<"up" | "down" | null>(null);
  const [copiedMint, setCopiedMint] = useState(false);

  // Paper swap state
  const [portfolioSnap, setPortfolioSnap] = useState<PortfolioSnapshot | null>(
    null
  );
  const [side, setSide] = useState<"buy" | "sell">(target.defaultSide ?? "buy");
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

  const refreshPortfolio = useCallback((liveMintPrices?: Record<string, number>) => {
    getLivePaperPortfolio(liveMintPrices)
      .then(setPortfolioSnap)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshPortfolio();
    const onState = () => refreshPortfolio();
    window.addEventListener("henzy-state-updated", onState);
    return () => window.removeEventListener("henzy-state-updated", onState);
  }, [refreshPortfolio]);

  useEffect(() => {
    let flashTimer: number | undefined;
    const onLivePrices = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ pricesByMint?: Record<string, number> }>
      ).detail;
      const pricesByMint = detail?.pricesByMint;
      if (!pricesByMint) return;
      if (resolvedMint && pricesByMint[resolvedMint] > 0) {
        const nextPx = pricesByMint[resolvedMint];
        setLiveSpotPrice((prevPx) => {
          if (prevPx > 0 && Math.abs(nextPx - prevPx) / prevPx >= 1e-6) {
            setSpotFlash(nextPx > prevPx ? "up" : "down");
            if (flashTimer) window.clearTimeout(flashTimer);
            flashTimer = window.setTimeout(() => setSpotFlash(null), 850);
          }
          return nextPx;
        });
      }
      refreshPortfolio(pricesByMint);
    };
    window.addEventListener("henzy-live-prices", onLivePrices);
    return () => {
      window.removeEventListener("henzy-live-prices", onLivePrices);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, [resolvedMint, refreshPortfolio]);

  // Reset drawer when inspected token changes
  useEffect(() => {
    const validMint =
      target.mint && isValidSolanaMintFormat(target.mint) ? target.mint : null;
    setResolvedMint(validMint);
    setScanTriggerMint(validMint);
    setActiveSymbol(target.symbol);
    setActiveName(target.name);
    setActiveCoinId(target.coinId);
    setLiveSpotPrice(
      target.priceUsd && target.priceUsd > 0 ? target.priceUsd : 0
    );
    setDrawerTab(target.defaultTab === "swap" ? "swap" : "rug");
    setSide(target.defaultSide ?? "buy");
    setAmountUsd(100);
    setJupQuote(null);
    setSafetyCheck(null);
    setMandateResult(null);
    setOrderNotice(null);
    setOrderError(null);

    if (!validMint && target.symbol) {
      let cancelled = false;
      runMemeResearch(target.symbol)
        .then((rep) => {
          if (cancelled || !rep.found || !rep.mint) return;
          setResolvedMint(rep.mint);
          if (target.defaultTab !== "swap") {
            setScanTriggerMint(rep.mint);
          }
          if (rep.priceUsd > 0) setLiveSpotPrice(rep.priceUsd);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
  }, [target]);

  const effectiveVenue = resolvedMint ? "jupiter_sim" : "coingecko_paper";
  const currentCash = portfolioSnap?.cash ?? loadPortfolio().cash;
  const openPos = portfolioSnap?.positions.find(
    (p) =>
      p.coin_id === activeCoinId ||
      (resolvedMint && p.mint === resolvedMint) ||
      p.symbol.toUpperCase() === activeSymbol.toUpperCase()
  );
  const estUnits =
    liveSpotPrice > 0 && amountUsd > 0 ? amountUsd / liveSpotPrice : 0;

  const handleCopyMint = (mint: string) => {
    navigator.clipboard?.writeText(mint);
    setCopiedMint(true);
    setTimeout(() => setCopiedMint(false), 1600);
  };

  const handleCheckAndStage = async () => {
    setChecking(true);
    setOrderError(null);
    setOrderNotice(null);
    try {
      let spotOverride = liveSpotPrice > 0 ? liveSpotPrice : undefined;

      if (effectiveVenue === "jupiter_sim" && resolvedMint) {
        const usdc = SOLANA_MEME_AND_CORE_TOKENS[0];
        const targetSpec: SolanaTokenSpec = {
          symbol: activeSymbol,
          name: activeName,
          mint: resolvedMint,
          decimals:
            SOLANA_MEME_AND_CORE_TOKENS.find(
              (t) => t.mint === resolvedMint || t.symbol === activeSymbol
            )?.decimals ?? 6,
          coinGeckoId: activeCoinId,
        };
        const [quote, safety] = await Promise.all([
          fetchJupiterSwapQuote({
            inputToken: usdc,
            outputToken: targetSpec,
            inAmountUi: Math.max(1, amountUsd),
            slippageBps: 150,
          }),
          runPreSwapSafetyCheck(resolvedMint, Math.max(10, amountUsd)).catch(
            () => null
          ),
        ]);
        setJupQuote(quote);
        if (safety) setSafetyCheck(safety);
        if (quote.effectivePriceUsd > 0) {
          spotOverride = quote.effectivePriceUsd;
          setLiveSpotPrice(quote.effectivePriceUsd);
        }
      }

      const check = await checkMandate(activeCoinId, side, amountUsd, {
        venue: effectiveVenue,
        spotPriceOverride: spotOverride,
        symbolOverride: activeSymbol,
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
      const res = await placePaperTrade(activeCoinId, side, amountUsd, {
        venue: effectiveVenue,
        spotPriceOverride:
          effectiveVenue === "jupiter_sim" && jupQuote?.effectivePriceUsd
            ? jupQuote.effectivePriceUsd
            : liveSpotPrice > 0
              ? liveSpotPrice
              : undefined,
        symbolOverride: activeSymbol,
        mint: resolvedMint || undefined,
        slippagePctOverride:
          effectiveVenue === "jupiter_sim" && jupQuote
            ? Math.max(0.1, jupQuote.priceImpactPct)
            : undefined,
      });

      if (!res.executed) {
        setOrderError(res.error || "Order blocked by mandate guard.");
      } else {
        setOrderNotice(
          `Filled ${side.toUpperCase()} $${amountUsd} ${activeSymbol} @ ${formatPriceUsd(
            res.trade?.exec_price || liveSpotPrice
          )}`
        );
        setMandateResult(null);
      }
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <aside className="flex flex-col h-full bg-slate-50 dark:bg-black border-l border-slate-200 dark:border-white/[0.08] overflow-hidden">
      {/* Drawer Header */}
      <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0B0B0E] space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {activeSymbol}
              </span>
              <span className="text-xs text-slate-500 dark:text-[#8E8E98] truncate">
                {activeName}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-[#71717A] tabular-nums">
              {liveSpotPrice > 0 && (
                <span
                  className={`font-mono font-semibold px-1 py-0.5 rounded transition-colors duration-200 ${
                    spotFlash === "up"
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                      : spotFlash === "down"
                        ? "bg-red-500/15 text-red-600 dark:text-red-300"
                        : "text-slate-900 dark:text-[#E4E4E7]"
                  }`}
                >
                  {formatPriceUsd(liveSpotPrice)}
                </span>
              )}
              {resolvedMint && (
                <button
                  type="button"
                  onClick={() => handleCopyMint(resolvedMint)}
                  className="inline-flex items-center gap-1 font-mono hover:text-slate-900 dark:hover:text-white"
                >
                  <span>
                    {resolvedMint.slice(0, 5)}..{resolvedMint.slice(-4)}
                  </span>
                  {copiedMint ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              )}
              {target.launchItem?.dexUrl && (
                <a
                  href={target.launchItem.dexUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>DexScreener</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                onOpenChart({
                  mint: resolvedMint || undefined,
                  pairAddress: target.launchItem?.pairAddress,
                  launchItem: target.launchItem,
                  coinId: activeCoinId,
                  symbol: activeSymbol,
                  name: activeName,
                  priceUsd: liveSpotPrice || undefined,
                })
              }
              title="Open interactive chart"
              className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/[0.14] border border-slate-200 dark:border-white/[0.1] text-[11px] font-medium text-slate-900 dark:text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <CandlestickChart className="w-3.5 h-3.5" />
              <span>View Chart</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onAskHenzy(
                  `Inspect ${activeSymbol}${resolvedMint ? ` (${resolvedMint})` : ""} at ${liveSpotPrice > 0 ? formatPriceUsd(liveSpotPrice) : "current market"}. Check rug risks and mandate sizing before I trade.`
                )
              }
              title="Ask Henzy Coach"
              className="min-h-[30px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <MessageSquare className="w-3 h-3" />
              <span>Ask Henzy</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Token Audit drawer"
              className="min-h-[30px] min-w-[30px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-black dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] text-slate-500 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Drawer Sub-Tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
          {(
            [
              { id: "rug", label: "Rug Audit & Sizing" },
              { id: "swap", label: "Paper Swap Ticket" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDrawerTab(t.id)}
              className={`min-h-[30px] px-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                drawerTab === t.id
                  ? "bg-white dark:bg-[#18181D] text-slate-900 dark:text-white font-semibold shadow-xs dark:shadow-none"
                  : "text-slate-500 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        {drawerTab === "rug" && (
          <RugAnalyzerPanel
            compact
            initialMint={scanTriggerMint}
            onConsumeInitialMint={() => setScanTriggerMint(null)}
            onStagePaperSwap={({
              symbol,
              name,
              coinId,
              mint,
              priceUsd,
              suggestedUsd,
            }) => {
              setActiveSymbol(symbol);
              setActiveName(name);
              setActiveCoinId(coinId || normalizeCoinId(symbol));
              setResolvedMint(mint);
              if (priceUsd > 0) setLiveSpotPrice(priceUsd);
              setSide("buy");
              setAmountUsd(Math.max(5, suggestedUsd));
              setMandateResult(null);
              setJupQuote(null);
              setOrderNotice(null);
              setOrderError(null);
              setDrawerTab("swap");
            }}
            onLoadChart={({ symbol, name, coinId, mint, priceUsd }) => {
              onOpenChart({
                symbol,
                name,
                coinId: coinId || normalizeCoinId(symbol),
                mint,
                pairAddress: target.launchItem?.pairAddress,
                launchItem: target.launchItem,
                priceUsd,
              });
            }}
            onAskHenzy={onAskHenzy}
          />
        )}

        {drawerTab === "swap" && (
          <div className="space-y-3">
            {openPos && (
              <div className="rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums">
                <div className="text-slate-600 dark:text-[#A1A1AA]">
                  Open{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {openPos.qty.toLocaleString(undefined, {
                      maximumFractionDigits: 4,
                    })}{" "}
                    {openPos.symbol}
                  </strong>{" "}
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

            <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-[#A1A1AA]">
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

              {resolvedMint && (
                <button
                  type="button"
                  onClick={() => {
                    setScanTriggerMint(resolvedMint);
                    setDrawerTab("rug");
                  }}
                  className="w-full min-h-[34px] px-3 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-black dark:hover:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] flex items-center justify-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Inspect AI Rug Verdict for {activeSymbol}</span>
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
                        className="text-emerald-600 dark:text-emerald-400 font-medium"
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
                        className="hover:text-slate-900 dark:hover:text-white font-medium"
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
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.1] text-sm font-mono font-medium text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-slate-400 dark:focus:border-white/35"
                />
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.06] p-3 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-[#71717A]">
                    Est. Quantity
                  </span>
                  <span className="font-mono text-slate-900 dark:text-white font-medium">
                    {effectiveVenue === "jupiter_sim" && jupQuote
                      ? `${jupQuote.outAmountUi.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${activeSymbol}`
                      : estUnits > 0
                        ? `${estUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${activeSymbol}`
                        : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-[#71717A]">
                    Fee + Slippage
                  </span>
                  <span className="font-mono text-slate-700 dark:text-[#D4D4D8]">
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
                className="w-full min-h-[42px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-40 whitespace-nowrap"
              >
                {checking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {effectiveVenue === "jupiter_sim"
                    ? "Safety, Jupiter Quote & Mandate"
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
                      className="w-full min-h-[40px] rounded-xl bg-emerald-500 hover:bg-emerald-400 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2"
                    >
                      {executing && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>
                        Confirm Paper {side.toUpperCase()} {activeSymbol}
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
                        className="w-full min-h-[36px] rounded-xl bg-slate-900/10 hover:bg-slate-900/15 dark:bg-white/[0.1] dark:hover:bg-white/[0.16] text-slate-900 dark:text-white text-xs font-medium"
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
          </div>
        )}
      </div>
    </aside>
  );
});
