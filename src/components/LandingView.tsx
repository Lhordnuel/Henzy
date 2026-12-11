import { ArrowRight, ArrowUpRight } from "lucide-react";
import { HenzyAvatar } from "./HenzyAvatar";

interface LandingViewProps {
  onTalkToHenzy: (initialPrompt?: string) => void;
  onExistingSignIn: () => void;
  hasOnboardingHistory: boolean;
}

const STARTER_PROMPTS = [
  "I trade new Solana meme launches and want strict rug & max-size guardrails.",
  "I hold core SOL ecosystem spot and want calmer morning briefs and sizing checks.",
  "I post X threads and short scripts about Solana flow—help match my writing voice.",
];

const CAPABILITIES = [
  {
    index: "01.",
    title: "Live Launch Scanner & Side Audit",
    description:
      "Stream fresh Solana DEX pairs every 5 seconds and click any row—or paste any mint—to inspect authorities, LP depth, and top-20 holder concentration right beside the tape.",
  },
  {
    index: "02.",
    title: "Mandate-Scaled Paper Swaps",
    description:
      "Check Jupiter quote impact and test entries against your own single-asset cap, minimum cash reserve, and daily trade count before risking real funds.",
  },
  {
    index: "03.",
    title: "Coach Chat & Voice-Matched Studio",
    description:
      "Work with Henzy in a 50/50 split beside the scanner or expand to full screen to audit your read-only wallet, review positions, and draft posts modeled on your past writing.",
  },
];

export function LandingView({
  onTalkToHenzy,
  onExistingSignIn,
  hasOnboardingHistory,
}: LandingViewProps) {
  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] flex flex-col">
      {/* Clean Top Bar */}
      <header className="h-16 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black shrink-0">
        <div className="max-w-6xl h-full mx-auto px-6 sm:px-10 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Henzy
          </span>

          <nav
            aria-label="Overview"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-[#A1A1AA]"
          >
            <a
              href="#how-it-works"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              How it works
            </a>
            <button
              type="button"
              onClick={() => onTalkToHenzy()}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Onboarding
            </button>
            <button
              type="button"
              onClick={onExistingSignIn}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Cloud sync
            </button>
          </nav>

          <button
            type="button"
            onClick={onExistingSignIn}
            className="min-h-[38px] px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.14] text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 dark:focus-visible:outline-white"
          >
            Sign in
          </button>
        </div>
      </header>

      {/* Main Asymmetric Split Hero */}
      <main className="flex-1 flex flex-col justify-center">
        <section className="max-w-6xl w-full mx-auto px-6 sm:px-10 py-14 sm:py-20 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
          {/* Left: Focal Proposition */}
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-medium text-slate-500 dark:text-[#8E8E98] tracking-normal">
              Solana DEX coach · On-chain risk audit · Paper swap desk
            </p>

            <h1 className="text-[clamp(2.35rem,4.6vw,3.85rem)] font-semibold tracking-tight text-slate-900 dark:text-white leading-[1.06] text-balance max-w-2xl">
              Meet Henzy before your next Solana entry.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 dark:text-[#A1A1AA] leading-relaxed max-w-xl">
              Start with a short conversation about what you trade, the risk rules you want enforced, and how you write. Henzy tunes your scanner, audits contract addresses beside the tape, and simulates every swap in paper mode.
            </p>

            <div className="flex flex-wrap items-center gap-5 pt-2">
              <button
                type="button"
                onClick={() => onTalkToHenzy()}
                className="min-h-[48px] px-7 py-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-sm font-semibold inline-flex items-center justify-center gap-2.5 active:scale-[0.99] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 dark:focus-visible:outline-white"
              >
                <span>
                  {hasOnboardingHistory ? "Continue chatting" : "Start chatting"}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onExistingSignIn}
                className="min-h-[40px] text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
              >
                Already have an account? Sign in
              </button>
            </div>
          </div>

          {/* Right: Interactive Conversation Entry Preview */}
          <div className="lg:col-span-5">
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0A0A0D] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center gap-3">
                <HenzyAvatar mood="idle" size="sm" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    Henzy
                  </div>
                  <div className="text-xs text-slate-500 dark:text-[#8E8E98] truncate">
                    Onboarding conversation
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-5">
                <p className="text-sm leading-relaxed text-slate-700 dark:text-[#D4D4D8]">
                  Before we open the desk, tell me what you trade on Solana, what risk line keeps you safe, and whether you publish market notes.
                </p>

                <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-white/[0.08]">
                  <p className="pt-3 text-xs font-medium text-slate-500 dark:text-[#8E8E98]">
                    Pick a reply to start right away
                  </p>
                  <div className="divide-y divide-slate-200 dark:divide-white/[0.08] -mx-5">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => onTalkToHenzy(prompt)}
                        className="w-full text-left px-5 py-3.5 text-[13px] leading-snug text-slate-700 hover:text-slate-900 hover:bg-slate-50 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.04] transition-colors flex items-start justify-between gap-3 group"
                      >
                        <span>{prompt}</span>
                        <ArrowUpRight className="w-4 h-4 shrink-0 mt-0.5 text-slate-400 group-hover:text-slate-900 dark:text-[#71717A] dark:group-hover:text-white transition-colors" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Numbered Editorial Capability Strip */}
        <section
          id="how-it-works"
          className="border-t border-slate-200 dark:border-white/[0.08]"
        >
          <div className="max-w-6xl mx-auto px-6 sm:px-10 py-10 grid grid-cols-1 md:grid-cols-12 gap-8">
            {CAPABILITIES.map((item, idx) => (
              <div
                key={item.index}
                className={`${
                  idx === 0 ? "md:col-span-5" : idx === 1 ? "md:col-span-3" : "md:col-span-4"
                } space-y-2`}
              >
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight">
                  <span className="font-mono text-slate-400 dark:text-[#71717A] mr-2">
                    {item.index}
                  </span>
                  {item.title}
                </h2>
                <p className="text-xs sm:text-[13px] leading-relaxed text-slate-600 dark:text-[#8E8E98]">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
