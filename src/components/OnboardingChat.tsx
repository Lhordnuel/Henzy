import { ArrowLeft, ArrowUp, Loader2, Lock, RotateCcw, Wallet } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { type GeminiContent, sendOnboardingTurn } from "../services/henzyChat";
import {
  loadChatMessages,
  loadOnboarding,
  saveChatMessages,
  saveOnboarding,
} from "../services/storage";
import { learnFromConversation } from "../services/userLearning";
import type {
  ChatMessage,
  ContentFormatPreference,
  OnboardingProfile,
  TradingMarketFocus,
} from "../types/henzy";
import { HenzyAvatar } from "./HenzyAvatar";
import { applyPresetWhitelistIfUntouched } from "./WalletAuthGate";

const MAX_ONBOARDING_MESSAGES = 20;

const ONBOARDING_FOCUS_CHOICES: Array<{
  id: TradingMarketFocus;
  label: string;
}> = [
  { id: "meme", label: "Solana Memes & Launches" },
  { id: "spot", label: "Solana Core Spot" },
  { id: "all", label: "Full Solana DEX" },
];

const ONBOARDING_FORMAT_CHOICES: Array<{
  id: ContentFormatPreference;
  label: string;
}> = [
  { id: "tweet", label: "X Posts" },
  { id: "thread", label: "Threads" },
  { id: "short_script", label: "Short Scripts" },
  { id: "youtube_script", label: "YouTube Scripts" },
  { id: "newsletter", label: "Newsletter" },
  { id: "alpha_call", label: "Alpha Calls" },
];

interface OnboardingChatProps {
  onBack: () => void;
  onOpenAuthGate: () => void;
}

const INITIAL_HENZY_GREETING: ChatMessage = {
  id: "onboard_welcome",
  role: "henzy",
  text: "I'm Henzy, your Solana DEX anti-rug and risk-sizing coach. Before we link your Solana wallet and open the desk, tell me three things:\n\n1. Do you focus on Solana Memes & New Launches, Solana Core Spot, or the Full Solana DEX?\n2. What content do you create (X posts, threads, short scripts, YouTube scripts, newsletter) and what angles do you cover?\n3. What risk rules matter most to you?\n\nYou can click your focus above or just reply naturally.",
  timestamp: new Date().toISOString(),
};

export function OnboardingChat({
  onBack,
  onOpenAuthGate,
}: OnboardingChatProps) {
  const [onboarding, setOnboarding] = useState<OnboardingProfile>(() =>
    loadOnboarding()
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const existing = loadChatMessages();
    return existing.length > 0 ? existing : [INITIAL_HENZY_GREETING];
  });
  const [geminiHistory, setGeminiHistory] = useState<GeminiContent[]>(() => {
    const existing = loadChatMessages();
    return existing
      .filter((m) => !m.isError)
      .map((m) => ({
        role: m.role === "user" ? "user" : "model",
        parts: [{ text: m.text }],
      }));
  });
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText]);

  const messagesUsed = onboarding.messagesUsed;
  const remaining = Math.max(0, MAX_ONBOARDING_MESSAGES - messagesUsed);
  const isRateLimited = messagesUsed >= MAX_ONBOARDING_MESSAGES;

  const extractGoalsFromUserMessages = (allMsgs: ChatMessage[]) => {
    const userTexts = allMsgs
      .filter((m) => m.role === "user")
      .map((m) => m.text.trim());
    if (userTexts.length === 0) return { tradingGoal: "", contentGoal: "" };

    const joined = userTexts.join(" | ");
    const contentMatch = userTexts.find((t) =>
      /(content|post|tweet|thread|voice|audience|x|twitter)/i.test(t)
    );
    return {
      tradingGoal: userTexts[0].slice(0, 900),
      contentGoal: (contentMatch || joined).slice(0, 900),
    };
  };

  const dedupeErrorText = (raw: string): string => {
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
      for (const p of parts) {
        if (!seen.has(p)) {
          seen.add(p);
          unique.push(p);
        }
      }
      return unique.join(" ");
    }
    return trimmed;
  };

  const sendPrompt = async (
    trimmed: string,
    retryErrorId?: string
  ) => {
    if (!trimmed || isSending) return;
    if (!retryErrorId && isRateLimited) return;

    let baseMessages = messages;
    let nextCount = messagesUsed;

    if (retryErrorId) {
      baseMessages = messages.filter((m) => m.id !== retryErrorId);
    } else {
      nextCount = messagesUsed + 1;
      const userMsg: ChatMessage = {
        id: `onb_u_${Date.now()}`,
        role: "user",
        text: trimmed,
        timestamp: new Date().toISOString(),
      };
      baseMessages = [...messages, userMsg];
      setInput("");
    }

    setMessages(baseMessages);
    saveChatMessages(baseMessages);
    setIsSending(true);
    setStreamingText("");

    const extracted = extractGoalsFromUserMessages(baseMessages);
    const updatedOnboarding: OnboardingProfile = {
      ...onboarding,
      messagesUsed: nextCount,
      tradingGoal: onboarding.tradingGoal || extracted.tradingGoal,
      contentGoal: extracted.contentGoal || onboarding.contentGoal,
    };
    setOnboarding(updatedOnboarding);
    saveOnboarding(updatedOnboarding);

    try {
      const result = await sendOnboardingTurn(
        geminiHistory,
        trimmed,
        nextCount,
        (delta) => setStreamingText((prev) => prev + delta)
      );

      const henzyMsg: ChatMessage = {
        id: `onb_h_${Date.now()}`,
        role: "henzy",
        text:
          result.finalText ||
          "Got it. Connect your Solana wallet and sign up when you're ready to open the full desk.",
        timestamp: new Date().toISOString(),
      };
      const finalMsgs = [...baseMessages, henzyMsg];
      setMessages(finalMsgs);
      saveChatMessages(finalMsgs);
      setGeminiHistory(result.updatedHistory);
      void learnFromConversation(finalMsgs);
    } catch (err) {
      // Do not consume discovery quota when the upstream call fails
      if (!retryErrorId) {
        const rolledBack = { ...updatedOnboarding, messagesUsed };
        setOnboarding(rolledBack);
        saveOnboarding(rolledBack);
      }
      const errText = dedupeErrorText(
        err instanceof Error ? err.message : "Failed to reach Henzy."
      );
      const errMsg: ChatMessage = {
        id: `onb_e_${Date.now()}`,
        role: "henzy",
        text: errText,
        timestamp: new Date().toISOString(),
        isError: true,
      };
      const finalMsgs = [...baseMessages, errMsg];
      setMessages(finalMsgs);
      saveChatMessages(finalMsgs);
    } finally {
      setIsSending(false);
      setStreamingText("");
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await sendPrompt(input.trim());
  };

  return (
    <div className="h-dvh flex flex-col bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] overflow-hidden">
      {/* Compact Header */}
      <header className="h-14 shrink-0 px-4 sm:px-6 border-b border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-black/95 backdrop-blur-xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to home"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 hover:text-slate-900 dark:bg-[#0B0B0E] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <HenzyAvatar
            mood={
              isSending ? (streamingText ? "speaking" : "thinking") : "idle"
            }
            size="sm"
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Henzy · Onboarding
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] tabular-nums">
              {messagesUsed} / {MAX_ONBOARDING_MESSAGES} discovery messages
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAuthGate}
          className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition-all whitespace-nowrap shrink-0"
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Connect Wallet</span>
        </button>
      </header>

      {/* Progress Bar */}
      <div className="h-[2px] w-full bg-slate-200 dark:bg-white/[0.06] shrink-0">
        <div
          className="h-full bg-slate-900 dark:bg-[#F4F4F5] transition-all duration-300"
          style={{
            width: `${Math.min(100, (messagesUsed / MAX_ONBOARDING_MESSAGES) * 100)}%`,
          }}
        />
      </div>

      {/* Quick Market Focus & Content Format Selector Strip */}
      <div className="border-b border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#070709] px-4 py-2.5 shrink-0">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-slate-500 dark:text-[#71717A] mr-1 shrink-0">
              I trade:
            </span>
            {ONBOARDING_FOCUS_CHOICES.map((opt) => {
              const active = onboarding.tradingFocus === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const next = { ...onboarding, tradingFocus: opt.id };
                    setOnboarding(next);
                    saveOnboarding(next);
                    applyPresetWhitelistIfUntouched(opt.id);
                  }}
                  className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                      : "bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#0E0E12] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {ONBOARDING_FORMAT_CHOICES.map((fmt) => {
              const selected = onboarding.contentFormats.includes(fmt.id);
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => {
                    const nextFormats = selected
                      ? onboarding.contentFormats.filter((f) => f !== fmt.id)
                      : [...onboarding.contentFormats, fmt.id];
                    const next = { ...onboarding, contentFormats: nextFormats };
                    setOnboarding(next);
                    saveOnboarding(next);
                  }}
                  className={`min-h-[26px] px-2 rounded-md text-[10px] font-medium whitespace-nowrap border transition-colors ${
                    selected
                      ? "bg-slate-900/10 text-slate-900 border-slate-400 dark:bg-white/[0.15] dark:text-white dark:border-white/30"
                      : "bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-900 dark:bg-black dark:border-white/[0.06] dark:text-[#71717A] dark:hover:text-white"
                  }`}
                >
                  {fmt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-3.5 max-w-2xl w-full mx-auto">
        {messages.map((msg, idx) => {
          const isUser = msg.role === "user";
          const displayText =
            !isUser && msg.isError ? dedupeErrorText(msg.text) : msg.text;
          let retryPrompt: string | null = null;
          if (!isUser && msg.isError) {
            for (let j = idx - 1; j >= 0; j--) {
              if (messages[j].role === "user") {
                retryPrompt = messages[j].text;
                break;
              }
            }
          }
          return (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[86%] px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap ${
                  isUser
                    ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black rounded-2xl rounded-br-sm"
                    : msg.isError
                      ? "bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200 rounded-2xl rounded-bl-sm"
                      : "bg-white border border-slate-200 text-slate-900 dark:bg-[#0D0D11] dark:border-white/[0.09] dark:text-[#F4F4F5] rounded-2xl rounded-bl-sm shadow-xs dark:shadow-none"
                }`}
              >
                <div>{displayText}</div>
                {!isUser && msg.isError && retryPrompt && (
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendPrompt(retryPrompt!, msg.id)}
                    className="mt-2 min-h-[28px] px-2.5 rounded-lg bg-white hover:bg-red-100/70 dark:bg-black/60 dark:hover:bg-black border border-red-300 dark:border-red-500/35 text-xs font-semibold text-red-800 dark:text-red-200 inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            </motion.div>
          );
        })}

        {isSending && (
          <div className="flex items-end gap-2 justify-start">
            <HenzyAvatar
              mood={streamingText ? "speaking" : "thinking"}
              size="xs"
              className="mb-1 shrink-0"
            />
            <div className="max-w-[82%] px-4 py-3 bg-white border border-slate-200 text-slate-900 dark:bg-[#0D0D11] dark:border-white/[0.09] dark:text-[#F4F4F5] rounded-2xl rounded-bl-sm text-[14px] leading-relaxed whitespace-pre-wrap shadow-xs dark:shadow-none">
              {streamingText ? (
                streamingText
              ) : (
                <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-[#8E8E98]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Thinking...</span>
                </span>
              )}
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Rate-Limited Composer or Wallet Auth Prompt */}
      <div className="border-t border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-black/95 backdrop-blur-xl px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-2xl mx-auto">
          {isRateLimited ? (
            <div className="rounded-2xl bg-slate-50 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.14] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-slate-900 dark:text-[#F4F4F5] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    20-message discovery limit reached
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                    Link your Solana wallet (Phantom/Solflare or public address) to unlock live SPL holdings audits, CoinGecko safety checks, Jupiter quotes, and paper trading.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAuthGate}
                className="min-h-[44px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <Wallet className="w-4 h-4" />
                <span>Link Solana Wallet &amp; Enter</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#71717A] px-1">
                <span>
                  Tell Henzy your trading focus &amp; content goals
                </span>
                <span className="tabular-nums">{remaining} left</span>
              </div>
              <form onSubmit={handleSubmit} className="flex items-end gap-2">
                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSubmit();
                    }
                  }}
                  disabled={isSending}
                  placeholder="Share your trading style and content goals..."
                  className="flex-1 resize-none rounded-2xl bg-slate-50 border border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-[#0C0C10] dark:border-white/[0.12] px-4 py-3 text-sm dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35 max-h-32 min-h-[46px] transition-colors"
                />
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  aria-label="Send onboarding message"
                  className="h-[46px] w-[46px] sm:w-auto sm:px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black font-semibold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-30 shrink-0"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.25]" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
