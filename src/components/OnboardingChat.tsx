import { ArrowLeft, ArrowUp, Loader2, Lock, RotateCcw } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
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
  { id: "meme", label: "Memes & Launches" },
  { id: "spot", label: "Core Spot" },
  { id: "all", label: "Full Solana DEX" },
];

const ONBOARDING_FORMAT_CHOICES: Array<{
  id: ContentFormatPreference;
  label: string;
}> = [
  { id: "tweet", label: "X Posts" },
  { id: "thread", label: "Threads" },
  { id: "short_script", label: "Short Scripts" },
  { id: "youtube_script", label: "YouTube" },
  { id: "newsletter", label: "Newsletter" },
  { id: "alpha_call", label: "Alpha Calls" },
];

interface OnboardingChatProps {
  onBack: () => void;
  onOpenAuthGate: () => void;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
}

const INITIAL_HENZY_GREETING: ChatMessage = {
  id: "onboard_welcome",
  role: "henzy",
  text: "I'm Henzy, your Solana DEX anti-rug and risk-sizing coach. Before you sign in and open the desk, tell me a bit about how you trade:\n\n1. Do you focus on Memes & New Launches, Core Spot, or the Full Solana DEX?\n2. What risk rules matter most to you (max size per token, cash reserve, daily limit)?\n3. Do you create market content like X posts, threads, or short scripts?\n\nReply naturally below or tap your focus above—when you're ready, hit Sign in & Enter.",
  timestamp: new Date().toISOString(),
};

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
    return Array.from(new Set(parts)).join(" ");
  }
  return trimmed;
}

function extractGoalsFromUserMessages(allMsgs: ChatMessage[]) {
  const userTexts = allMsgs
    .filter((m) => m.role === "user")
    .map((m) => m.text.trim());
  if (userTexts.length === 0) return { tradingGoal: "", contentGoal: "" };

  const joined = userTexts.join(" | ");
  const contentMatch = userTexts.find((t) =>
    /(content|post|tweet|thread|voice|audience|script|newsletter|x|twitter)/i.test(
      t
    )
  );
  return {
    tradingGoal: userTexts[0].slice(0, 900),
    contentGoal: (contentMatch || joined).slice(0, 900),
  };
}

const OnboardingMessageBubble = memo(function OnboardingMessageBubble({
  msg,
  retryPrompt,
  isSending,
  onRetry,
}: {
  msg: ChatMessage;
  retryPrompt: string | null;
  isSending: boolean;
  onRetry: (prompt: string, errorId: string) => void;
}) {
  const isUser = msg.role === "user";
  const displayText =
    !isUser && msg.isError ? dedupeErrorText(msg.text) : msg.text;

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[86%] px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
          isUser
            ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black rounded-xl rounded-br-sm"
            : msg.isError
              ? "bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200 rounded-xl rounded-bl-sm"
              : "bg-white border border-slate-200 text-slate-900 dark:bg-[#0A0A0D] dark:border-white/[0.08] dark:text-[#F4F4F5] rounded-xl rounded-bl-sm"
        }`}
      >
        <div>{displayText}</div>
        {!isUser && msg.isError && retryPrompt && (
          <button
            type="button"
            disabled={isSending}
            onClick={() => onRetry(retryPrompt, msg.id)}
            className="mt-2.5 min-h-[30px] px-3 rounded-lg bg-white hover:bg-red-100/70 dark:bg-black border border-red-300 dark:border-red-500/35 text-xs font-semibold text-red-800 dark:text-red-200 inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        )}
      </div>
    </div>
  );
});

export function OnboardingChat({
  onBack,
  onOpenAuthGate,
  initialPrompt,
  onConsumeInitialPrompt,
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
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const consumedPromptRef = useRef<string | null>(null);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText]);

  const messagesUsed = onboarding.messagesUsed;
  const remaining = Math.max(0, MAX_ONBOARDING_MESSAGES - messagesUsed);
  const isRateLimited = messagesUsed >= MAX_ONBOARDING_MESSAGES;

  const stateRef = useRef({
    messages,
    geminiHistory,
    onboarding,
    isSending,
  });
  stateRef.current = { messages, geminiHistory, onboarding, isSending };

  const sendPrompt = useCallback(
    async (rawText: string, retryErrorId?: string) => {
      const trimmed = rawText.trim();
      const snap = stateRef.current;
      if (!trimmed || snap.isSending) return;
      if (!retryErrorId && snap.onboarding.messagesUsed >= MAX_ONBOARDING_MESSAGES) {
        return;
      }

      isNearBottomRef.current = true;
      let baseMessages = snap.messages;
      let nextCount = snap.onboarding.messagesUsed;

      if (retryErrorId) {
        baseMessages = snap.messages.filter((m) => m.id !== retryErrorId);
      } else {
        nextCount = snap.onboarding.messagesUsed + 1;
        const userMsg: ChatMessage = {
          id: `onb_u_${Date.now()}`,
          role: "user",
          text: trimmed,
          timestamp: new Date().toISOString(),
        };
        baseMessages = [...snap.messages, userMsg];
        setInput("");
      }

      setMessages(baseMessages);
      saveChatMessages(baseMessages);
      setIsSending(true);
      setStreamingText("");

      const extracted = extractGoalsFromUserMessages(baseMessages);
      const updatedOnboarding: OnboardingProfile = {
        ...snap.onboarding,
        messagesUsed: nextCount,
        tradingGoal: snap.onboarding.tradingGoal || extracted.tradingGoal,
        contentGoal: extracted.contentGoal || snap.onboarding.contentGoal,
      };
      setOnboarding(updatedOnboarding);
      saveOnboarding(updatedOnboarding);

      try {
        const result = await sendOnboardingTurn(
          snap.geminiHistory,
          trimmed,
          nextCount,
          (delta) => setStreamingText((prev) => prev + delta)
        );

        const henzyMsg: ChatMessage = {
          id: `onb_h_${Date.now()}`,
          role: "henzy",
          text:
            result.finalText ||
            "Got it. Sign in and optionally link your read-only Solana wallet whenever you're ready to open the desk.",
          timestamp: new Date().toISOString(),
        };
        const finalMsgs = [...baseMessages, henzyMsg];
        setMessages(finalMsgs);
        saveChatMessages(finalMsgs);
        setGeminiHistory(result.updatedHistory);
        void learnFromConversation(finalMsgs);
      } catch (err) {
        if (!retryErrorId) {
          const rolledBack = {
            ...updatedOnboarding,
            messagesUsed: snap.onboarding.messagesUsed,
          };
          setOnboarding(rolledBack);
          saveOnboarding(rolledBack);
        }
        const errMsg: ChatMessage = {
          id: `onb_e_${Date.now()}`,
          role: "henzy",
          text: dedupeErrorText(
            err instanceof Error ? err.message : "Failed to reach Henzy."
          ),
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
    },
    []
  );

  // Auto-send a starter prompt clicked on the Landing page exactly once
  useEffect(() => {
    const prompt = initialPrompt?.trim();
    if (!prompt || consumedPromptRef.current === prompt) return;
    consumedPromptRef.current = prompt;
    onConsumeInitialPrompt?.();
    void sendPrompt(prompt);
  }, [initialPrompt, onConsumeInitialPrompt, sendPrompt]);

  const handleRetry = useCallback(
    (prompt: string, errorId: string) => {
      void sendPrompt(prompt, errorId);
    },
    [sendPrompt]
  );

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    void sendPrompt(input);
  };

  const progressPct = Math.min(
    100,
    Math.round((messagesUsed / MAX_ONBOARDING_MESSAGES) * 100)
  );

  return (
    <div className="h-dvh flex flex-col bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] overflow-hidden">
      {/* Solid Compact Header */}
      <header className="h-14 shrink-0 px-4 sm:px-6 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to home"
            className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0A0A0D] flex items-center justify-center text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-white transition-colors shrink-0"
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
              Henzy
            </div>
            <div className="text-xs text-slate-500 dark:text-[#8E8E98] tabular-nums truncate">
              Onboarding · {messagesUsed} / {MAX_ONBOARDING_MESSAGES} messages
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAuthGate}
          className="min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          Sign in &amp; Enter
        </button>
      </header>

      {/* Hairline Discovery Progress */}
      <div className="h-[2px] w-full bg-slate-200 dark:bg-white/[0.06] shrink-0 overflow-hidden">
        <div
          className="h-full bg-slate-900 dark:bg-[#F4F4F5] origin-left transition-transform duration-200"
          style={{ transform: `scaleX(${progressPct / 100})` }}
        />
      </div>

      {/* Market Focus & Content Format Selector Strip */}
      <div className="border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0A0A0D] px-4 sm:px-6 py-2.5 shrink-0">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08] overflow-x-auto no-scrollbar">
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
                  className={`min-h-[28px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "bg-white text-slate-900 dark:bg-[#F4F4F5] dark:text-black font-semibold"
                      : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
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
                  className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selected
                      ? "bg-slate-900/10 text-slate-900 border-slate-400 dark:bg-white/[0.14] dark:text-white dark:border-white/30"
                      : "bg-transparent border-slate-200 text-slate-500 hover:text-slate-900 dark:border-white/[0.08] dark:text-[#8E8E98] dark:hover:text-white"
                  }`}
                >
                  {fmt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrollable Thread */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-6"
      >
        <div className="max-w-3xl mx-auto space-y-3.5">
          {messages.map((msg, idx) => {
            let retryPrompt: string | null = null;
            if (msg.role !== "user" && msg.isError) {
              for (let j = idx - 1; j >= 0; j--) {
                if (messages[j].role === "user") {
                  retryPrompt = messages[j].text;
                  break;
                }
              }
            }
            return (
              <OnboardingMessageBubble
                key={msg.id}
                msg={msg}
                retryPrompt={retryPrompt}
                isSending={isSending}
                onRetry={handleRetry}
              />
            );
          })}

          {isSending && (
            <div className="flex items-end gap-2.5 justify-start">
              <HenzyAvatar
                mood={streamingText ? "speaking" : "thinking"}
                size="xs"
                className="mb-1 shrink-0"
              />
              <div className="max-w-[82%] px-4 py-3 bg-white border border-slate-200 text-slate-900 dark:bg-[#0A0A0D] dark:border-white/[0.08] dark:text-[#F4F4F5] rounded-xl rounded-bl-sm text-sm leading-relaxed whitespace-pre-wrap">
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
        </div>
      </div>

      {/* Solid Composer Bar */}
      <div className="border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
        <div className="max-w-3xl mx-auto">
          {isRateLimited ? (
            <div className="rounded-xl bg-slate-50 dark:bg-[#0A0A0D] border border-slate-200 dark:border-white/[0.12] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-slate-900 dark:text-[#F4F4F5] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Discovery conversation complete
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                    Sign in to save your setup, audit your read-only Solana wallet, and open the live DEX scanner.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAuthGate}
                className="min-h-[42px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Sign in &amp; Enter
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#71717A] px-0.5">
                <span>Tell Henzy your trading focus, risk rules, or content goals</span>
                <span className="font-mono tabular-nums">{remaining} left</span>
              </div>
              <form onSubmit={handleSubmit} className="flex items-end gap-2.5">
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
                  placeholder="Share your trading style and risk rules..."
                  className="flex-1 resize-none rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-[#0A0A0D] dark:border-white/[0.12] px-4 py-3 text-sm dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35 max-h-32 min-h-[46px] transition-colors"
                />
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  aria-label="Send message"
                  className="h-[46px] w-[46px] sm:w-auto sm:px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-30 shrink-0 whitespace-nowrap"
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
