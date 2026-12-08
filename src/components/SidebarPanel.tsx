import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  AlertTriangle,
  Check,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchSolanaWalletContext,
  getEffectiveSolanaPublicKey,
} from "../services/solana";
import {
  loadMandate,
  loadOnboarding,
  resetPortfolio,
  saveMandate,
  saveOnboarding,
} from "../services/storage";
import type {
  MandateRules,
  PortfolioSnapshot,
  TradingMarketFocus,
  WalletContextData,
} from "../types/henzy";
import { applyPresetWhitelistIfUntouched } from "./WalletAuthGate";

const DESK_FOCUS_OPTIONS: Array<{ id: TradingMarketFocus; label: string }> = [
  { id: "meme", label: "Memes" },
  { id: "perpetual", label: "Jup Perps" },
  { id: "spot", label: "SOL Spot" },
  { id: "all", label: "Full SOL" },
];

interface SidebarPanelProps {
  portfolio: PortfolioSnapshot;
  walletContext: WalletContextData;
  onWalletRefresh: (ctx: WalletContextData) => void;
  onPortfolioRefresh: () => Promise<void>;
  refreshingPortfolio: boolean;
  onAuditWallet?: (ctx: WalletContextData) => void;
  onOpenAuthGate?: () => void;
  onClose?: () => void;
}

export function SidebarPanel({
  portfolio,
  walletContext,
  onWalletRefresh,
  onPortfolioRefresh,
  refreshingPortfolio,
  onAuditWallet,
  onOpenAuthGate,
  onClose,
}: SidebarPanelProps) {
  const {
    wallets,
    wallet,
    select,
    connect,
    connecting,
    publicKey,
    connected,
    disconnect,
  } = useWallet();
  const { setVisible } = useWalletModal();

  const [mandate, setMandate] = useState<MandateRules>(() => loadMandate());
  const [tradingFocus, setTradingFocus] = useState<TradingMarketFocus>(
    () => loadOnboarding().tradingFocus
  );
  const [whitelistInput, setWhitelistInput] = useState<string>(() =>
    loadMandate().whitelist.join(", ")
  );
  const [mandateSaved, setMandateSaved] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [refreshingWallet, setRefreshingWallet] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const pendingConnectRef = useRef<WalletName | null>(null);

  const installedWallets = useMemo(
    () =>
      wallets.filter(
        (w) =>
          w.readyState === WalletReadyState.Installed ||
          w.readyState === WalletReadyState.Loadable
      ),
    [wallets]
  );

  useEffect(() => {
    const sync = () => {
      const m = loadMandate();
      setMandate(m);
      setWhitelistInput(m.whitelist.join(", "));
      setTradingFocus(loadOnboarding().tradingFocus);
    };
    const onWalletErr = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) setWalletError(detail.message);
    };
    window.addEventListener("henzy-state-updated", sync);
    window.addEventListener("henzy-wallet-error", onWalletErr);
    return () => {
      window.removeEventListener("henzy-state-updated", sync);
      window.removeEventListener("henzy-wallet-error", onWalletErr);
    };
  }, []);

  useEffect(() => {
    const pendingName = pendingConnectRef.current;
    if (!pendingName || !wallet || wallet.adapter.name !== pendingName) return;
    pendingConnectRef.current = null;
    connect().catch((err) => {
      setWalletError(
        err instanceof Error ? err.message : "Failed to connect Solana wallet."
      );
    });
  }, [wallet, connect]);

  const handleConnectWalletClick = async () => {
    setWalletError(null);
    if (installedWallets.length === 1) {
      const target = installedWallets[0].adapter.name;
      if (wallet?.adapter.name === target) {
        await connect().catch((err) => {
          setWalletError(
            err instanceof Error ? err.message : "Wallet connection failed."
          );
        });
      } else {
        pendingConnectRef.current = target;
        select(target);
      }
      return;
    }
    if (installedWallets.length > 1) {
      setVisible(true);
      return;
    }
    if (onOpenAuthGate) {
      onOpenAuthGate();
    } else {
      setVisible(true);
    }
  };

  const handleSwitchFocus = (focus: TradingMarketFocus) => {
    const current = loadOnboarding();
    saveOnboarding({ ...current, tradingFocus: focus });
    applyPresetWhitelistIfUntouched(focus);
    setTradingFocus(focus);
  };

  const effectivePk = publicKey || getEffectiveSolanaPublicKey();

  const handleWalletRefresh = async () => {
    if (!effectivePk) return;
    setRefreshingWallet(true);
    try {
      const ctx = await fetchSolanaWalletContext(effectivePk);
      onWalletRefresh(ctx);
    } finally {
      setRefreshingWallet(false);
    }
  };

  const handleUnlinkWallet = () => {
    if (connected) {
      void disconnect();
    }
    const current = loadOnboarding();
    saveOnboarding({
      ...current,
      walletAddress: undefined,
      walletVerified: false,
    });
  };

  const handleSaveMandate = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedWhitelist = whitelistInput
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const updated: MandateRules = {
      max_single_asset_pct: Math.max(
        1,
        Math.min(100, Number(mandate.max_single_asset_pct) || 25)
      ),
      min_stablecoin_pct: Math.max(
        0,
        Math.min(100, Number(mandate.min_stablecoin_pct) || 20)
      ),
      drawdown_alert_pct: Math.max(
        1,
        Math.min(100, Number(mandate.drawdown_alert_pct) || 15)
      ),
      max_trades_per_day: Math.max(
        1,
        Math.min(50, Math.round(Number(mandate.max_trades_per_day) || 3))
      ),
      whitelist: parsedWhitelist,
    };

    saveMandate(updated);
    setMandate(updated);
    setWhitelistInput(updated.whitelist.join(", "));
    setMandateSaved(true);
    setTimeout(() => setMandateSaved(false), 2000);
  };

  const handleResetPortfolio = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    resetPortfolio();
    setConfirmReset(false);
  };

  const cashPct =
    portfolio.total_value > 0
      ? (portfolio.cash / portfolio.total_value) * 100
      : 100;
  const isPositivePnl = portfolio.pnl_pct >= 0;

  return (
    <aside className="flex flex-col h-full bg-black lg:border-r lg:border-white/[0.08] overflow-y-auto">
      {onClose && (
        <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-semibold text-white">
            Portfolio &amp; Mandate
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Portfolio drawer"
            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#0B0B0E] hover:bg-white/[0.08] border border-white/[0.08] text-[#8E8E98] hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="p-4 space-y-4 flex-1">
        {/* Active Desk Focus Switcher */}
        <section className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#A1A1AA]">Solana Desk</span>
            <span className="text-[11px] text-white font-semibold uppercase tracking-wide">
              {tradingFocus === "meme"
                ? "Memes & Long-Tail"
                : tradingFocus === "perpetual"
                  ? "Jupiter Perps"
                  : tradingFocus === "spot"
                    ? "Solana Core Spot"
                    : "Full Solana"}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-xl bg-black border border-white/[0.08]">
            {DESK_FOCUS_OPTIONS.map((opt) => {
              const active = tradingFocus === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSwitchFocus(opt.id)}
                  className={`min-h-[30px] rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[#F4F4F5] text-black font-semibold"
                      : "text-[#8E8E98] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Paper Portfolio Hero Card */}
        <section className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-[#A1A1AA]">
              Paper Portfolio
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPortfolioRefresh}
                aria-label="Refresh CoinGecko prices"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-[#A1A1AA] hover:text-white hover:bg-white/[0.06] active:scale-95 transition-all"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshingPortfolio ? "animate-spin" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={handleResetPortfolio}
                className={`min-h-[36px] px-2.5 rounded-xl text-xs font-medium transition-all flex items-center gap-1.5 whitespace-nowrap active:scale-95 ${
                  confirmReset
                    ? "bg-red-500/15 text-red-300 border border-red-500/35"
                    : "text-[#A1A1AA] hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{confirmReset ? "Confirm" : "Reset"}</span>
              </button>
            </div>
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium tabular-nums text-3xl font-semibold tracking-tight text-white tabular-nums">
              $
              {portfolio.total_value.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <span
              className={`font-medium tabular-nums text-xs font-medium tabular-nums ${
                isPositivePnl ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {isPositivePnl ? "Gain +" : "Drawdown "}
              {portfolio.pnl_pct.toFixed(2)}%
            </span>
          </div>

          <div className="mt-4 pt-3.5 border-t border-white/[0.07] space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8E8E98]">Virtual Cash</span>
              <span className="font-medium tabular-nums text-[#F4F4F5] tabular-nums">
                $
                {portfolio.cash.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                <span className="text-[#71717A]">({cashPct.toFixed(1)}%)</span>
              </span>
            </div>

            {portfolio.positions.length === 0 ? (
              <p className="text-xs text-[#71717A] pt-1">
                100% cash. Pitch a paper setup to Henzy when ready.
              </p>
            ) : (
              <div className="space-y-2 pt-1">
                {portfolio.positions.map((pos) => (
                  <div
                    key={`${pos.coin_id}_${pos.venue || "spot"}_${pos.direction || "long"}`}
                    className="flex items-center justify-between text-xs py-1.5 border-t border-white/[0.05]"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-white">
                          {pos.symbol}
                        </span>
                        {pos.venue === "perp_sim" && (
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              pos.direction === "short"
                                ? "bg-red-500/20 text-red-300"
                                : "bg-emerald-500/20 text-emerald-300"
                            }`}
                          >
                            {(pos.direction || "long").toUpperCase()} {pos.leverage || 1}x
                          </span>
                        )}
                      </div>
                      <div className="text-[#8E8E98] text-[11px] font-medium tabular-nums">
                        {pos.qty.toFixed(4)}
                        {pos.venue === "perp_sim" && pos.liquidation_price
                          ? ` · Liq $${pos.liquidation_price.toFixed(2)}`
                          : ""}
                      </div>
                    </div>
                    <div className="text-right font-medium tabular-nums">
                      <div className="text-[#F4F4F5]">
                        ${pos.amount_usd.toFixed(2)}{" "}
                        <span className="text-[#71717A]">
                          ({pos.pct_of_portfolio.toFixed(1)}%)
                        </span>
                      </div>
                      <div
                        className={
                          pos.unrealized_pnl_pct >= 0
                            ? "text-emerald-400 text-[11px]"
                            : "text-red-400 text-[11px]"
                        }
                      >
                        {pos.unrealized_pnl_pct >= 0 ? "+" : ""}
                        {pos.unrealized_pnl_pct.toFixed(2)}%
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {portfolio.trades.length > 0 && (
              <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#71717A]">
                <span>Latest execution</span>
                <span className="text-[#D4D4D8] tabular-nums">
                  {portfolio.trades[0].venue === "perp_sim"
                    ? `${(portfolio.trades[0].direction || "long").toUpperCase()} ${portfolio.trades[0].leverage || 1}x`
                    : portfolio.trades[0].side.toUpperCase()}{" "}
                  {portfolio.trades[0].symbol} ·{" "}
                  {portfolio.trades[0].venue === "jupiter_sim"
                    ? "Jupiter Sim"
                    : portfolio.trades[0].venue === "perp_sim"
                      ? "Jupiter Perps Sim"
                      : portfolio.trades[0].venue === "alpaca_paper"
                        ? "Alpaca Paper"
                        : "Paper Desk"}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Live Solana Wallet & Rug Risk Audit Card */}
        <section className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#A1A1AA]">
              Solana Wallet Audit
            </span>
            <span className="text-[11px] text-emerald-400 font-medium">
              Live Onchain
            </span>
          </div>

          {!walletContext.connected || !walletContext.address ? (
            <div className="space-y-3">
              <p className="text-xs text-[#71717A] leading-relaxed">
                Link your Solana wallet for live CoinGecko valuations &amp; rug-risk coaching.
              </p>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleConnectWalletClick()}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all whitespace-nowrap disabled:opacity-50"
              >
                <Wallet className="w-4 h-4 shrink-0" />
                <span>
                  {connecting ? "Connecting..." : "Connect Solana Wallet"}
                </span>
              </button>
              {walletError && (
                <p className="text-[11px] text-amber-300 leading-relaxed">
                  {walletError}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono tabular-nums text-xs text-white">
                  {walletContext.address.slice(0, 6)}...
                  {walletContext.address.slice(-4)}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleWalletRefresh}
                    aria-label="Refresh wallet audit"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/[0.06] transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingWallet ? "animate-spin" : ""}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={handleUnlinkWallet}
                    aria-label="Switch wallet"
                    title="Switch Solana wallet"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-red-400 hover:bg-white/[0.06] transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/[0.07] flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[11px] text-[#71717A] block">
                    Total Onchain Value
                  </span>
                  <span className="text-lg font-semibold text-white tabular-nums">
                    $
                    {(walletContext.totalUsdValue ?? 0).toLocaleString(
                      undefined,
                      { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                    )}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs font-semibold text-white block">
                    {walletContext.sol.toFixed(4)} SOL
                  </span>
                  <span className="text-[11px] text-[#8E8E98]">
                    ${(walletContext.solUsdValue ?? 0).toFixed(2)}
                    {walletContext.solPortfolioPct
                      ? ` · ${walletContext.solPortfolioPct}%`
                      : ""}
                  </span>
                </div>
              </div>

              {walletContext.tokens.length > 0 ? (
                <div className="space-y-1.5 pt-2.5 border-t border-white/[0.07]">
                  <div className="flex items-center justify-between text-[11px] text-[#71717A]">
                    <span>SPL Holdings</span>
                    <span>Value / Risk</span>
                  </div>
                  {walletContext.tokens.slice(0, 5).map((t) => (
                    <div
                      key={t.mint}
                      title={t.riskNote || t.mint}
                      className="min-h-[36px] flex items-center justify-between gap-2 text-xs py-1 border-t border-white/[0.04]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[#F4F4F5] font-medium truncate">
                            {t.symbol}
                          </span>
                          {t.riskLevel === "high_risk" ? (
                            <ShieldAlert className="w-3 h-3 text-red-400 shrink-0" />
                          ) : t.riskLevel === "caution" ? (
                            <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                          ) : null}
                        </div>
                        <div className="text-[10px] text-[#71717A] tabular-nums">
                          {t.amount.toLocaleString(undefined, {
                            maximumFractionDigits: 3,
                          })}
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-[#E4E4E7] font-medium">
                          {t.usdValue && t.usdValue > 0
                            ? `$${t.usdValue.toFixed(2)}`
                            : "Unpriced"}
                        </div>
                        <div
                          className={`text-[10px] ${
                            t.riskLevel === "high_risk"
                              ? "text-red-400"
                              : t.riskLevel === "caution"
                                ? "text-amber-400"
                                : "text-emerald-400"
                          }`}
                        >
                          {t.riskLevel === "high_risk"
                            ? "High Risk"
                            : t.riskLevel === "caution"
                              ? `${t.portfolioPct ?? 0}% · Caution`
                              : t.portfolioPct
                                ? `${t.portfolioPct}% · Verified`
                                : "Verified"}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#71717A]">
                  {walletContext.note || "No SPL token balances detected."}
                </p>
              )}

              {walletContext.riskFlags && walletContext.riskFlags.length > 0 && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5 text-[11px] text-amber-200 space-y-1">
                  {walletContext.riskFlags.slice(0, 2).map((flag, i) => (
                    <div key={i}>• {flag}</div>
                  ))}
                </div>
              )}

              {onAuditWallet && (
                <button
                  type="button"
                  onClick={() => onAuditWallet(walletContext)}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Audit Wallet with Coach</span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* Risk Mandate Card */}
        <section className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-medium text-[#A1A1AA]">
                Risk Mandate
              </span>
            </div>
            <span className="text-[11px] text-emerald-400 font-medium">
              Enforced
            </span>
          </div>

          <form onSubmit={handleSaveMandate} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="text-[11px] text-[#8E8E98] block mb-1">
                  Max asset %
                </span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={mandate.max_single_asset_pct}
                  onChange={(e) =>
                    setMandate({
                      ...mandate,
                      max_single_asset_pct: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-black border border-white/[0.1] text-xs font-medium tabular-nums text-white tabular-nums focus:outline-none focus:border-white/40 transition-colors"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-[#8E8E98] block mb-1">
                  Min stable %
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={mandate.min_stablecoin_pct}
                  onChange={(e) =>
                    setMandate({
                      ...mandate,
                      min_stablecoin_pct: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-black border border-white/[0.1] text-xs font-medium tabular-nums text-white tabular-nums focus:outline-none focus:border-white/40 transition-colors"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-[#8E8E98] block mb-1">
                  Drawdown alert %
                </span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={mandate.drawdown_alert_pct}
                  onChange={(e) =>
                    setMandate({
                      ...mandate,
                      drawdown_alert_pct: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-black border border-white/[0.1] text-xs font-medium tabular-nums text-white tabular-nums focus:outline-none focus:border-white/40 transition-colors"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-[#8E8E98] block mb-1">
                  Max trades/day
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={mandate.max_trades_per_day}
                  onChange={(e) =>
                    setMandate({
                      ...mandate,
                      max_trades_per_day: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-black border border-white/[0.1] text-xs tabular-nums text-white tabular-nums focus:outline-none focus:border-white/40 transition-colors"
                />
              </label>
            </div>

            <label className="block">
              <span className="text-[11px] text-[#8E8E98] block mb-1">
                Whitelist (CoinGecko IDs or *)
              </span>
              <input
                type="text"
                value={whitelistInput}
                onChange={(e) => setWhitelistInput(e.target.value)}
                placeholder="solana, jupiter-exchange-solana, bonk"
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-black border border-white/[0.1] text-xs tabular-nums text-white focus:outline-none focus:border-white/40 transition-colors"
              />
            </label>

            <button
              type="submit"
              className="w-full min-h-[44px] flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white active:scale-[0.99] transition-all whitespace-nowrap"
            >
              {mandateSaved ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Mandate Saved</span>
                </>
              ) : (
                <span>Save Mandate</span>
              )}
            </button>
          </form>
        </section>
      </div>

      {/* CoinGecko Attribution Footer */}
      <footer className="px-4 py-3 border-t border-white/[0.07] text-[11px] text-[#71717A] flex items-center justify-between gap-2">
        <span>Data by CoinGecko API</span>
        {portfolio.priced_at && (
          <span className="tabular-nums tabular-nums truncate">
            {new Date(portfolio.priced_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        )}
      </footer>
    </aside>
  );
}
