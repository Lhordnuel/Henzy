import { ArrowRight, ShieldAlert } from "lucide-react";
import { motion } from "motion/react";
import { HenzyAvatar } from "./HenzyAvatar";

interface LandingViewProps {
  onTalkToHenzy: () => void;
  onExistingSignIn: () => void;
  hasOnboardingHistory: boolean;
}

export function LandingView({
  onTalkToHenzy,
  onExistingSignIn,
  hasOnboardingHistory,
}: LandingViewProps) {
  return (
    <div className="min-h-dvh bg-black text-[#F4F4F5] flex flex-col justify-between px-6 py-6 sm:px-10 sm:py-8 relative overflow-hidden">
      {/* Subtle silver atmospheric horizon */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[560px] h-[320px] rounded-full bg-white/[0.04] blur-[120px]"
      />

      {/* Minimal Header */}
      <header className="relative z-10 flex items-center justify-between gap-4 max-w-5xl w-full mx-auto">
        <span className="text-lg font-bold tracking-tight text-white">
          Henzy
        </span>
        <button
          type="button"
          onClick={onExistingSignIn}
          className="min-h-[40px] px-3.5 rounded-xl border border-white/[0.12] bg-[#0B0B0E] hover:bg-white/[0.07] text-xs font-medium text-[#E4E4E7] transition-colors whitespace-nowrap"
        >
          Sign in
        </button>
      </header>

      {/* Center Hero */}
      <main className="relative z-10 max-w-2xl w-full mx-auto my-auto py-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-6"
        >
          <div className="flex items-center gap-4">
            <HenzyAvatar mood="idle" size="lg" />
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#A1A1AA]">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Solana-native coach · CoinGecko data · Paper trading only</span>
            </div>
          </div>

          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.08]">
            Solana trading discipline, backed by live onchain audits.
          </h1>

          <p className="text-base sm:text-lg text-[#A1A1AA] leading-relaxed max-w-xl">
            Link your Solana wallet for live SPL holdings &amp; rug-risk coaching, screen long-tail tokens with CoinGecko + Jupiter quotes, paper trade Solana perps, and draft content in your real voice.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onTalkToHenzy}
              className="min-h-[50px] px-7 py-3 rounded-2xl bg-[#F4F4F5] hover:bg-white text-black text-sm font-semibold flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all whitespace-nowrap"
            >
              <span>
                {hasOnboardingHistory
                  ? "Continue talking to Henzy"
                  : "Talk to Henzy"}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onExistingSignIn}
              className="min-h-[50px] px-6 py-3 rounded-2xl bg-[#0B0B0E] hover:bg-white/[0.06] border border-white/[0.1] text-sm font-medium text-[#D4D4D8] transition-colors whitespace-nowrap"
            >
              Link Solana Wallet &amp; Open Desk
            </button>
          </div>
        </motion.div>
      </main>

      {/* Clean Capability Strip */}
      <footer className="relative z-10 max-w-5xl w-full mx-auto pt-6 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-[#8E8E98]">
        <div>
          <span className="text-[#F4F4F5] font-medium block mb-0.5">
            Live Solana Wallet Audit
          </span>
          CoinGecko-priced SOL &amp; SPL balances with concentration &amp; thin-pool alerts.
        </div>
        <div>
          <span className="text-[#F4F4F5] font-medium block mb-0.5">
            Jupiter Quotes &amp; Pre-Swap Safety
          </span>
          CoinGecko + DexScreener + Jupiter swap safety checks and Solana perp paper execution.
        </div>
        <div>
          <span className="text-[#F4F4F5] font-medium block mb-0.5">
            Voice-Matched Content
          </span>
          Post &amp; video script drafts modeled strictly from your past writing samples.
        </div>
      </footer>
    </div>
  );
}
