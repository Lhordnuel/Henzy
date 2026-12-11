import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { type GeminiContent, sendHenzyMessage } from "../services/henzyChat";
import { scanAndMaybeTextFirst } from "../services/opportunityScanner";
import { loadChatMessages, saveChatMessages } from "../services/storage";
import { learnFromConversation } from "../services/userLearning";
import type {
  ChatMessage,
  ProactiveOpportunityMeta,
  TradingMarketFocus,
} from "../types/henzy";
import { ChatPanel } from "./ChatPanel";

export interface WorkspaceChatHandle {
  sendPrompt: (text: string) => void;
}

interface WorkspaceChatPaneProps {
  isVisible: boolean;
  chatSize: "split" | "fullscreen";
  onToggleChatSize: () => void;
  onClose: () => void;
  onUnreadChange: (unread: boolean) => void;
  onOpenStudio: () => void;
  onOpenOpportunity: (opp: ProactiveOpportunityMeta) => void;
  onOpenWalletModal: () => void;
  tradingFocus: TradingMarketFocus;
  walletConnected: boolean;
  returnToAuditLabel?: string | null;
  onReturnToAudit?: () => void;
}

function dedupeClientError(raw: string): string {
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

function toGeminiHistory(msgs: ChatMessage[]): GeminiContent[] {
  return msgs
    .filter((m) => !m.isError)
    .map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: m.text }],
    }));
}

export const WorkspaceChatPane = memo(
  forwardRef<WorkspaceChatHandle, WorkspaceChatPaneProps>(
    function WorkspaceChatPane(
      {
        isVisible,
        chatSize,
        onToggleChatSize,
        onClose,
        onUnreadChange,
        onOpenStudio,
        onOpenOpportunity,
        onOpenWalletModal,
        tradingFocus,
        walletConnected,
        returnToAuditLabel,
        onReturnToAudit,
      },
      ref
    ) {
      const [messages, setMessages] = useState<ChatMessage[]>(() =>
        loadChatMessages()
      );
      const geminiHistoryRef = useRef<GeminiContent[]>(
        toGeminiHistory(loadChatMessages())
      );
      const messagesRef = useRef(messages);
      messagesRef.current = messages;

      const [isSending, setIsSending] = useState(false);
      const isSendingRef = useRef(false);
      const [streamingText, setStreamingText] = useState("");
      const [toolStatus, setToolStatus] = useState<string | null>(null);
      const [scanningNow, setScanningNow] = useState(false);

      const isVisibleRef = useRef(isVisible);
      isVisibleRef.current = isVisible;

      const lastSavedSigRef = useRef<string>(
        messages.length > 0
          ? `${messages.length}:${messages[messages.length - 1].id}`
          : "0"
      );

      useEffect(() => {
        if (isVisible) {
          onUnreadChange(false);
        }
      }, [isVisible, onUnreadChange]);

      useEffect(() => {
        const onStateUpdated = () => {
          const restored = loadChatMessages();
          const sig =
            restored.length > 0
              ? `${restored.length}:${restored[restored.length - 1].id}`
              : "0";
          if (sig === lastSavedSigRef.current) return;
          const prevLen = messagesRef.current.length;
          lastSavedSigRef.current = sig;
          setMessages(restored);
          if (geminiHistoryRef.current.length === 0 && restored.length > 0) {
            geminiHistoryRef.current = toGeminiHistory(restored);
          }
          if (
            !isVisibleRef.current &&
            restored.length > prevLen &&
            restored[restored.length - 1]?.role === "henzy"
          ) {
            onUnreadChange(true);
          }
        };
        window.addEventListener("henzy-state-updated", onStateUpdated);
        return () =>
          window.removeEventListener("henzy-state-updated", onStateUpdated);
      }, [onUnreadChange]);

      const handleScanOpportunity = useCallback(
        async (opts?: { force?: boolean; isInitialGreeting?: boolean }) => {
          if (isSendingRef.current) return;
          if (!opts?.force && typeof document !== "undefined" && document.hidden) {
            return;
          }
          setScanningNow(true);
          try {
            await scanAndMaybeTextFirst(opts);
          } finally {
            setScanningNow(false);
          }
        },
        []
      );

      // Gentle background opportunity scan (never runs on mount immediately to keep entry snappy)
      useEffect(() => {
        const initialTimer = window.setTimeout(() => {
          const existing = loadChatMessages();
          if (existing.length === 0) {
            void handleScanOpportunity({ isInitialGreeting: true });
          }
        }, 4_000);

        const interval = window.setInterval(() => {
          void handleScanOpportunity({ force: false });
        }, 5 * 60 * 1000);

        return () => {
          window.clearTimeout(initialTimer);
          window.clearInterval(interval);
        };
      }, [handleScanOpportunity]);

      const handleSendMessage = useCallback(
        async (text: string, options?: { retryErrorId?: string }) => {
          const trimmed = text.trim();
          if (!trimmed || isSendingRef.current) return;

          const current = messagesRef.current;
          const baseMessages = options?.retryErrorId
            ? current.filter((m) => m.id !== options.retryErrorId)
            : [
                ...current,
                {
                  id: `msg_u_${Date.now()}`,
                  role: "user" as const,
                  text: trimmed,
                  timestamp: new Date().toISOString(),
                },
              ];

          lastSavedSigRef.current =
            baseMessages.length > 0
              ? `${baseMessages.length}:${baseMessages[baseMessages.length - 1].id}`
              : "0";
          setMessages(baseMessages);
          saveChatMessages(baseMessages);

          isSendingRef.current = true;
          setIsSending(true);
          setStreamingText("");
          setToolStatus(null);

          try {
            const result = await sendHenzyMessage(
              geminiHistoryRef.current,
              trimmed,
              {
                onTextChunk: (delta) => {
                  setStreamingText((prev) => prev + delta);
                },
                onToolStatus: (status) => {
                  setToolStatus(status);
                },
                onToolCalled: (toolName) => {
                  if (
                    toolName === "generate_morning_brief" ||
                    toolName === "generate_after_report" ||
                    toolName === "draft_content" ||
                    toolName === "analyze_user_voice"
                  ) {
                    onOpenStudio();
                  }
                },
              }
            );

            const assistantMsg: ChatMessage = {
              id: `msg_h_${Date.now()}`,
              role: "henzy",
              text:
                result.finalText ||
                "Completed tool checks. Let me know what you'd like to do next.",
              timestamp: new Date().toISOString(),
              toolCalls: result.toolsInvoked,
            };

            const finalMessages = [...baseMessages, assistantMsg];
            lastSavedSigRef.current = `${finalMessages.length}:${assistantMsg.id}`;
            geminiHistoryRef.current = result.updatedHistory;
            setMessages(finalMessages);
            saveChatMessages(finalMessages);
            if (!isVisibleRef.current) {
              onUnreadChange(true);
            }
            void learnFromConversation(finalMessages);
          } catch (err) {
            const errorMsg: ChatMessage = {
              id: `msg_e_${Date.now()}`,
              role: "henzy",
              text: dedupeClientError(
                err instanceof Error ? err.message : "Failed to reach Henzy."
              ),
              timestamp: new Date().toISOString(),
              isError: true,
            };
            const finalMessages = [...baseMessages, errorMsg];
            lastSavedSigRef.current = `${finalMessages.length}:${errorMsg.id}`;
            setMessages(finalMessages);
            saveChatMessages(finalMessages);
          } finally {
            isSendingRef.current = false;
            setIsSending(false);
            setStreamingText("");
            setToolStatus(null);
          }
        },
        [onOpenStudio, onUnreadChange]
      );

      const handleClearChat = useCallback(() => {
        lastSavedSigRef.current = "0";
        geminiHistoryRef.current = [];
        setMessages([]);
        saveChatMessages([]);
      }, []);

      const handleForceScan = useCallback(() => {
        void handleScanOpportunity({ force: true });
      }, [handleScanOpportunity]);

      useImperativeHandle(
        ref,
        () => ({
          sendPrompt: (prompt: string) => {
            void handleSendMessage(prompt);
          },
        }),
        [handleSendMessage]
      );

      return (
        <ChatPanel
          messages={messages}
          streamingText={streamingText}
          toolStatus={toolStatus}
          isSending={isSending}
          onSendMessage={handleSendMessage}
          onClearChat={handleClearChat}
          tradingFocus={tradingFocus}
          onOpenOpportunity={onOpenOpportunity}
          onScanOpportunities={handleForceScan}
          scanningOpportunities={scanningNow}
          walletConnected={walletConnected}
          onOpenWalletModal={onOpenWalletModal}
          chatSize={chatSize}
          onToggleChatSize={onToggleChatSize}
          returnToAuditLabel={returnToAuditLabel}
          onReturnToAudit={onReturnToAudit}
          onClose={onClose}
        />
      );
    }
  )
);
