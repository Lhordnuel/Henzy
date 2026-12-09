import { WalletError, WalletNotReadyError } from "@solana/wallet-adapter-base";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import {
  ConnectionProvider,
  WalletProvider,
  useWallet,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { PublicKey } from "@solana/web3.js";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  CandlestickChart,
  LayoutGrid,
  LogIn,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeft,
  Settings,
  SlidersHorizontal,
  Sun,
  Wallet as WalletIcon,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatPanel } from "./components/ChatPanel";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FullTradeChatView } from "./components/FullTradeChatView";
import { LandingView } from "./components/LandingView";
import { OnboardingChat } from "./components/OnboardingChat";
import { SidebarPanel } from "./components/SidebarPanel";
import { StudioPanel, type StudioTab } from "./components/StudioPanel";
import { WalletAuthGate } from "./components/WalletAuthGate";
import {
  ThemeProvider,
  type ThemeMode,
  useTheme,
} from "./context/ThemeContext";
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
import { scanAndMaybeTextFirst } from "./services/opportunityScanner";
import {
  computePortfolioSnapshot,
  getLivePaperPortfolio,
} from "./services/portfolio";
import {
  fetchSolanaWalletContext,
  getEffectiveSolanaPublicKey,
  getLatestWalletContextSnapshot,
  setActiveSolanaPublicKey,
} from "./services/solana";
import {
  loadAfterReport,
  loadAuditLog,
  loadChatMessages,
  loadDrafts,
  loadLocalMode,
  loadMorningBrief,
  loadOnboarding,
  loadPastPostsRaw,
  loadPortfolio,
  loadUserMemory,
  loadVoiceProfile,
  saveChatMessages,
  saveLocalMode,
  saveOnboarding,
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
  ProactiveOpportunityMeta,
  TradingMarketFocus,
  VoiceProfile,
  WalletContextData,
} from "./types/henzy";

type AppView = "landing" | "onboarding" | "workspace";
type WorkspaceMode = "standard" | "full_chart";

function HenzyWorkspace({
  firebaseUser,
  onSignOut,
  onOpenAuthGate,
}: {
  firebaseUser: User | null;
  onSignOut: () => void;
  onOpenAuthGate: () => void;
}) {
  const { publicKey, connected } = useWallet();
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("standard");
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [deskBadge, setDeskBadge] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTab>("trade_desk");
  const [stagedOpportunity, setStagedOpportunity] =
    useState<ProactiveOpportunityMeta | null>(null);
  const [scanningNow, setScanningNow] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (
        settingsRef.current &&
        !settingsRef.current.contains(ev.target as Node)
      ) {
        setSettingsOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setSettingsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [settingsOpen]);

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
  const [tradingFocus, setTradingFocus] = useState<TradingMarketFocus>(
    () => loadOnboarding().tradingFocus
  );
  const [linkedWalletAddress, setLinkedWalletAddress] = useState<string>(
    () => loadOnboarding().walletAddress || ""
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
      const latestOnboarding = loadOnboarding();
      setTradingFocus(latestOnboarding.tradingFocus);
      setLinkedWalletAddress(latestOnboarding.walletAddress || "");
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
    let effectivePk: PublicKey | null =
      connected && publicKey ? publicKey : null;
    if (!effectivePk && linkedWalletAddress) {
      try {
        effectivePk = new PublicKey(linkedWalletAddress);
      } catch {
        effectivePk = getEffectiveSolanaPublicKey();
      }
    }
    setActiveSolanaPublicKey(effectivePk);
    if (effectivePk) {
      fetchSolanaWalletContext(effectivePk).then(setWalletContext);
    } else {
      setWalletContext(getLatestWalletContextSnapshot());
    }
  }, [connected, publicKey, linkedWalletAddress]);

  const handleScanOpportunity = useCallback(
    async (opts?: { force?: boolean; isInitialGreeting?: boolean }) => {
      if (isSending) return;
      setScanningNow(true);
      try {
        await scanAndMaybeTextFirst(opts);
      } finally {
        setScanningNow(false);
      }
    },
    [isSending]
  );

  // Henzy proactively texts first when entering workspace or when an opportunity forms
  useEffect(() => {
    const initialTimer = setTimeout(() => {
      const existing = loadChatMessages();
      if (existing.length === 0) {
        void handleScanOpportunity({ isInitialGreeting: true });
      } else {
        void handleScanOpportunity({ force: false });
      }
    }, 2200);

    const interval = setInterval(() => {
      void handleScanOpportunity({ force: false });
    }, 4 * 60 * 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [handleScanOpportunity]);

  const handleOpenOpportunity = useCallback((opp: ProactiveOpportunityMeta) => {
    setStagedOpportunity(opp);
    setWorkspaceMode("full_chart");
  }, []);

  useEffect(() => {
    if (rightDrawerOpen) {
      setDeskBadge(false);
    }
  }, [rightDrawerOpen]);

  const toggleLeftDrawer = useCallback(() => {
    setWorkspaceMode("standard");
    setLeftDrawerOpen((open) => {
      const next = !open;
      if (next && typeof window !== "undefined" && window.innerWidth < 1024) {
        setRightDrawerOpen(false);
      }
      return next;
    });
  }, []);

  const toggleRightDrawer = useCallback(() => {
    setWorkspaceMode("standard");
    setRightDrawerOpen((open) => {
      const next = !open;
      if (next && typeof window !== "undefined" && window.innerWidth < 1024) {
        setLeftDrawerOpen(false);
      }
      return next;
    });
  }, []);

  const handleAuditWallet = (ctx: WalletContextData) => {
    const topHoldings = ctx.tokens
      .slice(0, 5)
      .map(
        (t) =>
          `${t.symbol}: ${t.amount.toLocaleString(undefined, { maximumFractionDigits: 3 })} ($${(t.usdValue ?? 0).toFixed(2)}, ${t.riskLevel || "verified"})`
      )
      .join("; ");
    const prompt = `Audit my linked Solana wallet (${ctx.address}): ${ctx.sol.toFixed(4)} SOL ($${(ctx.solUsdValue ?? 0).toFixed(2)}), total ~$${(ctx.totalUsdValue ?? 0).toFixed(2)}. Holdings: ${topHoldings || "SOL only"}.${ctx.riskFlags?.length ? ` Flags: ${ctx.riskFlags.join(" | ")}.` : ""} Check concentration vs my mandate and tell me what to trim or watch.`;
    setLeftDrawerOpen(false);
    void handleSendMessage(prompt);
  };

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

    try {
      const result = await sendHenzyMessage(geminiHistory, trimmed, {
        onTextChunk: (delta) => {
          setStreamingText((prev) => prev + delta);
        },
        onToolStatus: (status) => {
          setToolStatus(status);
        },
        onToolCalled: (toolName) => {
          if (
            toolName === "generate_morning_brief" ||
            toolName === "generate_after_report"
          ) {
            setStudioTab("briefs");
            setDeskBadge(true);
          } else if (
            toolName === "research_meme_coin" ||
            toolName === "audit_solana_token_safety" ||
            toolName === "simulate_jupiter_swap" ||
            toolName === "place_alpaca_paper_order" ||
            toolName === "get_perp_markets" ||
            toolName === "place_perp_paper_order"
          ) {
            setStudioTab("trade_desk");
            setDeskBadge(true);
          } else if (
            toolName === "draft_content" ||
            toolName === "analyze_user_voice"
          ) {
            setStudioTab("content");
            setDeskBadge(true);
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

  const activeMobileTab =
    workspaceMode === "full_chart"
      ? "chart"
      : leftDrawerOpen
        ? "portfolio"
        : rightDrawerOpen
          ? "desk"
          : "chat";

  return (
    <div className="h-dvh flex flex-col bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] overflow-hidden">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-14 shrink-0 px-4 lg:px-6 border-b border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-black/95 backdrop-blur-xl flex items-center justify-between gap-4 relative z-40">
        {/* Left Zone: Brand + Portfolio Drawer Toggle */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <span className="text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Henzy
          </span>

          <button
            type="button"
            onClick={toggleLeftDrawer}
            className={`hidden lg:inline-flex min-h-[34px] items-center gap-1.5 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              leftDrawerOpen && workspaceMode === "standard"
                ? "bg-slate-900/10 border-slate-300 text-slate-900 dark:bg-white/[0.1] dark:border-white/[0.2] dark:text-white"
                : "bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300 dark:bg-[#0B0B0E] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white dark:hover:border-white/[0.16]"
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span>Portfolio</span>
          </button>
        </div>

        {/* Center Zone: Chat / Chart Switcher + Solana Desk Drawer Toggle */}
        <div className="hidden sm:flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.1]">
            <button
              type="button"
              onClick={() => setWorkspaceMode("standard")}
              className={`min-h-[30px] px-3 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                workspaceMode === "standard"
                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                  : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode("full_chart")}
              className={`min-h-[30px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                workspaceMode === "full_chart"
                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                  : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5" />
              <span>Chart</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleRightDrawer}
            className={`hidden lg:inline-flex relative min-h-[34px] items-center gap-1.5 px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              rightDrawerOpen && workspaceMode === "standard"
                ? "bg-slate-900/10 border-slate-300 text-slate-900 dark:bg-white/[0.1] dark:border-white/[0.2] dark:text-white"
                : "bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300 dark:bg-[#0B0B0E] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white dark:hover:border-white/[0.16]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Solana Desk</span>
            {deskBadge && !rightDrawerOpen && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
            )}
          </button>
        </div>

        {/* Right Zone: Optional Wallet Link, Sync & Settings */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAuthGate}
            title="Optional Solana wallet & cloud settings"
            className="min-h-[34px] flex items-center gap-1.5 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] dark:border-white/[0.08] dark:text-[#D4D4D8] text-xs font-medium whitespace-nowrap transition-colors"
          >
            <WalletIcon
              className={`w-3.5 h-3.5 shrink-0 ${
                walletContext.address
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-slate-500 dark:text-[#8E8E98]"
              }`}
            />
            <span className="font-mono tabular-nums">
              {walletContext.address
                ? `${walletContext.address.slice(0, 4)}..${walletContext.address.slice(-4)}`
                : "Link Wallet"}
            </span>
          </button>

          {firebaseUser ? (
            <button
              type="button"
              onClick={onSignOut}
              title={firebaseUser.email || "Sign out"}
              aria-label="Sign out"
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-xs text-slate-600 hover:text-slate-900 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuthGate}
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-xs text-slate-700 hover:text-slate-900 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] dark:border-white/[0.1] dark:text-[#E4E4E7] flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sync</span>
            </button>
          )}

          {/* Settings Menu (Theme Selector) */}
          <div className="relative" ref={settingsRef}>
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="Settings"
              aria-expanded={settingsOpen}
              title="Appearance & theme settings"
              className={`min-h-[34px] min-w-[34px] px-2 rounded-lg border flex items-center justify-center transition-colors ${
                settingsOpen
                  ? "bg-slate-900 text-white border-slate-900 dark:bg-[#F4F4F5] dark:text-black dark:border-[#F4F4F5]"
                  : "bg-slate-100 hover:bg-slate-200/80 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] dark:border-white/[0.08] dark:text-[#A1A1AA] dark:hover:text-white"
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            <AnimatePresence>
              {settingsOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  role="dialog"
                  aria-label="Theme settings"
                  className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.12] p-3.5 shadow-xl dark:shadow-2xl z-50 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      Appearance
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-[#8E8E98]">
                      {themeMode === "system"
                        ? `System (${resolvedTheme === "dark" ? "Dark" : "Light"})`
                        : resolvedTheme === "dark"
                          ? "Dark"
                          : "Light"}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                    {(
                      [
                        { id: "light", label: "Light", icon: Sun },
                        { id: "dark", label: "Dark", icon: Moon },
                        { id: "system", label: "System", icon: Monitor },
                      ] as Array<{
                        id: ThemeMode;
                        label: string;
                        icon: typeof Sun;
                      }>
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setThemeMode(opt.id)}
                          aria-pressed={active}
                          className={`min-h-[34px] px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                            active
                              ? "bg-white text-slate-900 shadow-xs border border-slate-200/80 dark:bg-[#F4F4F5] dark:text-black dark:border-transparent font-semibold"
                              : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white border border-transparent"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-[#71717A] leading-relaxed">
                    {themeMode === "system"
                      ? "Automatically matches your operating system theme."
                      : "Applied immediately across chat, charts, and panels."}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      {workspaceMode === "full_chart" ? (
        <FullTradeChatView
          messages={messages}
          streamingText={streamingText}
          toolStatus={toolStatus}
          isSending={isSending}
          onSendMessage={handleSendMessage}
          onClearChat={handleClearChat}
          onExitFullView={() => setWorkspaceMode("standard")}
          stagedOpportunity={stagedOpportunity}
          onConsumeOpportunity={() => setStagedOpportunity(null)}
          onScanNow={() => handleScanOpportunity({ force: true })}
          scanningNow={scanningNow}
        />
      ) : (
        <>
          {/* Chat-First Center Stage + Collapsible Left/Right Drawers */}
          <div className="flex-1 min-h-0 relative flex overflow-hidden">
            {/* Mobile drawer backdrop */}
            {(leftDrawerOpen || rightDrawerOpen) && (
              <button
                type="button"
                aria-label="Close open drawer"
                onClick={() => {
                  setLeftDrawerOpen(false);
                  setRightDrawerOpen(false);
                }}
                className="lg:hidden fixed inset-0 top-14 bottom-14 bg-slate-950/35 dark:bg-black/70 z-20"
              />
            )}

            {/* Left Collapsible Drawer: Portfolio, Wallet & Mandate */}
            {leftDrawerOpen && (
              <div className="absolute inset-y-0 left-0 z-30 w-[310px] max-w-[88vw] lg:static lg:z-auto lg:w-[300px] shrink-0 h-full bg-white dark:bg-black shadow-2xl lg:shadow-none">
                <SidebarPanel
                  portfolio={portfolio}
                  walletContext={walletContext}
                  onWalletRefresh={setWalletContext}
                  onPortfolioRefresh={refreshPortfolioLive}
                  refreshingPortfolio={refreshingPortfolio}
                  onAuditWallet={handleAuditWallet}
                  onOpenAuthGate={onOpenAuthGate}
                  onClose={() => setLeftDrawerOpen(false)}
                />
              </div>
            )}

            {/* Center Stage: Full Unrestricted Chat */}
            <div className="flex-1 min-w-0 h-full">
              <ChatPanel
                messages={messages}
                streamingText={streamingText}
                toolStatus={toolStatus}
                isSending={isSending}
                onSendMessage={handleSendMessage}
                onClearChat={handleClearChat}
                tradingFocus={tradingFocus}
                onOpenOpportunity={handleOpenOpportunity}
                onScanOpportunities={() => handleScanOpportunity({ force: true })}
                scanningOpportunities={scanningNow}
                walletConnected={Boolean(walletContext.address)}
                onOpenWalletModal={onOpenAuthGate}
              />
            </div>

            {/* Right Collapsible Drawer: Solana Desk, Briefs & Studio */}
            {rightDrawerOpen && (
              <div className="absolute inset-y-0 right-0 z-30 w-[380px] max-w-[92vw] lg:static lg:z-auto lg:w-[420px] shrink-0 h-full bg-white dark:bg-black shadow-2xl lg:shadow-none">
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
                  onTriggerPrompt={(prompt) => {
                    if (typeof window !== "undefined" && window.innerWidth < 1024) {
                      setRightDrawerOpen(false);
                    }
                    void handleSendMessage(prompt);
                  }}
                  onOpenFullChart={() => {
                    setRightDrawerOpen(false);
                    setWorkspaceMode("full_chart");
                  }}
                  onClose={() => setRightDrawerOpen(false)}
                />
              </div>
            )}
          </div>

          {/* Mobile Bottom Bar (< lg) */}
          <nav className="lg:hidden shrink-0 border-t border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-black/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
            <div className="grid grid-cols-4 h-14 px-1">
              {[
                {
                  id: "chat",
                  label: "Chat",
                  icon: MessageSquare,
                  onClick: () => {
                    setWorkspaceMode("standard");
                    setLeftDrawerOpen(false);
                    setRightDrawerOpen(false);
                  },
                },
                {
                  id: "chart",
                  label: "Chart",
                  icon: CandlestickChart,
                  onClick: () => {
                    setLeftDrawerOpen(false);
                    setRightDrawerOpen(false);
                    setWorkspaceMode("full_chart");
                  },
                },
                {
                  id: "portfolio",
                  label: "Portfolio",
                  icon: WalletIcon,
                  onClick: toggleLeftDrawer,
                },
                {
                  id: "desk",
                  label: "Desk",
                  icon: LayoutGrid,
                  onClick: toggleRightDrawer,
                },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeMobileTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className="relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform"
                  >
                    {active && (
                      <motion.span
                        layoutId="mobile-nav-indicator"
                        transition={{ type: "spring", stiffness: 500, damping: 38 }}
                        className="absolute top-0 w-8 h-[2px] rounded-full bg-slate-900 dark:bg-white"
                      />
                    )}
                    <Icon
                      className={`w-[18px] h-[18px] transition-colors ${
                        active
                          ? "text-slate-900 dark:text-white"
                          : "text-slate-400 dark:text-[#71717A]"
                      }`}
                    />
                    <span
                      className={`text-[10px] font-medium tracking-tight transition-colors ${
                        active
                          ? "text-slate-900 dark:text-white"
                          : "text-slate-500 dark:text-[#71717A]"
                      }`}
                    >
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        </>
      )}
    </div>
  );
}

function HenzyShell() {
  const { publicKey, connected } = useWallet();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [view, setView] = useState<AppView>("workspace");
  const [showAuthGate, setShowAuthGate] = useState(false);

  useEffect(() => {
    if (connected && publicKey) {
      const addr = publicKey.toBase58();
      const current = loadOnboarding();
      if (current.walletAddress !== addr) {
        saveOnboarding({ ...current, walletAddress: addr });
      }
    }
  }, [connected, publicKey]);

  useEffect(() => {
    void testFirestoreConnection();

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        saveLocalMode(false);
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
        setShowAuthGate(false);
        setView("workspace");
      } else {
        setFirestoreActiveUser(null);
        if (!loadLocalMode()) {
          saveLocalMode(true);
        }
      }
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  const handleSignOut = async () => {
    await signOutFirebase();
    saveLocalMode(true);
    setFirestoreActiveUser(null);
    setView("workspace");
  };

  const hasOnboardingHistory = loadOnboarding().messagesUsed > 0;

  if (!authReady) {
    return (
      <div className="min-h-dvh bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] flex items-center justify-center">
        <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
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
          onTalkToHenzy={() => setView("workspace")}
          onExistingSignIn={() => setShowAuthGate(true)}
        />
      )}

      {view === "onboarding" && (
        <OnboardingChat
          onBack={() => setView("workspace")}
          onOpenAuthGate={() => setShowAuthGate(true)}
        />
      )}

      {view === "workspace" && (
        <HenzyWorkspace
          firebaseUser={firebaseUser}
          onSignOut={handleSignOut}
          onOpenAuthGate={() => setShowAuthGate(true)}
        />
      )}

      <AnimatePresence>
        {showAuthGate && (
          <WalletAuthGate
            required={false}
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
    () =>
      import.meta.env.VITE_SOLANA_RPC_URL ||
      "https://solana-rpc.publicnode.com",
    []
  );
  const wallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    []
  );

  const handleWalletError = useCallback(
    (error: WalletError, adapter?: { name?: string }) => {
      const walletLabel = adapter?.name || "Solana wallet";
      const message =
        error instanceof WalletNotReadyError
          ? `${walletLabel} extension was not detected in this browser or preview iframe. Open on the deployed site with ${walletLabel} installed, or paste your Solana public address below.`
          : error.message || `Failed to connect ${walletLabel}.`;
      window.dispatchEvent(
        new CustomEvent("henzy-wallet-error", {
          detail: { message, walletName: walletLabel },
        })
      );
    },
    []
  );

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <ConnectionProvider endpoint={endpoint}>
            <WalletProvider
              wallets={wallets}
              autoConnect
              onError={handleWalletError}
            >
              <WalletModalProvider>
                <HenzyShell />
              </WalletModalProvider>
            </WalletProvider>
          </ConnectionProvider>
        </MotionConfig>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
