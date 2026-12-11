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
  Briefcase,
  ChevronDown,
  FileText,
  LayoutGrid,
  LogIn,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  User as UserIcon,
  Wallet as WalletIcon,
} from "lucide-react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartModal } from "./components/ChartModal";
import {
  type ChartModalTarget,
  DexScreenerTable,
  type InspectedTokenTarget,
  type ScreenerFeedTab,
} from "./components/DexScreenerTable";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LandingView } from "./components/LandingView";
import { OnboardingChat } from "./components/OnboardingChat";
import { SidebarPanel } from "./components/SidebarPanel";
import { TokenAuditDrawer } from "./components/TokenAuditDrawer";
import { WalletAuthGate } from "./components/WalletAuthGate";
import {
  type WorkspaceChatHandle,
  WorkspaceChatPane,
} from "./components/WorkspaceChatPane";
import {
  ThemeProvider,
  type ThemeMode,
  useTheme,
} from "./context/ThemeContext";
import {
  auth,
  checkGoogleRedirectResult,
  signOutFirebase,
  testFirestoreConnection,
} from "./lib/firebase";
import { normalizeCoinId } from "./services/coingecko";
import {
  ensureUserProfile,
  setFirestoreActiveUser,
} from "./services/firestoreSync";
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
  loadDrafts,
  loadLocalMode,
  loadMorningBrief,
  loadOnboarding,
  loadPastPostsRaw,
  loadPortfolio,
  loadUserMemory,
  loadVoiceProfile,
  saveLocalMode,
  saveOnboarding,
  syncLocalFromFirestore,
} from "./services/storage";
import type {
  AfterReportData,
  AuditLogEntry,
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
type RightSurfaceMode = "closed" | "audit" | "chat";
type ChatPaneSize = "split" | "fullscreen";
type PrimarySection = "scanner" | "positions" | "studio";

function safeSig(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(Date.now());
  }
}

function HenzyWorkspace({
  firebaseUser,
  onSignOut,
  onOpenAuthGate,
  onReplayOnboarding,
}: {
  firebaseUser: User | null;
  onSignOut: () => void;
  onOpenAuthGate: () => void;
  onReplayOnboarding: () => void;
}) {
  const { publicKey, connected } = useWallet();
  const { themeMode, setThemeMode } = useTheme();

  const [screenerFeed, setScreenerFeed] = useState<ScreenerFeedTab>("launches");
  const lastScannerFeedRef = useRef<"launches" | "trending">("launches");

  const [inspectedToken, setInspectedToken] =
    useState<InspectedTokenTarget | null>(null);
  const [rightMode, setRightMode] = useState<RightSurfaceMode>("closed");
  const [chatSize, setChatSize] = useState<ChatPaneSize>("split");
  const [chatUnread, setChatUnread] = useState(false);

  const [mandateDrawerOpen, setMandateDrawerOpen] = useState(false);
  const [chartTarget, setChartTarget] = useState<ChartModalTarget | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const accountMenuRef = useRef<HTMLDivElement>(null);
  const chatPaneRef = useRef<WorkspaceChatHandle>(null);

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

  const syncSigRef = useRef({
    portfolio: safeSig(portfolio),
    morningBrief: safeSig(morningBrief),
    afterReport: safeSig(afterReport),
    pastPostsRaw,
    voiceProfile: safeSig(voiceProfile),
    drafts: safeSig(drafts),
    auditLog: safeSig(auditLog),
    userMemory: safeSig(userMemory),
    tradingFocus,
    linkedWalletAddress,
  });

  // Dismiss account popover on outside pointer down
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(ev.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [accountMenuOpen]);

  // Escape exits menu, mandate drawer, or full-screen chat back to 50/50 split
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      if (accountMenuOpen) {
        setAccountMenuOpen(false);
        return;
      }
      if (chartTarget) return;
      if (mandateDrawerOpen) {
        setMandateDrawerOpen(false);
        return;
      }
      if (rightMode === "chat" && chatSize === "fullscreen") {
        setChatSize("split");
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [accountMenuOpen, chartTarget, mandateDrawerOpen, rightMode, chatSize]);

  const refreshPortfolioLive = useCallback(
    async (liveMintPrices?: Record<string, number>) => {
      const isBackgroundTick = Boolean(liveMintPrices);
      if (!isBackgroundTick) {
        setRefreshingPortfolio(true);
      }
      try {
        const snap = await getLivePaperPortfolio(liveMintPrices);
        const nextSig = safeSig(snap);
        if (nextSig !== syncSigRef.current.portfolio) {
          syncSigRef.current.portfolio = nextSig;
          setPortfolio(snap);
        }
      } finally {
        if (!isBackgroundTick) {
          setRefreshingPortfolio(false);
        }
      }
    },
    []
  );

  // Sync persisted workspace slices only when their serialized payload actually changed
  useEffect(() => {
    const syncState = () => {
      const sigs = syncSigRef.current;

      const nextPortfolio = computePortfolioSnapshot(loadPortfolio());
      const pSig = safeSig(nextPortfolio);
      if (pSig !== sigs.portfolio) {
        sigs.portfolio = pSig;
        setPortfolio(nextPortfolio);
      }

      const nextBrief = loadMorningBrief();
      const bSig = safeSig(nextBrief);
      if (bSig !== sigs.morningBrief) {
        sigs.morningBrief = bSig;
        setMorningBrief(nextBrief);
      }

      const nextAfter = loadAfterReport();
      const aSig = safeSig(nextAfter);
      if (aSig !== sigs.afterReport) {
        sigs.afterReport = aSig;
        setAfterReport(nextAfter);
      }

      const nextPosts = loadPastPostsRaw();
      if (nextPosts !== sigs.pastPostsRaw) {
        sigs.pastPostsRaw = nextPosts;
        setPastPostsRaw(nextPosts);
      }

      const nextVoice = loadVoiceProfile();
      const vSig = safeSig(nextVoice);
      if (vSig !== sigs.voiceProfile) {
        sigs.voiceProfile = vSig;
        setVoiceProfile(nextVoice);
      }

      const nextDrafts = loadDrafts();
      const dSig = safeSig(nextDrafts);
      if (dSig !== sigs.drafts) {
        sigs.drafts = dSig;
        setDrafts(nextDrafts);
      }

      const nextAudit = loadAuditLog();
      const auSig = safeSig(nextAudit);
      if (auSig !== sigs.auditLog) {
        sigs.auditLog = auSig;
        setAuditLog(nextAudit);
      }

      const nextMemory = loadUserMemory();
      const mSig = safeSig(nextMemory);
      if (mSig !== sigs.userMemory) {
        sigs.userMemory = mSig;
        setUserMemory(nextMemory);
      }

      const latestOnboarding = loadOnboarding();
      if (latestOnboarding.tradingFocus !== sigs.tradingFocus) {
        sigs.tradingFocus = latestOnboarding.tradingFocus;
        setTradingFocus(latestOnboarding.tradingFocus);
      }
      const nextWallet = latestOnboarding.walletAddress || "";
      if (nextWallet !== sigs.linkedWalletAddress) {
        sigs.linkedWalletAddress = nextWallet;
        setLinkedWalletAddress(nextWallet);
      }
    };

    window.addEventListener("henzy-state-updated", syncState);
    return () => window.removeEventListener("henzy-state-updated", syncState);
  }, []);

  useEffect(() => {
    if (loadPortfolio().positions.length > 0) {
      void refreshPortfolioLive();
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
      void fetchSolanaWalletContext(effectivePk).then(setWalletContext);
    } else {
      setWalletContext(getLatestWalletContextSnapshot());
    }
  }, [connected, publicKey, linkedWalletAddress]);

  const handleFeedChange = useCallback((feed: ScreenerFeedTab) => {
    if (feed === "launches" || feed === "trending") {
      lastScannerFeedRef.current = feed;
    }
    setScreenerFeed(feed);
  }, []);

  const handleSelectSection = useCallback((section: PrimarySection) => {
    if (section === "scanner") {
      setScreenerFeed(lastScannerFeedRef.current);
    } else {
      setScreenerFeed(section);
    }
    setMandateDrawerOpen(false);
    // Drop full-screen chat back to 50/50 split so the chosen section is immediately visible
    setChatSize((prev) => (prev === "fullscreen" ? "split" : prev));
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setRightMode("closed");
    }
  }, []);

  const handleToggleChat = useCallback(() => {
    setMandateDrawerOpen(false);
    setRightMode((prev) => {
      if (prev === "chat") return "closed";
      setChatSize("split");
      setChatUnread(false);
      return "chat";
    });
  }, []);

  const handleToggleChatSize = useCallback(() => {
    setChatSize((prev) => (prev === "split" ? "fullscreen" : "split"));
  }, []);

  const handleCloseChat = useCallback(() => {
    setRightMode("closed");
  }, []);

  const handleReturnToAudit = useCallback(() => {
    setRightMode("audit");
  }, []);

  const handleCloseAudit = useCallback(() => {
    setInspectedToken(null);
    setRightMode((prev) => (prev === "audit" ? "closed" : prev));
  }, []);

  const handleSelectToken = useCallback((target: InspectedTokenTarget) => {
    setInspectedToken(target);
    setMandateDrawerOpen(false);
    setRightMode("audit");
  }, []);

  const handleScanTokenMint = useCallback((mint: string) => {
    setInspectedToken({
      mint,
      coinId: normalizeCoinId(mint),
      symbol: `${mint.slice(0, 4)}..${mint.slice(-4)}`,
      name: "Solana Token",
      defaultTab: "rug",
    });
    setMandateDrawerOpen(false);
    setRightMode("audit");
  }, []);

  const handleOpenChart = useCallback((target: ChartModalTarget) => {
    setChartTarget(target);
  }, []);

  const handleCloseChart = useCallback(() => {
    setChartTarget(null);
  }, []);

  const handleOpenOpportunity = useCallback((opp: ProactiveOpportunityMeta) => {
    setChartTarget({
      coinId: opp.coinId,
      symbol: opp.symbol,
      name: opp.symbol,
    });
  }, []);

  const handleOpenStudioFromTool = useCallback(() => {
    setScreenerFeed("studio");
    setChatSize((prev) => (prev === "fullscreen" ? "split" : prev));
  }, []);

  const handleSendPromptToChat = useCallback((prompt: string) => {
    setMandateDrawerOpen(false);
    setRightMode("chat");
    setChatUnread(false);
    chatPaneRef.current?.sendPrompt(prompt);
  }, []);

  const handleAuditWallet = useCallback(
    (ctx: WalletContextData) => {
      const topHoldings = ctx.tokens
        .slice(0, 5)
        .map(
          (t) =>
            `${t.symbol}: ${t.amount.toLocaleString(undefined, { maximumFractionDigits: 3 })} ($${(t.usdValue ?? 0).toFixed(2)}, ${t.riskLevel || "verified"})`
        )
        .join("; ");
      const prompt = `Audit my linked Solana wallet (${ctx.address}): ${ctx.sol.toFixed(4)} SOL ($${(ctx.solUsdValue ?? 0).toFixed(2)}), total ~$${(ctx.totalUsdValue ?? 0).toFixed(2)}. Holdings: ${topHoldings || "SOL only"}.${ctx.riskFlags?.length ? ` Flags: ${ctx.riskFlags.join(" | ")}.` : ""} Check concentration vs my mandate and tell me which CA to deep-scan or trim.`;
      handleSendPromptToChat(prompt);
    },
    [handleSendPromptToChat]
  );

  const handleOpenMandateDrawer = useCallback(() => {
    setAccountMenuOpen(false);
    setMandateDrawerOpen(true);
  }, []);

  const studioProps = useMemo(
    () => ({
      morningBrief,
      afterReport,
      pastPostsRaw,
      voiceProfile,
      drafts,
      auditLog,
      userMemory,
      onTriggerPrompt: handleSendPromptToChat,
    }),
    [
      morningBrief,
      afterReport,
      pastPostsRaw,
      voiceProfile,
      drafts,
      auditLog,
      userMemory,
      handleSendPromptToChat,
    ]
  );

  const activeSection: PrimarySection =
    screenerFeed === "positions"
      ? "positions"
      : screenerFeed === "studio"
        ? "studio"
        : "scanner";

  const isChatVisible = rightMode === "chat";
  const isChatFullscreen = isChatVisible && chatSize === "fullscreen";
  const isChatSplit = isChatVisible && chatSize === "split";
  const isAuditVisible = rightMode === "audit" && Boolean(inspectedToken);

  const accountLabel = walletContext.address
    ? `${walletContext.address.slice(0, 4)}..${walletContext.address.slice(-4)}`
    : firebaseUser?.displayName?.split(" ")[0] ||
      firebaseUser?.email?.split("@")[0] ||
      "Account";

  const navItems: Array<{
    id: PrimarySection;
    label: string;
    count?: number;
  }> = [
    { id: "scanner", label: "Scanner" },
    {
      id: "positions",
      label: "Positions",
      count: portfolio.positions.length > 0 ? portfolio.positions.length : undefined,
    },
    { id: "studio", label: "Studio" },
  ];

  return (
    <div className="h-dvh flex flex-col bg-slate-50 dark:bg-black text-slate-900 dark:text-[#F4F4F5] overflow-hidden">
      {/* Unified 3-Zone Solid Top Bar */}
      <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black flex items-center justify-between gap-4 relative z-40">
        {/* Left: Wordmark */}
        <button
          type="button"
          onClick={() => handleSelectSection("scanner")}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
        >
          Henzy
        </button>

        {/* Center: Primary Workspace Navigation (Desktop) */}
        <nav
          aria-label="Primary workspace navigation"
          className="hidden lg:flex items-center gap-1"
        >
          {navItems.map((item) => {
            const active = activeSection === item.id && !isChatFullscreen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`min-h-[34px] px-3 rounded-lg text-[13px] whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                  active
                    ? "bg-slate-100 dark:bg-white/[0.09] text-slate-900 dark:text-white font-semibold"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70 dark:text-[#8E8E98] dark:hover:text-white dark:hover:bg-white/[0.04] font-medium"
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#A1A1AA]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Primary Henzy Chat Toggle + Compact Account & Theme Popover */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleChat}
            aria-pressed={isChatVisible}
            className={`hidden lg:inline-flex min-h-[34px] items-center gap-1.5 px-3.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              isChatVisible
                ? "bg-slate-900 text-white border-slate-900 dark:bg-[#F4F4F5] dark:text-black dark:border-[#F4F4F5]"
                : "bg-white hover:bg-slate-100 border-slate-300 text-slate-900 dark:bg-[#0E0E12] dark:hover:bg-white/[0.08] dark:border-white/[0.14] dark:text-white"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Henzy Chat</span>
            {chatUnread && !isChatVisible && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 shrink-0"
                aria-label="Unread message"
              />
            )}
          </button>

          <div className="relative" ref={accountMenuRef}>
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 hover:bg-slate-100 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] text-xs font-medium text-slate-700 dark:text-[#E4E4E7] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {walletContext.address ? (
                <WalletIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <UserIcon className="w-3.5 h-3.5 text-slate-500 dark:text-[#8E8E98] shrink-0" />
              )}
              <span
                className={`max-w-[110px] truncate ${
                  walletContext.address ? "font-mono tabular-nums" : ""
                }`}
              >
                {accountLabel}
              </span>
              <ChevronDown className="w-3 h-3 text-slate-400 dark:text-[#71717A] shrink-0" />
            </button>

            {accountMenuOpen && (
              <div
                role="menu"
                aria-label="Account and workspace settings"
                className="absolute right-0 mt-2 w-64 rounded-xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.12] p-2 shadow-xl dark:shadow-2xl z-50 space-y-1"
              >
                <div className="px-2.5 py-2 border-b border-slate-100 dark:border-white/[0.08] mb-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {firebaseUser?.email || "Local workspace"}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#8E8E98] mt-0.5 font-mono truncate">
                    {walletContext.address
                      ? `Wallet ${walletContext.address.slice(0, 6)}..${walletContext.address.slice(-4)}`
                      : "No Solana wallet linked"}
                  </div>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onOpenAuthGate();
                  }}
                  className="w-full min-h-[34px] px-2.5 rounded-lg text-left text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
                >
                  {firebaseUser ? (
                    <WalletIcon className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                  )}
                  <span>
                    {firebaseUser ? "Wallet & cloud sync" : "Sign in & link wallet"}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleOpenMandateDrawer}
                  className="w-full min-h-[34px] px-2.5 rounded-lg text-left text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                  <span>Risk mandate</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onReplayOnboarding();
                  }}
                  className="w-full min-h-[34px] px-2.5 rounded-lg text-left text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-[#D4D4D8] dark:hover:text-white dark:hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                  <span>Replay onboarding</span>
                </button>

                <div className="pt-1.5 mt-1 border-t border-slate-100 dark:border-white/[0.08] px-1">
                  <div className="px-1.5 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-[#8E8E98]">
                    Theme
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
                    {(
                      [
                        { id: "light", label: "Light", icon: Sun },
                        { id: "dark", label: "Dark", icon: Moon },
                        { id: "system", label: "Auto", icon: Monitor },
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
                          className={`min-h-[30px] px-1.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                            active
                              ? "bg-white text-slate-900 dark:bg-[#F4F4F5] dark:text-black font-semibold"
                              : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                          }`}
                        >
                          <Icon className="w-3 h-3 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-1 mt-1 border-t border-slate-100 dark:border-white/[0.08]">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full min-h-[34px] px-2.5 rounded-lg text-left text-xs font-medium text-slate-600 hover:text-red-600 hover:bg-red-500/[0.06] dark:text-[#A1A1AA] dark:hover:text-red-400 flex items-center gap-2 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>{firebaseUser ? "Sign out" : "Back to landing"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Split-Capable Workspace */}
      <div className="flex-1 min-h-0 relative flex overflow-hidden">
        {/* Scrim for Mobile Audit Sheet or On-Demand Risk Mandate Drawer */}
        {(mandateDrawerOpen || isAuditVisible) && (
          <button
            type="button"
            aria-label="Close open drawer"
            onClick={() => {
              if (mandateDrawerOpen) {
                setMandateDrawerOpen(false);
              } else {
                handleCloseAudit();
              }
            }}
            className={`fixed inset-0 top-14 bottom-14 lg:bottom-0 bg-slate-950/45 dark:bg-black/70 ${
              mandateDrawerOpen ? "z-30" : "z-20 lg:hidden"
            }`}
          />
        )}

        {/* On-Demand Risk Mandate & Wallet Slide-Over Drawer */}
        {mandateDrawerOpen && (
          <div className="absolute inset-y-0 right-0 z-40 w-[340px] max-w-[92vw] h-full bg-white dark:bg-black border-l border-slate-200 dark:border-white/[0.08] shadow-2xl">
            <SidebarPanel
              portfolio={portfolio}
              walletContext={walletContext}
              onWalletRefresh={setWalletContext}
              onPortfolioRefresh={refreshPortfolioLive}
              refreshingPortfolio={refreshingPortfolio}
              onAuditWallet={handleAuditWallet}
              onScanTokenMint={handleScanTokenMint}
              onOpenAuthGate={onOpenAuthGate}
              onClose={() => setMandateDrawerOpen(false)}
            />
          </div>
        )}

        {/* Primary Stage: Scanner / Positions / Studio */}
        <div
          className={
            isChatFullscreen
              ? "hidden"
              : isChatSplit
                ? "flex-1 lg:flex-none lg:w-1/2 min-w-0 h-full flex"
                : "flex-1 min-w-0 h-full flex"
          }
        >
          <DexScreenerTable
            activeFeed={screenerFeed}
            onFeedChange={handleFeedChange}
            selectedMint={inspectedToken?.mint ?? null}
            selectedSymbol={inspectedToken?.symbol ?? null}
            onSelectToken={handleSelectToken}
            onScanMint={handleScanTokenMint}
            onOpenChart={handleOpenChart}
            portfolio={portfolio}
            refreshingPortfolio={refreshingPortfolio}
            onRefreshPortfolio={refreshPortfolioLive}
            walletContext={walletContext}
            onAuditWallet={handleAuditWallet}
            onOpenMandateDrawer={handleOpenMandateDrawer}
            onOpenAuthGate={onOpenAuthGate}
            isOccluded={isChatFullscreen}
            compactSplit={isChatSplit}
            studioProps={studioProps}
          />
        </div>

        {/* Side Audit & Paper Swap Drawer (420-440px on desktop, full sheet on mobile) */}
        {isAuditVisible && inspectedToken && (
          <div className="absolute inset-y-0 right-0 z-30 w-full sm:w-[430px] max-w-[96vw] lg:static lg:z-auto lg:w-[420px] xl:w-[440px] shrink-0 h-full bg-white dark:bg-black shadow-2xl lg:shadow-none">
            <TokenAuditDrawer
              target={inspectedToken}
              onClose={handleCloseAudit}
              onOpenChart={handleOpenChart}
              onAskHenzy={handleSendPromptToChat}
            />
          </div>
        )}

        {/* Persistent Isolated Chat Pane (50/50 split on desktop, expandable to 100% fullscreen) */}
        <div
          className={
            !isChatVisible
              ? "hidden"
              : isChatFullscreen
                ? "absolute inset-0 z-30 lg:static lg:z-auto w-full h-full flex bg-white dark:bg-black"
                : "absolute inset-0 z-30 lg:static lg:z-auto lg:w-1/2 shrink-0 h-full flex bg-white dark:bg-black lg:border-l border-slate-200 dark:border-white/[0.08]"
          }
        >
          <WorkspaceChatPane
            ref={chatPaneRef}
            isVisible={isChatVisible}
            chatSize={chatSize}
            onToggleChatSize={handleToggleChatSize}
            onClose={handleCloseChat}
            onUnreadChange={setChatUnread}
            onOpenStudio={handleOpenStudioFromTool}
            onOpenOpportunity={handleOpenOpportunity}
            onOpenWalletModal={onOpenAuthGate}
            tradingFocus={tradingFocus}
            walletConnected={Boolean(walletContext.address)}
            returnToAuditLabel={inspectedToken?.symbol ?? null}
            onReturnToAudit={inspectedToken ? handleReturnToAudit : undefined}
          />
        </div>
      </div>

      {/* Click-Only Chart Overlay */}
      <AnimatePresence>
        {chartTarget && (
          <ChartModal
            target={chartTarget}
            portfolio={portfolio}
            onClose={handleCloseChart}
            onInspectToken={handleSelectToken}
            onAskHenzy={handleSendPromptToChat}
          />
        )}
      </AnimatePresence>

      {/* Mobile Bottom Navigation Bar (< lg) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden shrink-0 border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-black pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-14 px-1">
          {[
            {
              id: "scanner",
              label: "Scanner",
              icon: LayoutGrid,
              active: !isChatVisible && !isAuditVisible && activeSection === "scanner",
              onClick: () => handleSelectSection("scanner"),
            },
            {
              id: "positions",
              label: "Positions",
              icon: Briefcase,
              active: !isChatVisible && !isAuditVisible && activeSection === "positions",
              onClick: () => handleSelectSection("positions"),
            },
            {
              id: "studio",
              label: "Studio",
              icon: FileText,
              active: !isChatVisible && !isAuditVisible && activeSection === "studio",
              onClick: () => handleSelectSection("studio"),
            },
            {
              id: "chat",
              label: "Chat",
              icon: MessageSquare,
              active: isChatVisible,
              unread: chatUnread && !isChatVisible,
              onClick: () => {
                setMandateDrawerOpen(false);
                setChatUnread(false);
                setRightMode("chat");
              },
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors"
              >
                {item.active && (
                  <span className="absolute top-0 w-8 h-[2px] rounded-full bg-slate-900 dark:bg-white" />
                )}
                <span className="relative">
                  <Icon
                    className={`w-[18px] h-[18px] ${
                      item.active
                        ? "text-slate-900 dark:text-white"
                        : "text-slate-400 dark:text-[#71717A]"
                    }`}
                  />
                  {item.unread && (
                    <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  )}
                </span>
                <span
                  className={`text-[10px] font-medium tracking-tight ${
                    item.active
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
    </div>
  );
}

function HenzyShell() {
  const { publicKey, connected } = useWallet();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [view, setView] = useState<AppView>("landing");
  const [pendingOnboardingPrompt, setPendingOnboardingPrompt] = useState<
    string | null
  >(null);
  const [showAuthGate, setShowAuthGate] = useState(false);
  const authGateSyncingRef = useRef(false);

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
    void checkGoogleRedirectResult().then((redirectUser) => {
      if (redirectUser) {
        const cur = loadOnboarding();
        if (!cur.completed) {
          saveOnboarding({ ...cur, completed: true });
        }
      }
    });

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        saveLocalMode(false);
        setFirestoreActiveUser(user.uid);
        if (!authGateSyncingRef.current) {
          try {
            await ensureUserProfile({
              uid: user.uid,
              email: user.email || `${user.uid}@users.henzy.app`,
              onboarding: loadOnboarding(),
            });
            await syncLocalFromFirestore(user.uid);
          } catch {
            // Handled inside firestoreSync / ErrorBoundary
          }
          setView("workspace");
        }
      } else {
        setFirestoreActiveUser(null);
        const onboarding = loadOnboarding();
        if (onboarding.completed && loadLocalMode()) {
          setView("workspace");
        } else {
          setView("landing");
        }
      }
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  const handleSignOut = useCallback(async () => {
    if (auth.currentUser) {
      await signOutFirebase();
    }
    saveLocalMode(false);
    setFirestoreActiveUser(null);
    setView("landing");
  }, []);

  const handleTalkToHenzy = useCallback((initialPrompt?: string) => {
    setPendingOnboardingPrompt(initialPrompt ?? null);
    setView("onboarding");
  }, []);

  const handleConsumeInitialPrompt = useCallback(() => {
    setPendingOnboardingPrompt(null);
  }, []);

  const handleBackFromOnboarding = useCallback(() => {
    setPendingOnboardingPrompt(null);
    const hasWorkspaceAccess =
      Boolean(firebaseUser) || (loadOnboarding().completed && loadLocalMode());
    setView(hasWorkspaceAccess ? "workspace" : "landing");
  }, [firebaseUser]);

  const handleOpenAuthGate = useCallback(() => {
    setShowAuthGate(true);
  }, []);

  const handleReplayOnboarding = useCallback(() => {
    setPendingOnboardingPrompt(null);
    setView("onboarding");
  }, []);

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
          onTalkToHenzy={handleTalkToHenzy}
          onExistingSignIn={handleOpenAuthGate}
        />
      )}

      {view === "onboarding" && (
        <OnboardingChat
          initialPrompt={pendingOnboardingPrompt}
          onConsumeInitialPrompt={handleConsumeInitialPrompt}
          onBack={handleBackFromOnboarding}
          onOpenAuthGate={handleOpenAuthGate}
        />
      )}

      {view === "workspace" && (
        <HenzyWorkspace
          firebaseUser={firebaseUser}
          onSignOut={() => void handleSignOut()}
          onOpenAuthGate={handleOpenAuthGate}
          onReplayOnboarding={handleReplayOnboarding}
        />
      )}

      <AnimatePresence>
        {showAuthGate && (
          <WalletAuthGate
            required={false}
            firebaseUser={firebaseUser}
            onSignOut={handleSignOut}
            onSyncStateChange={(syncing) => {
              authGateSyncingRef.current = syncing;
            }}
            onClose={() => setShowAuthGate(false)}
            onAuthenticated={() => {
              const cur = loadOnboarding();
              if (!cur.completed) {
                saveOnboarding({ ...cur, completed: true });
              }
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
