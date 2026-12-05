import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import {
  ConnectionProvider,
  WalletProvider,
  useWallet,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { clusterApiUrl } from "@solana/web3.js";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  CandlestickChart,
  LayoutGrid,
  LogOut,
  MessageSquare,
  ShieldAlert,
  Wallet as WalletIcon,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChatPanel } from "./components/ChatPanel";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LandingView } from "./components/LandingView";
import { OnboardingChat } from "./components/OnboardingChat";
import { SidebarPanel } from "./components/SidebarPanel";
import { StudioPanel, type StudioTab } from "./components/StudioPanel";
import { TradeDeskPanel } from "./components/TradeDeskPanel";
import { WalletAuthGate } from "./components/WalletAuthGate";
import {
  auth,
  signOutFirebase,
  testFirestoreConnection,
} from "./lib/firebase";
import {
  ensureUserProfile,
  setFirestoreActiveUser,
} from "./services/firestoreSync";
import { type GeminiContent, sendHenzyMessage } from "./services/henzyChat";
import {
  computePortfolioSnapshot,
  getLivePaperPortfolio,
} from "./services/portfolio";
import {
  fetchSolanaWalletContext,
  getLatestWalletContextSnapshot,
  setActiveSolanaPublicKey,
} from "./services/solana";
import {
  loadAfterReport,
  loadAuditLog,
  loadChatMessages,
  loadDrafts,
  loadMorningBrief,
  loadOnboarding,
  loadPastPostsRaw,
  loadPortfolio,
  loadUserMemory,
  loadVoiceProfile,
  saveChatMessages,
  syncLocalFromFirestore,
} from "./services/storage";
import { learnFromConversation } from "./services/userLearning";
import type {
  AfterReportData,
  AuditLogEntry,
  ChatMessage,
  DraftedPost,
  HenzyUserMemory,
  MorningBriefData,
  PortfolioSnapshot,
  VoiceProfile,
  WalletContextData,
} from "./types/henzy";

type AppView = "landing" | "onboarding" | "workspace";
type MobilePane = "portfolio" | "chat" | "trade" | "studio";

function HenzyWorkspace({
  firebaseUser,
  onSignOut,
}: {
  firebaseUser: User | null;
  onSignOut: () => void;
}) {
  const { publicKey, connected } = useWallet();

  const [mobilePane, setMobilePane] = useState<MobilePane>("chat");
  const [studioTab, setStudioTab] = useState<StudioTab>("morning_brief");

  const [portfolio, setPortfolio] = useState<PortfolioSnapshot>(() =>
    computePortfolioSnapshot(loadPortfolio())
  );
  const [refreshingPortfolio, setRefreshingPortfolio] = useState(false);

  const [walletContext, setWalletContext] = useState<WalletContextData>(() =>
    getLatestWalletContextSnapshot()
  );

  const [morningBrief, setMorningBrief] = useState<MorningBriefData | null>(
    () => loadMorningBrief()
  );
  const [afterReport, setAfterReport] = useState<AfterReportData | null>(() =>
    loadAfterReport()
  );
  const [pastPostsRaw, setPastPostsRaw] = useState<string>(() =>
    loadPastPostsRaw()
  );
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfile | null>(() =>
    loadVoiceProfile()
  );
  const [drafts, setDrafts] = useState<DraftedPost[]>(() => loadDrafts());
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>(() =>
    loadAuditLog()
  );
  const [userMemory, setUserMemory] = useState<HenzyUserMemory>(() =>
    loadUserMemory()
  );

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadChatMessages()
  );
  const [geminiHistory, setGeminiHistory] = useState<GeminiContent[]>(() => {
    const saved = loadChatMessages();
    return saved
      .filter((m) => !m.isError)
      .map((m) => ({
        role: m.role === "user" ? "user" : "model",
        parts: [{ text: m.text }],
      }));
  });
  const [isSending, setIsSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [toolStatus, setToolStatus] = useState<string | null>(null);

  const refreshPortfolioLive = useCallback(async () => {
    setRefreshingPortfolio(true);
    try {
      const snap = await getLivePaperPortfolio();
      setPortfolio(snap);
    } finally {
      setRefreshingPortfolio(false);
    }
  }, []);

  useEffect(() => {
    const syncState = () => {
      setPortfolio(computePortfolioSnapshot(loadPortfolio()));
      setMorningBrief(loadMorningBrief());
      setAfterReport(loadAfterReport());
      setPastPostsRaw(loadPastPostsRaw());
      setVoiceProfile(loadVoiceProfile());
      setDrafts(loadDrafts());
      setAuditLog(loadAuditLog());
      setUserMemory(loadUserMemory());
      const restoredMsgs = loadChatMessages();
      setMessages(restoredMsgs);
      setGeminiHistory((prev) =>
        prev.length === 0 && restoredMsgs.length > 0
          ? restoredMsgs
              .filter((m) => !m.isError)
              .map((m) => ({
                role: m.role === "user" ? "user" : "model",
                parts: [{ text: m.text }],
              }))
          : prev
      );
    };
    window.addEventListener("henzy-state-updated", syncState);
    return () => window.removeEventListener("henzy-state-updated", syncState);
  }, []);

  useEffect(() => {
    if (loadPortfolio().positions.length > 0) {
      refreshPortfolioLive();
    }
  }, [refreshPortfolioLive]);

  useEffect(() => {
    setActiveSolanaPublicKey(connected && publicKey ? publicKey : null);
    if (connected && publicKey) {
      fetchSolanaWalletContext(publicKey).then(setWalletContext);
    } else {
      setWalletContext(getLatestWalletContextSnapshot());
    }
  }, [connected, publicKey]);

  const handleSendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;

    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    saveChatMessages(nextMessages);

    setIsSending(true);
    setStreamingText("");
    setToolStatus(null);
    setMobilePane("chat");

    try {
      const result = await sendHenzyMessage(geminiHistory, trimmed, {
        onTextChunk: (delta) => {
          setStreamingText((prev) => prev + delta);
        },
        onToolStatus: (status) => {
          setToolStatus(status);
        },
        onToolCalled: (toolName) => {
          if (toolName === "generate_morning_brief")
            setStudioTab("morning_brief");
          else if (toolName === "generate_after_report")
            setStudioTab("after_report");
          else if (
            toolName === "research_meme_coin" ||
            toolName === "simulate_jupiter_swap" ||
            toolName === "place_alpaca_paper_order"
          ) {
            setStudioTab("trade_desk");
          } else if (
            toolName === "draft_content" ||
            toolName === "analyze_user_voice"
          ) {
            setStudioTab("content");
          }
        },
      });

      const assistantMsg: ChatMessage = {
        id: `msg_h_${Date.now()}`,
        role: "henzy",
        text:
          result.finalText ||
          "Completed tool checks. Let me know what you'd like to do next.",
        timestamp: new Date().toISOString(),
        toolCalls: result.toolsInvoked,
      };

      const finalMessages = [...nextMessages, assistantMsg];
      setMessages(finalMessages);
      saveChatMessages(finalMessages);
      setGeminiHistory(result.updatedHistory);
      void learnFromConversation(finalMessages);
    } catch (err) {
      const errMessage =
        err instanceof Error ? err.message : "Failed to reach Henzy.";
      const errorMsg: ChatMessage = {
        id: `msg_e_${Date.now()}`,
        role: "henzy",
        text: errMessage,
        timestamp: new Date().toISOString(),
        isError: true,
      };
      const finalMessages = [...nextMessages, errorMsg];
      setMessages(finalMessages);
      saveChatMessages(finalMessages);
    } finally {
      setIsSending(false);
      setStreamingText("");
      setToolStatus(null);
    }
  };

  const handleClearChat = () => {
    setMessages([]);
    setGeminiHistory([]);
    saveChatMessages([]);
  };

  const mobileNavItems: Array<{
    id: MobilePane;
    label: string;
    icon: typeof MessageSquare;
  }> = [
    { id: "chat", label: "Coach", icon: MessageSquare },
    { id: "trade", label: "Trade", icon: CandlestickChart },
    { id: "portfolio", label: "Portfolio", icon: WalletIcon },
    { id: "studio", label: "Studio", icon: LayoutGrid },
  ];

  return (
    <div className="h-dvh flex flex-col bg-black text-[#F4F4F5] overflow-hidden">
      {/* Compact Top Bar (<= 56px) */}
      <header className="h-12 lg:h-14 shrink-0 px-4 lg:px-6 border-b border-white/[0.08] bg-black/90 backdrop-blur-xl flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="text-base lg:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Henzy
          </span>
          <span className="hidden md:inline text-xs text-[#71717A] truncate">
            Trading coach with a spine. Paper trading only.
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0E0E12] border border-white/[0.12] text-[#E4E4E7] text-[10px] lg:text-[11px] font-medium tracking-wide whitespace-nowrap">
            <ShieldAlert className="w-3 h-3 text-amber-400 shrink-0" />
            <span>PAPER TRADING ONLY</span>
          </div>

          {firebaseUser && (
            <button
              type="button"
              onClick={onSignOut}
              title={firebaseUser.email || "Sign out"}
              aria-label="Sign out"
              className="min-h-[34px] px-2.5 rounded-lg bg-[#0E0E12] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] text-[#A1A1AA] hover:text-white flex items-center gap-1.5 transition-colors"
            >
              <LogOut className="w-3 h-3" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          )}
        </div>
      </header>

      {/* Mobile Smooth Animated Pane View (< lg) */}
      <div className="flex-1 min-h-0 lg:hidden relative overflow-hidden">
        <AnimatePresence mode="wait">
          {mobilePane === "portfolio" && (
            <motion.div
              key="mobile-portfolio"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="h-full"
            >
              <SidebarPanel
                portfolio={portfolio}
                walletContext={walletContext}
                onWalletRefresh={setWalletContext}
                onPortfolioRefresh={refreshPortfolioLive}
                refreshingPortfolio={refreshingPortfolio}
              />
            </motion.div>
          )}

          {mobilePane === "chat" && (
            <motion.div
              key="mobile-chat"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="h-full"
            >
              <ChatPanel
                messages={messages}
                streamingText={streamingText}
                toolStatus={toolStatus}
                isSending={isSending}
                onSendMessage={handleSendMessage}
                onClearChat={handleClearChat}
              />
            </motion.div>
          )}

          {mobilePane === "trade" && (
            <motion.div
              key="mobile-trade"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="h-full overflow-y-auto p-4 bg-black"
            >
              <TradeDeskPanel onTriggerPrompt={handleSendMessage} />
            </motion.div>
          )}

          {mobilePane === "studio" && (
            <motion.div
              key="mobile-studio"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="h-full"
            >
              <StudioPanel
                activeTab={studioTab}
                onTabChange={setStudioTab}
                morningBrief={morningBrief}
                afterReport={afterReport}
                pastPostsRaw={pastPostsRaw}
                voiceProfile={voiceProfile}
                drafts={drafts}
                auditLog={auditLog}
                userMemory={userMemory}
                onTriggerPrompt={handleSendMessage}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Desktop 3-Column Workspace (>= lg) */}
      <div className="hidden lg:grid flex-1 min-h-0 lg:grid-cols-[300px_minmax(0,1fr)_440px]">
        <div className="min-h-0">
          <SidebarPanel
            portfolio={portfolio}
            walletContext={walletContext}
            onWalletRefresh={setWalletContext}
            onPortfolioRefresh={refreshPortfolioLive}
            refreshingPortfolio={refreshingPortfolio}
          />
        </div>
        <div className="min-h-0">
          <ChatPanel
            messages={messages}
            streamingText={streamingText}
            toolStatus={toolStatus}
            isSending={isSending}
            onSendMessage={handleSendMessage}
            onClearChat={handleClearChat}
          />
        </div>
        <div className="min-h-0">
          <StudioPanel
            activeTab={studioTab}
            onTabChange={setStudioTab}
            morningBrief={morningBrief}
            afterReport={afterReport}
            pastPostsRaw={pastPostsRaw}
            voiceProfile={voiceProfile}
            drafts={drafts}
            auditLog={auditLog}
            userMemory={userMemory}
            onTriggerPrompt={handleSendMessage}
          />
        </div>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone, Compact <= 56px + safe area) */}
      <nav className="lg:hidden shrink-0 border-t border-white/[0.08] bg-black/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-4 h-14 px-1">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = mobilePane === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMobilePane(item.id)}
                className="relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform"
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                    className="absolute top-0 w-8 h-[2px] rounded-full bg-white"
                  />
                )}
                <Icon
                  className={`w-[18px] h-[18px] transition-colors ${
                    active ? "text-white" : "text-[#71717A]"
                  }`}
                />
                <span
                  className={`text-[10px] font-medium tracking-tight transition-colors ${
                    active ? "text-white" : "text-[#71717A]"
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function HenzyShell() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [view, setView] = useState<AppView>("landing");
  const [showAuthGate, setShowAuthGate] = useState(false);

  useEffect(() => {
    void testFirestoreConnection();

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setFirestoreActiveUser(user.uid);
        try {
          await ensureUserProfile({
            uid: user.uid,
            email: user.email || `${user.uid}@users.henzy.app`,
            onboarding: loadOnboarding(),
          });
          await syncLocalFromFirestore(user.uid);
        } catch {
          // Handled cleanly inside firestoreSync/ErrorBoundary
        }
        setView("workspace");
        setShowAuthGate(false);
      } else {
        setFirestoreActiveUser(null);
      }
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  const handleSignOut = async () => {
    await signOutFirebase();
    setFirestoreActiveUser(null);
    setView("landing");
  };

  const hasOnboardingHistory = loadOnboarding().messagesUsed > 0;

  if (!authReady) {
    return (
      <div className="min-h-dvh bg-black text-[#F4F4F5] flex items-center justify-center">
        <div className="text-sm font-semibold tracking-tight text-white">
          Henzy
        </div>
      </div>
    );
  }

  return (
    <>
      {view === "landing" && (
        <LandingView
          hasOnboardingHistory={hasOnboardingHistory}
          onTalkToHenzy={() => setView("onboarding")}
          onExistingSignIn={() => setShowAuthGate(true)}
        />
      )}

      {view === "onboarding" && (
        <OnboardingChat
          onBack={() => setView("landing")}
          onOpenAuthGate={() => setShowAuthGate(true)}
        />
      )}

      {view === "workspace" && (
        <HenzyWorkspace
          firebaseUser={firebaseUser}
          onSignOut={handleSignOut}
        />
      )}

      <AnimatePresence>
        {showAuthGate && (
          <WalletAuthGate
            onClose={() => setShowAuthGate(false)}
            onAuthenticated={() => {
              setShowAuthGate(false);
              setView("workspace");
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

export default function App() {
  const endpoint = useMemo(
    () => import.meta.env.VITE_SOLANA_RPC_URL || clusterApiUrl("mainnet-beta"),
    []
  );
  const wallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    []
  );

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ConnectionProvider endpoint={endpoint}>
          <WalletProvider wallets={wallets} autoConnect={false}>
            <WalletModalProvider>
              <HenzyShell />
            </WalletModalProvider>
          </WalletProvider>
        </ConnectionProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
