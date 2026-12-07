import {
  ArrowUp,
  CandlestickChart,
  Loader2,
  Radar,
  RotateCcw,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  ProactiveOpportunityMeta,
  TradingMarketFocus,
} from "../types/henzy";
import { HenzyAvatar, type HenzyMood } from "./HenzyAvatar";

interface ChatPanelProps {
  messages: ChatMessage[];
  streamingText: string;
  toolStatus: string | null;
  isSending: boolean;
  onSendMessage: (text: string) => void;
  onClearChat: () => void;
  onOpenOpportunity?: (opp: ProactiveOpportunityMeta) => void;
  onScanOpportunities?: () => void;
  scanningOpportunities?: boolean;
  tradingFocus?: TradingMarketFocus;
}

const FOCUS_QUICK_CHIPS: Record<TradingMarketFocus, string[]> = {
  meme: [
    "Audit my Solana wallet",
    "Safety check BONK",
    "Scan trending SOL tokens",
    "Research WIF",
    "Morning brief",
  ],
  perpetual: [
    "SOL-PERP setup",
    "JUP-PERP funding & setup",
    "Audit my Solana wallet",
    "Morning brief",
    "Draft a thread",
  ],
  spot: [
    "Audit my Solana wallet",
    "Should I buy SOL?",
    "Safety check JUP",
    "Morning brief",
    "Draft a post",
  ],
  all: [
    "Audit my Solana wallet",
    "Scan trending SOL tokens",
    "Safety check BONK",
    "SOL-PERP setup",
    "Morning brief",
  ],
};

function formatInlineSegments(
  line: string,
  isUser: boolean
): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong
          key={idx}
          className={`font-semibold ${isUser ? "text-black" : "text-white"}`}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className={`px-1.5 py-0.5 rounded tabular-nums text-[12px] ${
            isUser
              ? "bg-black/10 text-black"
              : "bg-white/[0.08] text-[#E4E4E7]"
          }`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedMessageText({
  text,
  isUser = false,
}: {
  text: string;
  isUser?: boolean;
}) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 text-[14px] leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={i} className="h-1" />;
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span
                className={`mt-0.5 ${isUser ? "text-black/60" : "text-[#A1A1AA]"}`}
              >
                •
              </span>
              <span>{formatInlineSegments(trimmed.slice(2), isUser)}</span>
            </div>
          );
        }
        return <p key={i}>{formatInlineSegments(line, isUser)}</p>;
      })}
    </div>
  );
}

export function ChatPanel({
  messages,
  streamingText,
  toolStatus,
  isSending,
  onSendMessage,
  onClearChat,
  onOpenOpportunity,
  onScanOpportunities,
  scanningOpportunities = false,
  tradingFocus = "all",
}: ChatPanelProps) {
  const quickChips = FOCUS_QUICK_CHIPS[tradingFocus] ?? FOCUS_QUICK_CHIPS.all;
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, toolStatus]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    setInput("");
    onSendMessage(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const lastMsg = messages[messages.length - 1];
  const henzyMood: HenzyMood = isSending
    ? streamingText
      ? "speaking"
      : "thinking"
    : lastMsg?.role === "henzy" &&
        (lastMsg.isError ||
          /\b(refus|violat|blocked|rule triggered|outside mandate)\b/i.test(
            lastMsg.text
          ))
      ? "alert"
      : lastMsg?.role === "henzy" &&
          /\b(executed|filled|saved|recorded|simulated)\b/i.test(lastMsg.text)
        ? "success"
        : "idle";

  return (
    <main className="flex flex-col h-full bg-black min-w-0">
      {/* Minimal Coach Thread Bar */}
      <div className="px-4 py-2 border-b border-white/[0.07] flex items-center justify-between gap-2 bg-black/80 backdrop-blur-md">
        <div className="flex items-center gap-2.5 text-xs text-[#8E8E98] min-w-0">
          <HenzyAvatar mood={henzyMood} size="xs" className="shrink-0" />
          <span className="font-medium text-[#F4F4F5] shrink-0">Henzy</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            {isSending
              ? toolStatus || (streamingText ? "Responding..." : "Thinking...")
              : "Mandate-bound paper coach"}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onScanOpportunities && (
            <button
              type="button"
              onClick={onScanOpportunities}
              disabled={isSending || scanningOpportunities}
              aria-label="Scan live setups"
              className="min-h-[34px] px-2.5 rounded-lg text-xs text-[#A1A1AA] hover:text-white hover:bg-white/[0.06] flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              {scanningOpportunities ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Radar className="w-3 h-3" />
              )}
              <span>{scanningOpportunities ? "Scanning" : "Scan"}</span>
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearChat}
              disabled={isSending}
              aria-label="Reset conversation"
              className="min-h-[34px] px-2.5 rounded-lg text-xs text-[#8E8E98] hover:text-white hover:bg-white/[0.06] flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>New</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Message Thread */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
        {messages.length === 0 && !isSending && (
          <div className="max-w-md mx-auto my-6 rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-5 space-y-3">
            <div className="flex items-center gap-3.5">
              <HenzyAvatar mood="idle" size="md" className="shrink-0" />
              <div>
                <h2 className="text-base font-semibold tracking-tight text-white">
                  Discipline first. Content second.
                </h2>
                <p className="text-[11px] text-[#8E8E98]">
                  Learns your style, risk limits, and voice as you chat.
                </p>
              </div>
            </div>
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              {tradingFocus === "meme"
                ? "Focused on Solana meme & long-tail tokens: live wallet audit, CoinGecko + DexScreener safety checks, Jupiter quotes, and scripts in your voice."
                : tradingFocus === "perpetual"
                  ? "Focused on Jupiter Perps paper desk: SOL-PERP, JUP-PERP & WIF-PERP funding, OI, leverage sizing, liquidation checks, and creator drafts in your voice."
                  : tradingFocus === "spot"
                    ? "Focused on Solana SPL spot & majors: live CoinGecko wallet audits, pre-swap safety scans, mandate sizing, and voice-matched content drafts."
                    : "Audit your linked Solana wallet, scan trending CoinGecko Solana flow, run pre-swap safety checks, or stage paper trades & voice-matched scripts."}
            </p>
            <div className="pt-3 border-t border-white/[0.07] space-y-1.5 text-xs text-[#8E8E98]">
              <div>• Live read-only Solana wallet audit + $10,000 paper desk</div>
              <div>• CoinGecko + DexScreener + Jupiter safety checks before swaps</div>
              <div>• Live market data · Data by CoinGecko API</div>
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === "user";
          return (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[86%] sm:max-w-[78%] px-4 py-3 ${
                  isUser
                    ? "bg-[#F4F4F5] text-[#050507] rounded-2xl rounded-br-sm"
                    : msg.isError
                      ? "bg-red-500/10 border border-red-500/30 text-red-200 rounded-2xl rounded-bl-sm"
                      : "bg-[#0D0D11] border border-white/[0.09] text-[#F4F4F5] rounded-2xl rounded-bl-sm"
                }`}
              >
                {!isUser && msg.proactive && (
                  <div className="mb-1.5 text-[11px] font-medium text-emerald-400">
                    Opportunity Alert · {msg.proactive.headline}
                  </div>
                )}

                <FormattedMessageText text={msg.text} isUser={isUser} />

                {!isUser && msg.proactive && onOpenOpportunity && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenOpportunity(msg.proactive!)}
                      className="min-h-[34px] px-3 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                      <span>
                        Open Chart &amp; Stage{" "}
                        {msg.proactive.marketKind === "perpetual"
                          ? `${msg.proactive.leverage || 3}x ${msg.proactive.side === "sell" ? "SHORT" : "LONG"} ${msg.proactive.symbol}`
                          : msg.proactive.suggestedUsd > 0
                            ? `$${msg.proactive.suggestedUsd} ${msg.proactive.symbol}`
                            : msg.proactive.symbol}
                      </span>
                    </button>
                  </div>
                )}

                <div
                  className={`mt-2 pt-1.5 border-t flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                    isUser
                      ? "border-black/10 text-black/60"
                      : "border-white/[0.07] text-[#71717A]"
                  }`}
                >
                  <span className="tabular-nums tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums truncate max-w-[230px]">
                        {Array.from(new Set(msg.toolCalls)).join(", ")}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })}

        {/* Active Streaming Bubble */}
        {isSending && (
          <div className="flex items-end gap-2 justify-start">
            <HenzyAvatar
              mood={streamingText ? "speaking" : "thinking"}
              size="xs"
              className="mb-1 shrink-0"
            />
            <div className="max-w-[82%] sm:max-w-[76%] px-4 py-3 bg-[#0D0D11] border border-white/[0.09] text-[#F4F4F5] rounded-2xl rounded-bl-sm space-y-2">
              {toolStatus && (
                <div className="flex items-center gap-2 text-xs text-[#D4D4D8] tabular-nums">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-white" />
                  <span>{toolStatus}</span>
                </div>
              )}

              {streamingText ? (
                <FormattedMessageText text={streamingText} />
              ) : (
                !toolStatus && (
                  <div className="flex items-center gap-2 text-xs text-[#8E8E98]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Thinking...</span>
                  </div>
                )
              )}
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Thumb-Zone Quick Chips + Composer */}
      <div className="border-t border-white/[0.08] bg-black/95 backdrop-blur-xl px-3 pt-2.5 pb-3 space-y-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={isSending}
              onClick={() => onSendMessage(chip)}
              className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#0E0E12] hover:bg-[#18181F] border border-white/[0.1] hover:border-white/25 text-xs font-medium text-[#E4E4E7] active:scale-95 transition-all whitespace-nowrap shrink-0 disabled:opacity-40"
            >
              {chip}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSending}
            placeholder="Message Henzy..."
            className="flex-1 resize-none rounded-2xl bg-[#0C0C10] border border-white/[0.12] px-4 py-3 text-sm text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35 max-h-32 min-h-[46px] transition-colors"
          />
          <button
            type="submit"
            disabled={isSending || !input.trim()}
            aria-label="Send message"
            className="h-[46px] w-[46px] sm:w-auto sm:px-4 rounded-2xl bg-[#F4F4F5] hover:bg-white text-black font-semibold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-30 disabled:hover:bg-[#F4F4F5] shrink-0 whitespace-nowrap"
          >
            <ArrowUp className="w-4 h-4 stroke-[2.25]" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </main>
  );
}
