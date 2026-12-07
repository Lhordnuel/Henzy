import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  getFirebaseAuthErrorDetails,
  signInWithGooglePopup,
} from "../lib/firebase";
import {
  ensureUserProfile,
  setFirestoreActiveUser,
} from "../services/firestoreSync";
import {
  DEFAULT_MANDATE,
  loadMandate,
  loadOnboarding,
  saveLocalMode,
  saveMandate,
  saveOnboarding,
  syncLocalFromFirestore,
} from "../services/storage";
import type { ContentFormatPreference, TradingMarketFocus } from "../types/henzy";

const FOCUS_OPTIONS: Array<{
  id: TradingMarketFocus;
  label: string;
  desc: string;
}> = [
  { id: "meme", label: "Solana Memes", desc: "SPL Long-Tail + Jupiter" },
  { id: "perpetual", label: "Jupiter Perps", desc: "SOL/JUP/WIF up to 10x" },
  { id: "spot", label: "Solana Spot", desc: "SOL, JUP, RAY, PYTH, JTO" },
  { id: "all", label: "Full Solana", desc: "SPL, Memes & Jupiter Perps" },
];

const FORMAT_OPTIONS: Array<{ id: ContentFormatPreference; label: string }> = [
  { id: "tweet", label: "X Posts" },
  { id: "thread", label: "X Threads" },
  { id: "short_script", label: "Short Video Scripts" },
  { id: "youtube_script", label: "YouTube Scripts" },
  { id: "newsletter", label: "Newsletter" },
  { id: "alpha_call", label: "Alpha Calls" },
];

export function applyPresetWhitelistIfUntouched(focus: TradingMarketFocus) {
  const m = loadMandate();
  const presets = [
    DEFAULT_MANDATE.whitelist.join(","),
    "bitcoin,ethereum,solana,usd-coin,jupiter-exchange-solana",
    "bonk,dogwifcoin,popcat,pudgy-penguins,fartcoin,jupiter-exchange-solana,solana,usd-coin",
    "bitcoin,ethereum,solana,sui,dogwifcoin,jupiter-exchange-solana,dogecoin,avalanche-2,usd-coin",
    "bitcoin,ethereum,solana,sui,avalanche-2,chainlink,jupiter-exchange-solana,usd-coin",
    "bitcoin,ethereum,solana,usd-coin,jupiter-exchange-solana,bonk,dogwifcoin,popcat,sui",
    "solana,jupiter-exchange-solana,dogwifcoin,bonk,pyth-network,usd-coin",
    "solana,jupiter-exchange-solana,raydium,jito-governance-token,pyth-network,usd-coin",
    "solana,jupiter-exchange-solana,usd-coin,bonk,dogwifcoin,popcat,raydium,jito-governance-token",
  ];
  if (!presets.includes(m.whitelist.join(","))) return;
  const nextList =
    focus === "meme"
      ? ["bonk", "dogwifcoin", "popcat", "pudgy-penguins", "fartcoin", "jupiter-exchange-solana", "solana", "usd-coin"]
      : focus === "perpetual"
        ? ["solana", "jupiter-exchange-solana", "dogwifcoin", "bonk", "pyth-network", "usd-coin"]
        : focus === "spot"
          ? ["solana", "jupiter-exchange-solana", "raydium", "jito-governance-token", "pyth-network", "usd-coin"]
          : ["solana", "jupiter-exchange-solana", "usd-coin", "bonk", "dogwifcoin", "popcat", "raydium", "jito-governance-token"];
  saveMandate({ ...m, whitelist: nextList });
}

interface WalletAuthGateProps {
  onClose: () => void;
  onAuthenticated: () => void;
  required?: boolean;
}

export function WalletAuthGate({
  onClose,
  onAuthenticated,
  required = false,
}: WalletAuthGateProps) {
  const {
    wallets,
    wallet,
    select,
    connect,
    connecting,
    publicKey,
    connected,
    signMessage,
  } = useWallet();
  const { setVisible } = useWalletModal();

  const [onboarding, setOnboarding] = useState(() => loadOnboarding());
  const [manualAddress, setManualAddress] = useState(
    () => onboarding.walletAddress ?? ""
  );
  const [verifyingWallet, setVerifyingWallet] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const [authDomainHint, setAuthDomainHint] = useState<{
    hostname: string;
    consoleUrl: string;
  } | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const pendingConnectRef = useRef<WalletName | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  const installedWallets = useMemo(
    () =>
      wallets.filter(
        (w) =>
          w.readyState === WalletReadyState.Installed ||
          w.readyState === WalletReadyState.Loadable
      ),
    [wallets]
  );

  // Sync newly connected extension wallet into onboarding state
  useEffect(() => {
    if (connected && publicKey) {
      const addr = publicKey.toBase58();
      setManualAddress(addr);
      setError(null);
      setWalletNotice(null);
      const current = loadOnboarding();
      if (current.walletAddress !== addr) {
        const next = { ...current, walletAddress: addr };
        saveOnboarding(next);
        setOnboarding(next);
      } else {
        setOnboarding((prev) =>
          prev.walletAddress === addr ? prev : { ...prev, walletAddress: addr }
        );
      }
    }
  }, [connected, publicKey]);

  // Complete explicit connect() when wallet selection updates
  useEffect(() => {
    const pendingName = pendingConnectRef.current;
    if (!pendingName || !wallet || wallet.adapter.name !== pendingName) return;
    pendingConnectRef.current = null;
    connect().catch((err) => {
      const msg =
        err instanceof Error ? err.message : "Failed to connect wallet.";
      setError(msg);
    });
  }, [wallet, connect]);

  // Surface WalletProvider adapter errors inline instead of silently failing
  useEffect(() => {
    const onWalletErr = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) {
        setError(detail.message);
      }
    };
    window.addEventListener("henzy-wallet-error", onWalletErr);
    return () => window.removeEventListener("henzy-wallet-error", onWalletErr);
  }, []);

  const handleConnectSpecificWallet = async (walletName: WalletName) => {
    setError(null);
    setWalletNotice(null);
    try {
      if (wallet?.adapter.name === walletName) {
        await connect();
      } else {
        pendingConnectRef.current = walletName;
        select(walletName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect wallet.");
    }
  };

  const handlePrimaryConnectClick = async () => {
    setError(null);
    setWalletNotice(null);
    if (installedWallets.length === 1) {
      await handleConnectSpecificWallet(installedWallets[0].adapter.name);
      return;
    }
    if (installedWallets.length > 1) {
      setVisible(true);
      return;
    }
    // No extension detected in current browser/iframe: open modal AND explain paste option
    setVisible(true);
    setWalletNotice(
      "No Solana extension detected in this browser or preview iframe. If you're in a preview iframe, open the live site to connect Phantom/Solflare or paste your Solana public address below."
    );
    manualInputRef.current?.focus();
  };

  const activeAddress = publicKey?.toBase58() || onboarding.walletAddress || "";
  const hasValidWallet = Boolean(
    activeAddress && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(activeAddress)
  );

  const handleSelectFocus = (focus: TradingMarketFocus) => {
    const next = { ...onboarding, tradingFocus: focus };
    setOnboarding(next);
    saveOnboarding(next);
    applyPresetWhitelistIfUntouched(focus);
  };

  const handleToggleFormat = (fmt: ContentFormatPreference) => {
    const exists = onboarding.contentFormats.includes(fmt);
    const nextFormats = exists
      ? onboarding.contentFormats.filter((f) => f !== fmt)
      : [...onboarding.contentFormats, fmt];
    const next = { ...onboarding, contentFormats: nextFormats };
    setOnboarding(next);
    saveOnboarding(next);
  };

  const handleVerifyWalletSignature = async () => {
    if (!publicKey || !signMessage) {
      setError(
        "Connected wallet does not support message signing. Your address is still linked for read-only onchain coaching."
      );
      return;
    }

    setVerifyingWallet(true);
    setError(null);
    try {
      const address = publicKey.toBase58();
      const nonceRes = await fetch("/api/auth/wallet-nonce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
      });
      if (!nonceRes.ok) {
        const err = await nonceRes.json().catch(() => ({}));
        throw new Error(err.error || "Failed to generate challenge nonce.");
      }
      const { nonce, message } = (await nonceRes.json()) as {
        nonce: string;
        message: string;
      };

      const encoded = new TextEncoder().encode(message);
      const signatureBytes = await signMessage(encoded);
      const signatureBase64 = btoa(
        String.fromCharCode(...Array.from(signatureBytes))
      );

      const verifyRes = await fetch("/api/auth/wallet-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address,
          nonce,
          signature: signatureBase64,
        }),
      });
      if (!verifyRes.ok) {
        const err = await verifyRes.json().catch(() => ({}));
        throw new Error(err.error || "Wallet signature verification failed.");
      }

      const next = {
        ...onboarding,
        walletAddress: address,
        walletVerified: true,
      };
      setOnboarding(next);
      saveOnboarding(next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Wallet verification failed."
      );
    } finally {
      setVerifyingWallet(false);
    }
  };

  const handleLinkReadOnlyAddress = () => {
    const trimmed = manualAddress.trim();
    if (!trimmed) return;
    try {
      const pk = new PublicKey(trimmed);
      const next = {
        ...onboarding,
        walletAddress: pk.toBase58(),
        walletVerified: false,
      };
      setOnboarding(next);
      saveOnboarding(next);
      setError(null);
    } catch {
      setError("Enter a valid Solana Base58 public key.");
    }
  };

  const ensureWalletOrWarn = (): string | null => {
    if (hasValidWallet) return activeAddress;
    // Also auto-accept a valid pasted manualAddress even if user didn't click Link first
    const trimmed = manualAddress.trim();
    if (trimmed) {
      try {
        const pk = new PublicKey(trimmed);
        const addr = pk.toBase58();
        const next = { ...onboarding, walletAddress: addr, walletVerified: false };
        setOnboarding(next);
        saveOnboarding(next);
        return addr;
      } catch {
        setError("Enter a valid Solana Base58 wallet address or connect Phantom / Solflare first.");
        return null;
      }
    }
    setError(
      "Link a Solana wallet (Phantom/Solflare or paste a public address) to unlock live holdings coaching."
    );
    return null;
  };

  const handleGoogleSignIn = async () => {
    const validAddr = ensureWalletOrWarn();
    if (!validAddr) return;

    setSigningIn(true);
    setError(null);
    setAuthDomainHint(null);
    try {
      const user = await signInWithGooglePopup();
      const finalOnboarding = {
        ...onboarding,
        walletAddress: validAddr,
        completed: true,
      };
      saveOnboarding(finalOnboarding);
      applyPresetWhitelistIfUntouched(finalOnboarding.tradingFocus);
      saveLocalMode(false);

      setFirestoreActiveUser(user.uid);
      await ensureUserProfile({
        uid: user.uid,
        email: user.email || `${user.uid}@users.henzy.app`,
        onboarding: finalOnboarding,
      });
      await syncLocalFromFirestore(user.uid);
      onAuthenticated();
    } catch (err) {
      const details = getFirebaseAuthErrorDetails(err);
      setError(details.message);
      if (details.isUnauthorizedDomain && details.currentHostname) {
        setAuthDomainHint({
          hostname: details.currentHostname,
          consoleUrl: details.consoleUrl,
        });
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleContinueLocalMode = () => {
    const validAddr = ensureWalletOrWarn();
    if (!validAddr) return;

    const finalOnboarding = {
      ...onboarding,
      walletAddress: validAddr,
      completed: true,
    };
    saveOnboarding(finalOnboarding);
    applyPresetWhitelistIfUntouched(finalOnboarding.tradingFocus);
    saveLocalMode(true);
    onAuthenticated();
  };

  const handleCopyHostname = (hostname: string) => {
    navigator.clipboard?.writeText(hostname);
    setCopiedDomain(true);
    setTimeout(() => setCopiedDomain(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#0B0B0E] border border-white/[0.12] p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white tracking-tight">
              Link Solana Wallet &amp; Open Desk
            </h2>
            <p className="text-xs text-[#8E8E98] mt-1 leading-relaxed">
              Solana wallet connection is required so Henzy can audit your live SPL holdings, price risks via CoinGecko, and coach your paper trades.
            </p>
          </div>
          {!required && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close signup modal"
              className="min-h-[36px] min-w-[36px] rounded-xl text-[#8E8E98] hover:text-white hover:bg-white/[0.06] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Step 1: Trading Focus & Content Formats */}
        <div className="rounded-xl bg-black border border-white/[0.08] p-4 space-y-3.5">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-white">
              1. Solana Desk Focus
            </div>
            <div className="grid grid-cols-2 gap-2">
              {FOCUS_OPTIONS.map((opt) => {
                const active = onboarding.tradingFocus === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectFocus(opt.id)}
                    className={`rounded-xl px-3 py-2.5 text-left border transition-colors ${
                      active
                        ? "bg-[#F4F4F5] text-black border-[#F4F4F5]"
                        : "bg-[#0B0B0E] text-white border-white/[0.08] hover:border-white/25"
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div
                      className={`text-[11px] ${
                        active ? "text-black/70" : "text-[#8E8E98]"
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-white/[0.06]">
            <div className="text-xs font-semibold text-white">
              Content you create <span className="text-[#71717A] font-normal">(optional)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FORMAT_OPTIONS.map((fmt) => {
                const selected = onboarding.contentFormats.includes(fmt.id);
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => handleToggleFormat(fmt.id)}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                      selected
                        ? "bg-white/[0.16] text-white border-white/35"
                        : "bg-[#0B0B0E] text-[#8E8E98] border-white/[0.08] hover:text-white"
                    }`}
                  >
                    {fmt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Step 2: Solana Wallet (Required) */}
        <div className="rounded-xl bg-black border border-white/[0.08] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">
              2. Solana Wallet (Read-Only)
            </span>
            {onboarding.walletVerified ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified
              </span>
            ) : hasValidWallet ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Linked ({activeAddress.slice(0, 4)}..{activeAddress.slice(-4)})
              </span>
            ) : (
              <span className="text-amber-400 font-medium">
                Required for Live Coaching
              </span>
            )}
          </div>

          {!connected || !publicKey ? (
            <div className="space-y-2.5">
              {installedWallets.length > 0 ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {installedWallets.slice(0, 4).map((w) => (
                      <button
                        key={w.adapter.name}
                        type="button"
                        disabled={connecting}
                        onClick={() =>
                          void handleConnectSpecificWallet(w.adapter.name)
                        }
                        className="min-h-[42px] px-3.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                      >
                        {w.adapter.icon ? (
                          <img
                            src={w.adapter.icon}
                            alt=""
                            className="w-4 h-4 rounded-sm"
                          />
                        ) : (
                          <Wallet className="w-4 h-4" />
                        )}
                        <span>
                          {connecting && wallet?.adapter.name === w.adapter.name
                            ? "Connecting..."
                            : `Connect ${w.adapter.name}`}
                        </span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setVisible(true)}
                    className="w-full min-h-[34px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] font-medium text-[#D4D4D8] transition-colors"
                  >
                    Other Solana Wallets
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void handlePrimaryConnectClick()}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  {connecting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Wallet className="w-4 h-4" />
                  )}
                  <span>
                    {connecting ? "Connecting..." : "Connect Phantom / Solflare"}
                  </span>
                </button>
              )}

              {walletNotice && (
                <p className="text-[11px] text-amber-300/90 leading-relaxed bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
                  {walletNotice}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <input
                  ref={manualInputRef}
                  type="text"
                  value={manualAddress}
                  onChange={(e) => {
                    setManualAddress(e.target.value);
                    setError(null);
                  }}
                  placeholder="Or paste any Solana public address (read-only)..."
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#0B0B0E] border border-white/[0.1] text-xs font-mono text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35"
                />
                <button
                  type="button"
                  onClick={handleLinkReadOnlyAddress}
                  disabled={!manualAddress.trim()}
                  className="min-h-[38px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white disabled:opacity-40 whitespace-nowrap"
                >
                  Link
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#E4E4E7] font-mono tabular-nums">
                  {publicKey.toBase58().slice(0, 8)}...
                  {publicKey.toBase58().slice(-6)}
                </span>
                <button
                  type="button"
                  onClick={() => setVisible(true)}
                  className="text-[#8E8E98] hover:text-white text-[11px]"
                >
                  Switch
                </button>
              </div>

              {!onboarding.walletVerified && (
                <button
                  type="button"
                  onClick={handleVerifyWalletSignature}
                  disabled={verifyingWallet}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white flex items-center justify-center gap-2"
                >
                  {verifyingWallet ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {verifyingWallet
                      ? "Verifying Ed25519 signature..."
                      : "Verify Wallet Signature (Optional)"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Step 3: Google Auth for Private Database + Local Mode fallback */}
        <div className="rounded-xl bg-black border border-white/[0.08] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-white">
            3. Enter Paper Desk &amp; Sync
          </div>
          <p className="text-[11px] text-[#8E8E98] leading-relaxed">
            Sign in with Google to sync paper trades, mandate rules, and drafts to Firebase, or continue in Local Paper Mode with your linked Solana wallet.
          </p>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {signingIn
                ? "Syncing workspace..."
                : "Continue with Google & Open Desk"}
            </span>
          </button>
          <button
            type="button"
            onClick={handleContinueLocalMode}
            className="w-full min-h-[40px] px-4 rounded-xl bg-[#0E0E12] hover:bg-white/[0.08] border border-white/[0.1] text-[#D4D4D8] text-xs font-medium transition-colors"
          >
            Continue in Local Paper Mode (Device Storage)
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-200 space-y-2.5">
            <p className="leading-relaxed">{error}</p>
            {authDomainHint && (
              <div className="pt-2 border-t border-red-500/20 space-y-2">
                <div className="flex items-center justify-between gap-2 bg-black/60 rounded-lg px-2.5 py-1.5 border border-white/[0.08]">
                  <code className="text-[11px] text-[#F4F4F5] truncate">
                    {authDomainHint.hostname}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyHostname(authDomainHint.hostname)}
                    className="text-[11px] text-white hover:text-[#D4D4D8] flex items-center gap-1 shrink-0"
                  >
                    {copiedDomain ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy domain</span>
                      </>
                    )}
                  </button>
                </div>
                <a
                  href={authDomainHint.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white underline underline-offset-2 hover:text-[#D4D4D8]"
                >
                  <span>Open Firebase Authorized Domains</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}
