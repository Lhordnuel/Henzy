import {
  ArrowLeft,
  ArrowUp,
  CandlestickChart,
  Loader2,
  Maximize2,
  Minimize2,
  Radar,
  RotateCcw,
  Wallet,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  onSendMessage: (
    text: string,
    options?: { retryErrorId?: string }
  ) => void;
  onClearChat: () => void;
  onOpenOpportunity?: (opp: ProactiveOpportunityMeta) => void;
  onScanOpportunities?: () => void;
  scanningOpportunities?: boolean;
  tradingFocus?: TradingMarketFocus;
  walletConnected?: boolean;
  onOpenWalletModal?: () => void;
  chatSize?: "split" | "fullscreen";
  onToggleChatSize?: () => void;
  returnToAuditLabel?: string | null;
  onReturnToAudit?: () => void;
  onClose?: () => void;
}

const TOOL_LABELS: Record<string, string> = {
  get_coin_market_data: "CoinGecko prices",
  get_historical_prices: "Price history",
  get_trending_coins: "Trending",
  get_global_market: "Market overview",
  analyze_solana_token_rug_risk: "AI Rug Audit",
  get_solana_new_launches: "New launches",
  audit_solana_token_safety: "Safety check",
  get_solana_trending_radar: "Solana radar",
  research_meme_coin: "Meme research",
  simulate_jupiter_swap: "Jupiter quote",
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
    "Scan BONK (DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263) for rug risks and mandate size",
    "Show newest Solana DEX launches with clean liquidity",
    "Which rug red flags should force a $0 skip?",
  ],
  spot: [
    "Audit JUP (JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN) and check starter size",
    "What is moving across verified Solana ecosystem pools today?",
    "Give me a quick Morning Brief",
  ],
  all: [
    "Show newest Solana DEX launches with strong liquidity",
    "Run a deep rug scan on BONK (DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263)",
    "Audit my linked Solana wallet against my risk mandate",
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
          className={`font-semibold ${
            isUser
              ? "text-white dark:text-black"
              : "text-slate-900 dark:text-white"
          }`}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[12.5px] ${
            isUser
              ? "bg-white/15 text-white dark:bg-black/10 dark:text-black"
              : "bg-slate-100 text-slate-800 dark:bg-white/[0.08] dark:text-[#E4E4E7]"
          }`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function dedupeDisplayError(raw: string): string {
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

const FormattedMessageText = memo(function FormattedMessageText({
  text,
  isUser = false,
}: {
  text: string;
  isUser?: boolean;
}) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 text-[14.5px] leading-[1.6]">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={i} className="h-1" />;
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span
                className={`mt-0.5 ${
                  isUser
                    ? "text-white/70 dark:text-black/60"
                    : "text-slate-400 dark:text-[#A1A1AA]"
                }`}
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
});

const ChatMessageItem = memo(function ChatMessageItem({
  msg,
  retryPrompt,
  isSending,
  walletConnected,
  onSendMessage,
  onOpenOpportunity,
  onOpenWalletModal,
}: {
  msg: ChatMessage;
  retryPrompt: string | null;
  isSending: boolean;
  walletConnected: boolean;
  onSendMessage: (text: string, options?: { retryErrorId?: string }) => void;
  onOpenOpportunity?: (opp: ProactiveOpportunityMeta) => void;
  onOpenWalletModal?: () => void;
}) {
  const isUser = msg.role === "user";
  const readableTools = useMemo(
    () =>
      msg.toolCalls
        ? Array.from(new Set(msg.toolCalls)).map(formatToolLabel)
        : [],
    [msg.toolCalls]
  );
  const displayText =
    !isUser && msg.isError ? dedupeDisplayError(msg.text) : msg.text;
  const formattedTime = useMemo(
    () =>
      new Date(msg.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    [msg.timestamp]
  );

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[90%] sm:max-w-[80%] px-4 py-3 ${
          isUser
            ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-[#050507] rounded-xl rounded-br-sm"
            : msg.isError
              ? "bg-red-50 border border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200 rounded-xl rounded-bl-sm"
              : "bg-white border border-slate-200 text-slate-900 dark:bg-[#0A0A0D] dark:border-white/[0.08] dark:text-[#F4F4F5] rounded-xl rounded-bl-sm"
        }`}
      >
        {!isUser && msg.proactive && (
          <div className="mb-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Setup spotted · {msg.proactive.headline}
          </div>
        )}

        <FormattedMessageText text={displayText} isUser={isUser} />

        {!isUser && msg.isError && retryPrompt && (
          <div className="mt-2.5">
            <button
              type="button"
              disabled={isSending}
              onClick={() => onSendMessage(retryPrompt, { retryErrorId: msg.id })}
              className="min-h-[30px] px-3 rounded-lg bg-white hover:bg-red-100/70 dark:bg-black border border-red-300 dark:border-red-500/35 text-xs font-semibold text-red-800 dark:text-red-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {!isUser && msg.proactive && onOpenOpportunity && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => onOpenOpportunity(msg.proactive!)}
              className="min-h-[34px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <CandlestickChart className="w-3.5 h-3.5" />
              <span>
                Open chart ·{" "}
                {msg.proactive.suggestedUsd > 0
                  ? `$${msg.proactive.suggestedUsd} ${msg.proactive.symbol}`
                  : msg.proactive.symbol}
              </span>
            </button>
          </div>
        )}

        {!isUser &&
          !walletConnected &&
          onOpenWalletModal &&
          /wallet|phantom|solflare|link wallet|public address/i.test(msg.text) && (
            <div className="mt-3">
              <button
                type="button"
                onClick={onOpenWalletModal}
                className="min-h-[32px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-900 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:border-white/[0.1] text-xs font-medium dark:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Link Solana wallet</span>
              </button>
            </div>
          )}

        <div
          className={`mt-2 pt-1.5 border-t flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
            isUser
              ? "border-white/15 text-white/70 dark:border-black/10 dark:text-black/60"
              : "border-slate-100 text-slate-500 dark:border-white/[0.06] dark:text-[#71717A]"
          }`}
        >
          <span className="font-mono tabular-nums">{formattedTime}</span>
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
    </div>
  );
});

export const ChatPanel = memo(function ChatPanel({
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
  chatSize = "split",
  onToggleChatSize,
  returnToAuditLabel,
  onReturnToAudit,
  onClose,
}: ChatPanelProps) {
  const starters = FOCUS_STARTERS[tradingFocus] ?? FOCUS_STARTERS.all;
  const [input, setInput] = useState("");
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);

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
  }, [messages.length, streamingText, toolStatus]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    isNearBottomRef.current = true;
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

  const isFullscreen = chatSize === "fullscreen";

  return (
    <section
      aria-label="Henzy chat"
      className="flex-1 w-full flex flex-col h-full bg-slate-50 dark:bg-black min-w-0"
    >
      {/* Solid Session Header */}
      <div className="h-12 shrink-0 px-4 sm:px-6 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0A0A0D] flex items-center">
        <div
          className={`${
            isFullscreen ? "max-w-3xl" : "max-w-none"
          } w-full mx-auto flex items-center justify-between gap-2 min-w-0`}
        >
          <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-[#8E8E98] min-w-0">
            <HenzyAvatar mood={henzyMood} size="xs" className="shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] shrink-0 whitespace-nowrap">
              Henzy Chat
            </span>
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline truncate">
              {isSending
                ? toolStatus || (streamingText ? "Replying..." : "Thinking...")
                : "Solana coach · Paper mode"}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {returnToAuditLabel && onReturnToAudit && (
              <button
                type="button"
                onClick={onReturnToAudit}
                className="min-h-[30px] px-2.5 rounded-md border border-slate-200 dark:border-white/[0.1] bg-slate-50 hover:bg-slate-100 dark:bg-black dark:hover:bg-white/[0.06] text-[11px] font-medium text-slate-700 dark:text-[#D4D4D8] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3 h-3" />
                <span className="truncate max-w-[96px]">
                  {returnToAuditLabel} audit
                </span>
              </button>
            )}

            {onScanOpportunities && (
              <button
                type="button"
                onClick={onScanOpportunities}
                disabled={isSending || scanningOpportunities}
                aria-label="Scan live setups"
                className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-[#A1A1AA] dark:hover:text-white dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {scanningOpportunities ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Radar className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {scanningOpportunities ? "Scanning" : "Find setup"}
                </span>
              </button>
            )}

            {messages.length > 0 && (
              <button
                type="button"
                onClick={onClearChat}
                disabled={isSending}
                aria-label="Start new conversation"
                className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-[#8E8E98] dark:hover:text-white dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden md:inline">New</span>
              </button>
            )}

            {onToggleChatSize && (
              <button
                type="button"
                onClick={onToggleChatSize}
                aria-label={
                  isFullscreen ? "Switch to 50/50 split view" : "Expand chat full screen"
                }
                title={isFullscreen ? "50/50 split (Esc)" : "Full screen"}
                className="hidden lg:inline-flex min-h-[30px] px-2.5 rounded-md border border-slate-200 dark:border-white/[0.1] text-[11px] font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.06] items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>50/50 split</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Full screen</span>
                  </>
                )}
              </button>
            )}

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chat"
                className="min-h-[30px] min-w-[30px] rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-[#8E8E98] dark:hover:text-white dark:hover:bg-white/[0.06] inline-flex items-center justify-center transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Centered Scrollable Thread */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-6"
      >
        <div className="max-w-3xl mx-auto space-y-4">
          {messages.length === 0 && !isSending && (
            <div className="py-10 sm:py-16 space-y-6">
              <div className="flex items-start gap-4">
                <HenzyAvatar mood="idle" size="md" className="shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
                    What are we reviewing?
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-[#A1A1AA] leading-relaxed max-w-xl">
                    Paste a Solana contract address to audit, scan fresh DEX launches, check position sizing against your mandate, or draft a post in your voice.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-white/[0.08] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0A0A0D] overflow-hidden">
                {starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isSending}
                    onClick={() => {
                      isNearBottomRef.current = true;
                      onSendMessage(prompt);
                    }}
                    className="w-full text-left px-4 py-3 text-[13px] text-slate-700 hover:text-slate-900 hover:bg-slate-50 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.04] leading-snug transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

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
              <ChatMessageItem
                key={msg.id}
                msg={msg}
                retryPrompt={retryPrompt}
                isSending={isSending}
                walletConnected={walletConnected}
                onSendMessage={onSendMessage}
                onOpenOpportunity={onOpenOpportunity}
                onOpenWalletModal={onOpenWalletModal}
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
              <div className="max-w-[85%] sm:max-w-[78%] px-4 py-3 bg-white border border-slate-200 text-slate-900 dark:bg-[#0A0A0D] dark:border-white/[0.08] dark:text-[#F4F4F5] rounded-xl rounded-bl-sm space-y-2">
                {toolStatus && (
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#D4D4D8] tabular-nums">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-slate-900 dark:text-white" />
                    <span>{toolStatus}</span>
                  </div>
                )}

                {streamingText ? (
                  <FormattedMessageText text={streamingText} />
                ) : (
                  !toolStatus && (
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-[#8E8E98]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Thinking...</span>
                    </div>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Solid Centered Composer */}
      <div className="border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black px-4 sm:px-6 py-3 shrink-0">
        <div className="max-w-3xl mx-auto">
          <form onSubmit={handleSubmit} className="flex items-end gap-2.5">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSending}
              placeholder="Ask Henzy anything — tokens, setups, risk math, or content..."
              className="flex-1 resize-none rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-[#0A0A0D] dark:border-white/[0.12] px-4 py-3 text-sm dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35 max-h-36 min-h-[46px] transition-colors"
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
      </div>
    </section>
  );
});
