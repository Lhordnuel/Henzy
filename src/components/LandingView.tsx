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
    <div className="min-h-dvh bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] flex flex-col justify-between px-6 py-6 sm:px-10 sm:py-8 relative overflow-hidden">
      {/* Subtle atmospheric horizon */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[560px] h-[320px] rounded-full bg-slate-900/[0.04] dark:bg-white/[0.04] blur-[120px]"
      />

      {/* Minimal Header */}
      <header className="relative z-10 flex items-center justify-between gap-4 max-w-5xl w-full mx-auto">
        <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
          Henzy
        </span>
        <button
          type="button"
          onClick={onExistingSignIn}
          className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 dark:border-white/[0.12] dark:bg-[#0B0B0E] dark:hover:bg-white/[0.07] dark:text-[#E4E4E7] transition-colors whitespace-nowrap"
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
            <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-[#A1A1AA]">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Solana-native coach · CoinGecko data · Paper trading only</span>
            </div>
          </div>

          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 dark:text-white leading-[1.08] text-balance">
            Spot Solana rugs before they drain your wallet.
          </h1>

          <p className="text-base sm:text-lg text-slate-600 dark:text-[#A1A1AA] leading-relaxed max-w-xl">
            Paste any Solana CA for on-chain authority &amp; holder analysis, scan new DEX launches, audit your wallet against your mandate, and test entries with rug-scaled paper swaps.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onTalkToHenzy}
              className="min-h-[50px] px-7 py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-sm font-semibold flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all whitespace-nowrap"
            >
              <span>
                {hasOnboardingHistory ? "Open Henzy Chat" : "Start Chatting"}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onExistingSignIn}
              className="min-h-[50px] px-6 py-3 rounded-2xl bg-white hover:bg-slate-100 border border-slate-200 text-sm font-medium text-slate-700 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.06] dark:border-white/[0.1] dark:text-[#D4D4D8] transition-colors whitespace-nowrap"
            >
              Link Wallet or Cloud Sync
            </button>
          </div>
        </motion.div>
      </main>

      {/* Clean Capability Strip */}
      <footer className="relative z-10 max-w-5xl w-full mx-auto pt-6 border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-500 dark:text-[#8E8E98]">
        <div>
          <span className="text-slate-900 dark:text-[#F4F4F5] font-medium block mb-0.5">
            Live Solana Wallet Audit
          </span>
          CoinGecko-priced SOL &amp; SPL balances with concentration &amp; 1-click CA rug scans.
        </div>
        <div>
          <span className="text-slate-900 dark:text-[#F4F4F5] font-medium block mb-0.5">
            AI Rug Analyzer &amp; Launches
          </span>
          On-chain authorities, top-20 holder clustering, DexScreener launches, and rug-scaled Jupiter paper swaps.
        </div>
        <div>
          <span className="text-slate-900 dark:text-[#F4F4F5] font-medium block mb-0.5">
            Voice-Matched Content
          </span>
          Post &amp; video script drafts modeled strictly from your past writing samples.
        </div>
      </footer>
    </div>
  );
}
