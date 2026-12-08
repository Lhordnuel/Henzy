import {
  ArrowUp,
  CandlestickChart,
  Loader2,
  Radar,
  RotateCcw,
  Wallet,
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
  walletConnected?: boolean;
  onOpenWalletModal?: () => void;
}

const TOOL_LABELS: Record<string, string> = {
  get_coin_market_data: "CoinGecko prices",
  get_historical_prices: "Price history",
  get_trending_coins: "Trending",
  get_global_market: "Market overview",
  audit_solana_token_safety: "Safety check",
  get_solana_trending_radar: "Solana radar",
  research_meme_coin: "Meme research",
  simulate_jupiter_swap: "Jupiter quote",
  place_alpaca_paper_order: "Spot paper",
  get_perp_markets: "Perps telemetry",
  place_perp_paper_order: "Perp paper",
  get_solana_wallet_context: "Wallet audit",
  get_paper_portfolio: "Paper book",
  check_mandate: "Mandate check",
  place_paper_trade: "Paper trade",
  backtest_strategy: "Backtest",
  generate_morning_brief: "Morning brief",
  generate_after_report: "After report",
  draft_content: "Content draft",
  analyze_user_voice: "Voice check",
  proactive_market_scan: "Market scan",
  remember_user_fact: "Memory saved",
};

function formatToolLabel(name: string): string {
  return TOOL_LABELS[name] || name.replace(/_/g, " ");
}

const FOCUS_STARTERS: Record<TradingMarketFocus, string[]> = {
  meme: [
    "Scan trending Solana tokens — what's actually liquid vs a trap?",
    "Safety check BONK and get me a $250 Jupiter quote",
    "What should a meme trader's hard risk rules look like?",
  ],
  perpetual: [
    "Check SOL-PERP and JUP-PERP funding — anything worth sizing?",
    "Roast my leverage habits or walk me through a disciplined 3x setup",
    "Give me a quick Morning Brief",
  ],
  spot: [
    "What's moving in the Solana ecosystem today?",
    "Safety check JUP and price out a clean starter entry",
    "Give me a quick Morning Brief",
  ],
  all: [
    "What's actually moving on Solana today without the noise?",
    "Safety check BONK or check SOL-PERP funding",
    "Let's talk strategy — or audit my wallet if I drop an address",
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
          className={`px-1.5 py-0.5 rounded tabular-nums text-[13px] ${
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
    <div className="space-y-1.5 text-[15px] leading-[1.6]">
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
  walletConnected = false,
  onOpenWalletModal,
}: ChatPanelProps) {
  const starters = FOCUS_STARTERS[tradingFocus] ?? FOCUS_STARTERS.all;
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
      {/* Subtle Session Sub-bar */}
      <div className="px-4 sm:px-6 py-2 border-b border-white/[0.06] bg-black/80 backdrop-blur-md">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-[#8E8E98] min-w-0">
            <HenzyAvatar mood={henzyMood} size="xs" className="shrink-0" />
            <span className="font-medium text-[#F4F4F5] shrink-0">Henzy</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              {isSending
                ? toolStatus || (streamingText ? "Replying..." : "Thinking...")
                : "Solana trading mentor · Paper mode"}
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
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Radar className="w-3.5 h-3.5" />
                )}
                <span>{scanningOpportunities ? "Scanning" : "Scan"}</span>
              </button>
            )}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={onClearChat}
                disabled={isSending}
                aria-label="New conversation"
                className="min-h-[34px] px-2.5 rounded-lg text-xs text-[#8E8E98] hover:text-white hover:bg-white/[0.06] flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>New chat</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Centered Scrollable Thread */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
        <div className="max-w-3xl mx-auto space-y-4">
          {messages.length === 0 && !isSending && (
            <div className="py-10 sm:py-16 space-y-6">
              <div className="flex items-start gap-4">
                <HenzyAvatar mood="idle" size="md" className="shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold tracking-tight text-white">
                    What are we looking at today?
                  </h2>
                  <p className="text-sm text-[#A1A1AA] leading-relaxed max-w-xl">
                    Ask anything—scan Solana flow, sanity-check a token before you size it, talk strategy, or draft posts in your voice. I'll keep things light until real risk shows up.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                {starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isSending}
                    onClick={() => onSendMessage(prompt)}
                    className="text-left rounded-xl bg-[#0B0B0E] hover:bg-[#131318] border border-white/[0.08] hover:border-white/20 p-3.5 text-xs text-[#D4D4D8] hover:text-white leading-relaxed transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === "user";
            const readableTools = msg.toolCalls
              ? Array.from(new Set(msg.toolCalls)).map(formatToolLabel)
              : [];

            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className={`flex ${isUser ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[78%] px-4 py-3 ${
                    isUser
                      ? "bg-[#F4F4F5] text-[#050507] rounded-2xl rounded-br-sm"
                      : msg.isError
                        ? "bg-red-500/10 border border-red-500/30 text-red-200 rounded-2xl rounded-bl-sm"
                        : "bg-[#0B0B0E] border border-white/[0.08] text-[#F4F4F5] rounded-2xl rounded-bl-sm"
                  }`}
                >
                  {!isUser && msg.proactive && (
                    <div className="mb-1.5 text-xs font-medium text-emerald-400">
                      Setup spotted · {msg.proactive.headline}
                    </div>
                  )}

                  <FormattedMessageText text={msg.text} isUser={isUser} />

                  {!isUser && msg.proactive && onOpenOpportunity && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => onOpenOpportunity(msg.proactive!)}
                        className="min-h-[36px] px-3.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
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

                  {!isUser &&
                    !walletConnected &&
                    onOpenWalletModal &&
                    /wallet|phantom|solflare|link wallet|public address/i.test(
                      msg.text
                    ) && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={onOpenWalletModal}
                          className="min-h-[34px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>Link Solana Wallet</span>
                        </button>
                      </div>
                    )}

                  <div
                    className={`mt-2 pt-1.5 border-t flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                      isUser
                        ? "border-black/10 text-black/60"
                        : "border-white/[0.06] text-[#71717A]"
                    }`}
                  >
                    <span className="tabular-nums">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    {readableTools.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[260px]">
                          {readableTools.join(" · ")}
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
            <div className="flex items-end gap-2.5 justify-start">
              <HenzyAvatar
                mood={streamingText ? "speaking" : "thinking"}
                size="xs"
                className="mb-1 shrink-0"
              />
              <div className="max-w-[82%] sm:max-w-[76%] px-4 py-3 bg-[#0B0B0E] border border-white/[0.08] text-[#F4F4F5] rounded-2xl rounded-bl-sm space-y-2">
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
      </div>

      {/* Clean Centered Composer */}
      <div className="border-t border-white/[0.07] bg-black/95 backdrop-blur-xl px-4 sm:px-6 pt-3 pb-3">
        <div className="max-w-3xl mx-auto space-y-2">
          <form onSubmit={handleSubmit} className="flex items-end gap-2.5">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSending}
              placeholder="Ask Henzy anything — tokens, setups, risk math, or content..."
              className="flex-1 resize-none rounded-2xl bg-[#0B0B0E] border border-white/[0.12] px-4 py-3 text-sm text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35 max-h-36 min-h-[46px] transition-colors"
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
      </div>
    </main>
  );
}
