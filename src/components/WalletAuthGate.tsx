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
import { useState } from "react";
import {
  getFirebaseAuthErrorDetails,
  signInWithGooglePopup,
} from "../lib/firebase";
import {
  ensureUserProfile,
  setFirestoreActiveUser,
} from "../services/firestoreSync";
import {
  loadOnboarding,
  saveLocalMode,
  saveOnboarding,
  syncLocalFromFirestore,
} from "../services/storage";

interface WalletAuthGateProps {
  onClose: () => void;
  onAuthenticated: () => void;
}

export function WalletAuthGate({
  onClose,
  onAuthenticated,
}: WalletAuthGateProps) {
  const { publicKey, connected, signMessage } = useWallet();
  const { setVisible } = useWalletModal();

  const [onboarding, setOnboarding] = useState(() => loadOnboarding());
  const [manualAddress, setManualAddress] = useState(
    () => onboarding.walletAddress ?? ""
  );
  const [verifyingWallet, setVerifyingWallet] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authDomainHint, setAuthDomainHint] = useState<{
    hostname: string;
    consoleUrl: string;
  } | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const activeAddress = publicKey?.toBase58() || onboarding.walletAddress || "";

  const handleVerifyWalletSignature = async () => {
    if (!publicKey || !signMessage) {
      setError(
        "Connected wallet does not support message signing. You can still link a read-only address below."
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

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    setAuthDomainHint(null);
    try {
      const user = await signInWithGooglePopup();
      const finalOnboarding = {
        ...onboarding,
        walletAddress: activeAddress || onboarding.walletAddress,
        completed: true,
      };
      saveOnboarding(finalOnboarding);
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
    const finalOnboarding = {
      ...onboarding,
      walletAddress: activeAddress || onboarding.walletAddress,
      completed: true,
    };
    saveOnboarding(finalOnboarding);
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
        className="w-full max-w-md rounded-2xl bg-[#0B0B0E] border border-white/[0.12] p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white tracking-tight">
              Connect Wallet &amp; Unlock Desk
            </h2>
            <p className="text-xs text-[#8E8E98] mt-1 leading-relaxed">
              Link your read-only Solana wallet, then sign in to save your portfolio, mandate, and drafts to your private database.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signup modal"
            className="min-h-[36px] min-w-[36px] rounded-xl text-[#8E8E98] hover:text-white hover:bg-white/[0.06] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step 1: Solana Wallet */}
        <div className="rounded-xl bg-black border border-white/[0.08] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">
              1. Solana Wallet (Read-Only)
            </span>
            {onboarding.walletVerified ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified
              </span>
            ) : activeAddress ? (
              <span className="text-[#A1A1AA]">Linked</span>
            ) : (
              <span className="text-[#71717A]">Optional</span>
            )}
          </div>

          {!connected || !publicKey ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setVisible(true)}
                className="w-full min-h-[42px] px-4 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Wallet className="w-4 h-4" />
                <span>Connect Phantom / Solflare</span>
              </button>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={manualAddress}
                  onChange={(e) => setManualAddress(e.target.value)}
                  placeholder="Or paste Solana public address..."
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#0B0B0E] border border-white/[0.1] text-xs text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35"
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
                <span className="text-[#E4E4E7] tabular-nums">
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
                      : "Verify Wallet Signature"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Google Auth for Private Database + Local Mode fallback */}
        <div className="rounded-xl bg-black border border-white/[0.08] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-white">
            2. Create Account &amp; Sync Workspace
          </div>
          <p className="text-[11px] text-[#8E8E98] leading-relaxed">
            Sign in with Google to sync your paper trades, mandate rules, and drafts to Firebase, or open immediately in Local Paper Mode.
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
