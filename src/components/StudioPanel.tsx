import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  buildAfterReport,
  buildMorningBrief,
  runAnalyzeUserVoice,
} from "../services/henzyTools";
import { getLivePaperPortfolio } from "../services/portfolio";
import {
  clearAuditLog,
  loadChatMessages,
  loadOnboarding,
  parsePastPosts,
  resetUserMemory,
  saveDraft,
  saveOnboarding,
  savePastPostsRaw,
  saveUserMemory,
} from "../services/storage";
import { learnFromConversation } from "../services/userLearning";
import type {
  AfterReportData,
  AuditLogEntry,
  ContentFormatPreference,
  DraftedPost,
  HenzyUserMemory,
  MorningBriefData,
  VoiceProfile,
} from "../types/henzy";
import { TradeDeskPanel } from "./TradeDeskPanel";

const CREATOR_FORMAT_OPTIONS: Array<{
  id: ContentFormatPreference;
  label: string;
}> = [
  { id: "tweet", label: "X Posts" },
  { id: "thread", label: "X Threads" },
  { id: "short_script", label: "Short Scripts" },
  { id: "youtube_script", label: "YouTube Scripts" },
  { id: "newsletter", label: "Newsletter" },
  { id: "alpha_call", label: "Alpha Calls" },
];

const DRAFT_FORMAT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "tweet", label: "X Post" },
  { id: "thread", label: "X Thread" },
  { id: "short_script", label: "Short Video Script" },
  { id: "youtube_script", label: "YouTube Script" },
  { id: "newsletter", label: "Newsletter" },
  { id: "alpha_call", label: "Alpha Call" },
];

export type StudioTab = "trade_desk" | "briefs" | "content";

interface StudioPanelProps {
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  morningBrief: MorningBriefData | null;
  afterReport: AfterReportData | null;
  pastPostsRaw: string;
  voiceProfile: VoiceProfile | null;
  drafts: DraftedPost[];
  auditLog: AuditLogEntry[];
  userMemory: HenzyUserMemory;
  onTriggerPrompt: (prompt: string) => void;
  onOpenFullChart?: () => void;
  onClose?: () => void;
  scanMintRequest?: string | null;
  onScanMintConsumed?: () => void;
  hideTradeDeskTab?: boolean;
}

export function StudioPanel({
  activeTab,
  onTabChange,
  morningBrief,
  afterReport,
  pastPostsRaw,
  voiceProfile,
  drafts,
  auditLog,
  userMemory,
  onTriggerPrompt,
  onOpenFullChart,
  onClose,
  scanMintRequest,
  onScanMintConsumed,
  hideTradeDeskTab = false,
}: StudioPanelProps) {
  const [postsInput, setPostsInput] = useState(pastPostsRaw);
  const [analyzingVoice, setAnalyzingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [learningMemory, setLearningMemory] = useState(false);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  // Creator Angles & Interactive Post/Script Draft Studio
  const [contentFormats, setContentFormats] = useState<ContentFormatPreference[]>(
    () => loadOnboarding().contentFormats
  );
  const [contentAngles, setContentAngles] = useState<string[]>(() =>
    Array.from(
      new Set([...loadOnboarding().contentAngles, ...userMemory.contentAngles])
    )
  );
  const [newAngleInput, setNewAngleInput] = useState("");
  const [draftFormat, setDraftFormat] = useState<string>("tweet");
  const [draftSource, setDraftSource] = useState<string>("reflection");
  const [draftTopic, setDraftTopic] = useState<string>("");
  const [draftingContent, setDraftingContent] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    setPostsInput(pastPostsRaw);
  }, [pastPostsRaw]);

  useEffect(() => {
    const syncCreator = () => {
      const ob = loadOnboarding();
      setContentFormats(ob.contentFormats);
      setContentAngles(
        Array.from(new Set([...ob.contentAngles, ...userMemory.contentAngles]))
      );
    };
    syncCreator();
    window.addEventListener("henzy-state-updated", syncCreator);
    return () => window.removeEventListener("henzy-state-updated", syncCreator);
  }, [userMemory.contentAngles]);

  const parsedSamples = parsePastPosts(postsInput);

  const handlePostsChange = (val: string) => {
    setPostsInput(val);
    savePastPostsRaw(val);
    setVoiceError(null);
  };

  const handleAnalyzeVoice = async () => {
    if (parsedSamples.length === 0) return;
    setAnalyzingVoice(true);
    setVoiceError(null);
    try {
      await runAnalyzeUserVoice(parsedSamples);
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : "Voice analysis failed."
      );
    } finally {
      setAnalyzingVoice(false);
    }
  };

  const handleRunBrief = async () => {
    setLoadingBrief(true);
    setBriefError(null);
    try {
      await buildMorningBrief();
    } catch (err) {
      setBriefError(
        err instanceof Error ? err.message : "Failed to generate Morning Brief."
      );
    } finally {
      setLoadingBrief(false);
    }
  };

  const handleRunAfterReport = async () => {
    setLoadingReport(true);
    setReportError(null);
    try {
      await buildAfterReport();
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : "Failed to generate After Report."
      );
    } finally {
      setLoadingReport(false);
    }
  };

  const handleCopyDraft = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleRefreshMemory = async () => {
    setLearningMemory(true);
    try {
      await learnFromConversation(loadChatMessages());
    } finally {
      setLearningMemory(false);
    }
  };

  const handleToggleCreatorFormat = (fmt: ContentFormatPreference) => {
    const exists = contentFormats.includes(fmt);
    const next = exists
      ? contentFormats.filter((f) => f !== fmt)
      : [...contentFormats, fmt];
    setContentFormats(next);
    const ob = loadOnboarding();
    saveOnboarding({ ...ob, contentFormats: next });
    saveUserMemory({
      ...userMemory,
      contentFormats: Array.from(new Set([...next, ...userMemory.contentFormats])).slice(0, 8),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddAngle = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newAngleInput.trim();
    if (!cleaned) return;
    const next = Array.from(new Set([...contentAngles, cleaned])).slice(0, 10);
    setContentAngles(next);
    setNewAngleInput("");
    const ob = loadOnboarding();
    saveOnboarding({ ...ob, contentAngles: next });
    saveUserMemory({
      ...userMemory,
      contentAngles: next,
      learnedFactsCount: Math.max(1, userMemory.learnedFactsCount + 1),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleRemoveAngle = (angle: string) => {
    const next = contentAngles.filter((a) => a !== angle);
    setContentAngles(next);
    const ob = loadOnboarding();
    saveOnboarding({ ...ob, contentAngles: next });
    saveUserMemory({
      ...userMemory,
      contentAngles: next,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleGenerateStudioDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setDraftError(null);
    const ob = loadOnboarding();
    const hasContext =
      parsedSamples.length > 0 ||
      userMemory.learnedFactsCount > 0 ||
      contentAngles.length > 0 ||
      contentFormats.length > 0;
    if (!hasContext) {
      setDraftError(
        "Select at least one content format/angle or paste 2+ sample posts so Henzy can match your voice."
      );
      return;
    }

    setDraftingContent(true);
    try {
      let activeVoice = voiceProfile;
      if (
        parsedSamples.length > 0 &&
        (!activeVoice || activeVoice.sample_count !== parsedSamples.length)
      ) {
        activeVoice = await runAnalyzeUserVoice(parsedSamples);
      }
      const portfolio = await getLivePaperPortfolio();
      const topicToUse =
        draftTopic.trim() ||
        contentAngles[0] ||
        (ob.tradingFocus === "meme"
          ? "Spotting Solana meme rug traps vs clean liquidity entries"
          : "Sticking to mandate sizing rules on Solana DEX");

      const res = await fetch("/api/gemini/draft-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          samples: parsedSamples,
          voiceProfile: activeVoice,
          userMemory,
          tradingFocus: ob.tradingFocus,
          contentFormats,
          contentAngles,
          source: draftSource,
          format: draftFormat,
          topic: topicToUse,
          context: {
            portfolio_total_usd: Number(portfolio.total_value.toFixed(2)),
            portfolio_pnl_pct: Number(portfolio.pnl_pct.toFixed(2)),
            recent_trades: portfolio.trades.slice(0, 3),
            morning_brief_prompt: morningBrief?.decision_prompt,
            after_report_lesson: afterReport?.lesson,
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Draft generation failed (${res.status})`);
      }
      const { draft } = (await res.json()) as { draft: string };
      saveDraft({
        id: `draft_${Date.now()}`,
        created_at: new Date().toISOString(),
        source: draftSource,
        format: draftFormat,
        topic: topicToUse,
        draft,
        voice_notes: activeVoice?.voice_summary ?? [
          userMemory.communicationStyle || "Direct creator voice",
          ...(contentAngles.slice(0, 2)),
        ],
        studied_posts_count: parsedSamples.length,
      });
      setDraftTopic("");
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "Failed to draft content.");
    } finally {
      setDraftingContent(false);
    }
  };

  const tabs: Array<{ id: StudioTab; label: string }> = hideTradeDeskTab
    ? [
        { id: "briefs", label: "Morning Brief & After Report" },
        { id: "content", label: "Voice & Draft Studio" },
      ]
    : [
        { id: "trade_desk", label: "Desk" },
        { id: "briefs", label: "Briefs" },
        { id: "content", label: "Studio" },
      ];

  return (
    <aside className="flex flex-col h-full bg-slate-50 dark:bg-black lg:border-l lg:border-slate-200 dark:lg:border-white/[0.08] overflow-hidden">
      {/* Clean Tab Switcher + Optional Close */}
      <div className="px-3 py-2.5 border-b border-slate-200 dark:border-white/[0.07] bg-white dark:bg-black flex items-center gap-2">
        <div
          className={`flex-1 grid gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] ${
            hideTradeDeskTab ? "grid-cols-2" : "grid-cols-3"
          }`}
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className="relative min-h-[36px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap truncate"
              >
                {active && (
                  <motion.span
                    layoutId="studio-tab-active"
                    transition={{ type: "spring", stiffness: 450, damping: 36 }}
                    className="absolute inset-0 rounded-lg bg-slate-900 dark:bg-[#F4F4F5]"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    active
                      ? "text-white dark:text-black font-semibold"
                      : "text-slate-600 hover:text-slate-900 dark:text-[#8E8E98] dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Solana Desk drawer"
            className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-500 hover:text-slate-900 dark:bg-[#0B0B0E] dark:hover:bg-white/[0.08] dark:border-white/[0.08] dark:text-[#8E8E98] dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            {/* TRADE DESK TAB */}
            {activeTab === "trade_desk" && (
              <TradeDeskPanel
                onTriggerPrompt={onTriggerPrompt}
                onOpenFullChart={onOpenFullChart}
                scanMintRequest={scanMintRequest}
                onScanMintConsumed={onScanMintConsumed}
              />
            )}

            {/* BRIEFS TAB (Morning Brief + After Report) */}
            {activeTab === "briefs" && (
              <div className="space-y-5">
                {briefError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 dark:bg-red-500/10 dark:border-red-500/30 p-3.5 text-xs dark:text-red-300">
                    {briefError}
                  </div>
                )}

                {!morningBrief ? (
                  <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5 shadow-xs dark:shadow-none">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Morning Brief
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
                      Pull live CoinGecko market snapshot, trending coins, portfolio vs mandate guardrails, and today's decision prompt.
                    </p>
                    <button
                      type="button"
                      onClick={handleRunBrief}
                      disabled={loadingBrief}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold active:scale-[0.99] transition-all flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                    >
                      {loadingBrief && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Generate Morning Brief</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Morning Brief
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-[#71717A] tabular-nums">
                          {new Date(morningBrief.generated_at).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRunBrief}
                        disabled={loadingBrief}
                        className="min-h-[36px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-xs font-medium dark:text-white whitespace-nowrap active:scale-95 transition-all"
                      >
                        {loadingBrief ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-2.5 shadow-xs dark:shadow-none">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Market Snapshot
                        </span>
                        {morningBrief.market_snapshot.btc_dominance_pct !==
                          null && (
                          <span className="tabular-nums text-slate-500 dark:text-[#8E8E98]">
                            BTC Dom{" "}
                            {morningBrief.market_snapshot.btc_dominance_pct.toFixed(
                              1
                            )}
                            %
                          </span>
                        )}
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                        {morningBrief.market_snapshot.coins.map((c) => (
                          <div
                            key={c.id}
                            className="py-2 flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-slate-900 dark:text-white">
                              {c.symbol}
                            </span>
                            <div className="tabular-nums flex items-center gap-3">
                              <span className="text-slate-800 dark:text-[#F4F4F5]">
                                $
                                {c.price.toLocaleString(undefined, {
                                  maximumFractionDigits: 4,
                                })}
                              </span>
                              <span
                                className={
                                  c.change_24h >= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-red-600 dark:text-red-400"
                                }
                              >
                                {c.change_24h >= 0 ? "+" : ""}
                                {c.change_24h.toFixed(2)}%
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-2 shadow-xs dark:shadow-none">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Trending
                      </h4>
                      <div className="space-y-1.5">
                        {morningBrief.trending.map((t) => (
                          <div
                            key={t.id}
                            className="flex items-center justify-between text-xs py-0.5"
                          >
                            <span className="text-slate-900 dark:text-[#F4F4F5]">
                              {t.symbol}{" "}
                              <span className="text-slate-500 dark:text-[#71717A]">
                                · {t.name}
                              </span>
                            </span>
                            <span className="tabular-nums text-slate-500 dark:text-[#8E8E98]">
                              {t.market_cap_rank
                                ? `#${t.market_cap_rank}`
                                : "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-1.5 shadow-xs dark:shadow-none">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Upcoming News
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-[#8E8E98] leading-relaxed">
                        {morningBrief.upcoming_news.note}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-2 shadow-xs dark:shadow-none">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Portfolio vs Mandate
                        </span>
                        <span
                          className={`font-semibold ${
                            morningBrief.portfolio_vs_mandate.alerts.length ===
                            0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-red-600 dark:text-red-400"
                          }`}
                        >
                          {morningBrief.portfolio_vs_mandate.alerts.length === 0
                            ? "Fits Mandate"
                            : "Alert Active"}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#8E8E98] tabular-nums">
                        $
                        {morningBrief.portfolio_vs_mandate.total_value.toLocaleString()}{" "}
                        · Cash {morningBrief.portfolio_vs_mandate.cash_pct}% ·
                        Trades {morningBrief.portfolio_vs_mandate.trades_today}/
                        {morningBrief.portfolio_vs_mandate.max_trades_per_day}
                      </div>
                      {morningBrief.portfolio_vs_mandate.alerts.map(
                        (alert, idx) => (
                          <p
                            key={idx}
                            className="text-xs text-red-600 dark:text-red-400"
                          >
                            • {alert}
                          </p>
                        )
                      )}
                    </div>

                    <div className="rounded-2xl bg-slate-100 dark:bg-[#111116] border border-slate-200 dark:border-white/[0.14] p-4 space-y-3">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Decision Prompt
                      </div>
                      <p className="text-xs text-slate-700 dark:text-[#D4D4D8] leading-relaxed">
                        {morningBrief.decision_prompt}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onTriggerPrompt(
                            "Let's walk through today's morning brief decision prompt."
                          )
                        }
                        className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold active:scale-[0.99] transition-all whitespace-nowrap"
                      >
                        Discuss with Henzy
                      </button>
                    </div>
                  </div>
                )}
                {/* Divider between Morning Brief and After Report */}
                <div className="border-t border-slate-200 dark:border-white/[0.08] pt-4 space-y-4">
                  {reportError && (
                    <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 dark:bg-red-500/10 dark:border-red-500/30 p-3.5 text-xs dark:text-red-300">
                      {reportError}
                    </div>
                  )}

                  {!afterReport ? (
                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5 shadow-xs dark:shadow-none">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        After Report
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
                        Evaluate your latest paper execution against live CoinGecko prices and extract one clear lesson.
                      </p>
                      <button
                        type="button"
                        onClick={handleRunAfterReport}
                        disabled={loadingReport}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold active:scale-[0.99] transition-all flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                      >
                        {loadingReport && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>Generate After Report</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            After Report
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-[#71717A] tabular-nums">
                            {new Date(afterReport.generated_at).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleRunAfterReport}
                          disabled={loadingReport}
                          className="min-h-[36px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-xs font-medium dark:text-white whitespace-nowrap active:scale-95 transition-all"
                        >
                          {loadingReport ? "Refreshing..." : "Refresh"}
                        </button>
                      </div>

                      <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 text-xs leading-relaxed shadow-xs dark:shadow-none">
                        <div>
                          <div className="text-slate-500 dark:text-[#8E8E98] font-medium mb-0.5">
                            What happened
                          </div>
                          <p className="text-slate-900 dark:text-[#F4F4F5]">
                            {afterReport.what_happened}
                          </p>
                        </div>
                        <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                          <div className="text-slate-500 dark:text-[#8E8E98] font-medium mb-0.5">
                            P&amp;L
                          </div>
                          <p className="text-slate-900 dark:text-white tabular-nums">
                            {afterReport.pnl}
                          </p>
                        </div>
                        <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                          <div className="text-emerald-600 dark:text-emerald-400 font-medium mb-0.5">
                            What went right
                          </div>
                          <p className="text-slate-900 dark:text-[#F4F4F5]">
                            {afterReport.right}
                          </p>
                        </div>
                        <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                          <div className="text-amber-700 dark:text-amber-300 font-medium mb-0.5">
                            What went wrong
                          </div>
                          <p className="text-slate-900 dark:text-[#F4F4F5]">
                            {afterReport.wrong}
                          </p>
                        </div>
                        <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                          <div className="text-slate-500 dark:text-[#8E8E98] font-medium mb-0.5">
                            One lesson
                          </div>
                          <p className="text-slate-900 dark:text-white font-medium">
                            {afterReport.lesson}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onTriggerPrompt(
                            "Draft a tweet based on my latest after report in my voice."
                          )
                        }
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold active:scale-[0.99] transition-all whitespace-nowrap"
                      >
                        Draft This as a Post
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* CONTENT TAB */}
            {activeTab === "content" && (
              <div className="space-y-4">
                {/* Creator Formats & Content Angles */}
                <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3.5 shadow-xs dark:shadow-none">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Creator Profile &amp; Content Angles
                    </h3>
                    <span className="text-[11px] text-slate-500 dark:text-[#8E8E98]">
                      {contentAngles.length} angle
                      {contentAngles.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CREATOR_FORMAT_OPTIONS.map((fmt) => {
                      const active = contentFormats.includes(fmt.id);
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => handleToggleCreatorFormat(fmt.id)}
                          className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                            active
                              ? "bg-slate-900 text-white border-slate-900 dark:bg-[#F4F4F5] dark:text-black dark:border-[#F4F4F5] font-semibold"
                              : "bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900 dark:bg-black dark:text-[#8E8E98] dark:border-white/[0.08] dark:hover:text-white"
                          }`}
                        >
                          {fmt.label}
                        </button>
                      );
                    })}
                  </div>

                  {contentAngles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {contentAngles.map((angle) => (
                        <span
                          key={angle}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-800 dark:bg-black dark:border-white/[0.1] dark:text-[#E4E4E7]"
                        >
                          <span>{angle}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveAngle(angle)}
                            aria-label={`Remove angle ${angle}`}
                            className="text-slate-500 hover:text-red-600 dark:text-[#71717A] dark:hover:text-red-400"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddAngle} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newAngleInput}
                      onChange={(e) => setNewAngleInput(e.target.value)}
                      placeholder="Add angle (e.g. Funding rate traps, Meme survival)..."
                      className="flex-1 min-h-[36px] px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-black dark:border-white/[0.1] dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35"
                    />
                    <button
                      type="submit"
                      disabled={!newAngleInput.trim()}
                      className="min-h-[36px] px-3 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-900 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-xs font-medium dark:text-white disabled:opacity-40 whitespace-nowrap"
                    >
                      Add
                    </button>
                  </form>
                </div>

                {/* Interactive Draft Studio (Posts & Video Scripts) */}
                <form
                  onSubmit={handleGenerateStudioDraft}
                  className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-none"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Draft Studio (Posts &amp; Scripts)
                    </h3>
                    <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
                      {parsedSamples.length > 0 ? "Sample-matched" : "Angle-matched"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-[#8E8E98] block mb-1">
                        Format
                      </span>
                      <select
                        value={draftFormat}
                        onChange={(e) => setDraftFormat(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 focus:border-slate-500 dark:bg-black dark:border-white/[0.1] dark:text-white focus:outline-none dark:focus:border-white/35"
                      >
                        {DRAFT_FORMAT_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-[#8E8E98] block mb-1">
                        Source Context
                      </span>
                      <select
                        value={draftSource}
                        onChange={(e) => setDraftSource(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 focus:border-slate-500 dark:bg-black dark:border-white/[0.1] dark:text-white focus:outline-none dark:focus:border-white/35"
                      >
                        <option value="reflection">Market Reflection</option>
                        <option value="trade">Latest Paper Trade</option>
                        <option value="morning_brief">Morning Brief</option>
                        <option value="after_report">After Report Lesson</option>
                      </select>
                    </label>
                  </div>

                  <input
                    type="text"
                    value={draftTopic}
                    onChange={(e) => setDraftTopic(e.target.value)}
                    placeholder="Topic or hook (leave blank to use your top content angle)..."
                    className="w-full min-h-[38px] px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-black dark:border-white/[0.1] dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35"
                  />

                  {draftError && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      {draftError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={draftingContent}
                    className="w-full min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-45"
                  >
                    {draftingContent ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {draftingContent
                        ? "Drafting in your voice..."
                        : `Generate ${DRAFT_FORMAT_OPTIONS.find((d) => d.id === draftFormat)?.label ?? "Draft"}`}
                    </span>
                  </button>
                </form>

                {/* Writing Samples */}
                <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-none">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Your Writing Samples
                    </h3>
                    <span className="text-xs tabular-nums text-slate-500 dark:text-[#8E8E98]">
                      {parsedSamples.length} post
                      {parsedSamples.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <textarea
                    rows={4}
                    value={postsInput}
                    onChange={(e) => handlePostsChange(e.target.value)}
                    placeholder="Paste 2–3 posts so I can match your voice (separate each post with a blank line)..."
                    className="w-full rounded-xl bg-slate-50 border border-slate-300 p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 dark:bg-black dark:border-white/[0.1] dark:text-white dark:placeholder:text-[#71717A] focus:outline-none dark:focus:border-white/35 leading-relaxed transition-colors"
                  />

                  {voiceError && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      {voiceError}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={handleAnalyzeVoice}
                    disabled={analyzingVoice || parsedSamples.length === 0}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-900 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:border-white/[0.1] dark:text-white text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-35"
                  >
                    {analyzingVoice ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {analyzingVoice ? "Analyzing..." : "Analyze Voice Metrics"}
                    </span>
                  </button>
                </div>

                {voiceProfile && (
                  <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-none">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Voice Profile ({voiceProfile.sample_count} samples)
                      </h4>
                      <span className="text-[11px] tabular-nums text-slate-500 dark:text-[#71717A]">
                        {new Date(voiceProfile.analyzed_at).toLocaleTimeString(
                          [],
                          {
                            hour: "2-digit",
                            minute: "2-digit",
                          }
                        )}
                      </span>
                    </div>

                    {voiceProfile.voice_summary.length > 0 && (
                      <ul className="space-y-1 text-xs text-emerald-700 dark:text-emerald-400">
                        {voiceProfile.voice_summary.map((trait, idx) => (
                          <li key={idx}>• {trait}</li>
                        ))}
                      </ul>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-white/[0.06] text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                          Avg words/post
                        </span>
                        <span className="tabular-nums text-slate-900 dark:text-white">
                          {voiceProfile.avg_word_count}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                          Avg sentence
                        </span>
                        <span className="tabular-nums text-slate-900 dark:text-white">
                          {voiceProfile.avg_sentence_length} words
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                          Emojis
                        </span>
                        <span className="text-slate-800 dark:text-[#F4F4F5]">
                          {voiceProfile.emoji_frequency}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                          Hashtags
                        </span>
                        <span className="text-slate-800 dark:text-[#F4F4F5]">
                          {voiceProfile.hashtag_use}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06] space-y-1.5 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-[#71717A]">
                          Rhythm:{" "}
                        </span>
                        <span className="text-slate-800 dark:text-[#F4F4F5]">
                          {voiceProfile.sentence_rhythm}
                        </span>
                      </div>
                      {voiceProfile.slang_words.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A]">
                            Vocabulary:{" "}
                          </span>
                          <span className="text-slate-800 dark:text-[#F4F4F5]">
                            {voiceProfile.slang_words.join(", ")}
                          </span>
                        </div>
                      )}
                      {voiceProfile.signature_phrases.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A]">
                            Signatures:{" "}
                          </span>
                          <span className="text-slate-800 dark:text-[#F4F4F5]">
                            {voiceProfile.signature_phrases.join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Adaptive Memory Card */}
                <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-none">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Brain className="w-3.5 h-3.5 text-slate-600 dark:text-[#D4D4D8] shrink-0" />
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        What Henzy Knows About You
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleRefreshMemory}
                        disabled={learningMemory}
                        className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-[11px] font-medium dark:text-[#E4E4E7] transition-colors whitespace-nowrap disabled:opacity-40"
                      >
                        {learningMemory ? "Syncing..." : "Learn"}
                      </button>
                      {userMemory.learnedFactsCount > 0 && (
                        <button
                          type="button"
                          onClick={resetUserMemory}
                          title="Reset learned memory"
                          aria-label="Reset learned memory"
                          className="min-h-[30px] min-w-[30px] rounded-lg hover:bg-slate-100 text-slate-500 hover:text-red-600 dark:hover:bg-white/[0.08] dark:text-[#71717A] dark:hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {userMemory.learnedFactsCount === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-[#8E8E98] leading-relaxed">
                      As you talk to Henzy about your background, content angles, favorite setups, and tone preferences, Henzy adapts here automatically.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {userMemory.preferredName && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A]">
                            Call you:{" "}
                          </span>
                          <span className="text-slate-900 dark:text-white font-medium">
                            {userMemory.preferredName}
                          </span>
                        </div>
                      )}
                      {userMemory.tradingBackground && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            Trading background
                          </span>
                          <p className="text-slate-800 dark:text-[#E4E4E7] leading-relaxed">
                            {userMemory.tradingBackground}
                          </p>
                        </div>
                      )}
                      {userMemory.communicationStyle && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            How you talk &amp; preferred tone
                          </span>
                          <p className="text-slate-800 dark:text-[#E4E4E7] leading-relaxed">
                            {userMemory.communicationStyle}
                          </p>
                        </div>
                      )}
                      {userMemory.contentAngles.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            Learned content angles
                          </span>
                          <p className="text-slate-900 dark:text-[#F4F4F5] leading-relaxed">
                            {userMemory.contentAngles.join(" · ")}
                          </p>
                        </div>
                      )}
                      {userMemory.likesAndPreferences.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            Likes &amp; preferences
                          </span>
                          <p className="text-emerald-700 dark:text-emerald-300/90 leading-relaxed">
                            {userMemory.likesAndPreferences.join(" · ")}
                          </p>
                        </div>
                      )}
                      {userMemory.dislikesOrAvoid.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            Avoids / dislikes
                          </span>
                          <p className="text-amber-700 dark:text-amber-300/90 leading-relaxed">
                            {userMemory.dislikesOrAvoid.join(" · ")}
                          </p>
                        </div>
                      )}
                      {userMemory.memorableExperiences.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A] block text-[11px]">
                            Past trading experiences
                          </span>
                          <ul className="space-y-0.5 text-slate-700 dark:text-[#D4D4D8]">
                            {userMemory.memorableExperiences.map((exp, idx) => (
                              <li key={idx}>• {exp}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {userMemory.favoriteAssets.length > 0 && (
                        <div>
                          <span className="text-slate-500 dark:text-[#71717A]">
                            Assets watched:{" "}
                          </span>
                          <span className="text-slate-900 dark:text-white tabular-nums">
                            {userMemory.favoriteAssets.join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Drafted Posts &amp; Scripts ({drafts.length})
                  </h4>
                  {drafts.length === 0 ? (
                    <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 text-xs text-slate-500 dark:text-[#8E8E98] flex items-center gap-2 shadow-xs dark:shadow-none">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span>
                        Generate a post or video script above, or ask Henzy in chat.
                      </span>
                    </div>
                  ) : (
                    drafts.map((d) => (
                      <div
                        key={d.id}
                        className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 space-y-2.5 shadow-xs dark:shadow-none"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#8E8E98]">
                          <span className="truncate">
                            {d.format} · {d.topic} · {d.studied_posts_count}{" "}
                            samples
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyDraft(d.id, d.draft)}
                            className="min-h-[32px] px-2 flex items-center gap-1 text-slate-900 hover:text-slate-600 dark:text-white dark:hover:text-[#D4D4D8] shrink-0"
                          >
                            {copiedId === d.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  Copied
                                </span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <p className="text-xs text-slate-800 dark:text-[#F4F4F5] whitespace-pre-wrap leading-relaxed">
                          {d.draft}
                        </p>
                      </div>
                    ))
                  )}
                </div>
                {/* Collapsible Activity Log inside Studio */}
                <div className="pt-2 border-t border-slate-200 dark:border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAuditLog((v) => !v)}
                      className="min-h-[34px] flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 dark:text-[#D4D4D8] dark:hover:text-white transition-colors"
                    >
                      {showAuditLog ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-[#8E8E98]" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-[#8E8E98]" />
                      )}
                      <span>Activity Log ({auditLog.length})</span>
                    </button>
                    {showAuditLog && auditLog.length > 0 && (
                      <button
                        type="button"
                        onClick={clearAuditLog}
                        className="min-h-[30px] px-2 text-xs text-slate-500 hover:text-red-600 dark:text-[#8E8E98] dark:hover:text-red-400 flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear</span>
                      </button>
                    )}
                  </div>

                  {showAuditLog && (
                    <>
                      {auditLog.length === 0 ? (
                        <div className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-4 text-xs text-slate-500 dark:text-[#8E8E98]">
                          Every tool call, CoinGecko fetch, wallet read, and mandate check appears here with timestamped inputs and outputs.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {auditLog.map((entry) => {
                            const isOpen = expandedAuditId === entry.id;
                            return (
                              <div
                                key={entry.id}
                                className="rounded-2xl bg-white dark:bg-[#0B0B0E] border border-slate-200 dark:border-white/[0.08] p-3.5 text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedAuditId(isOpen ? null : entry.id)
                                  }
                                  className="w-full min-h-[36px] text-left flex items-start justify-between gap-2"
                                >
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 tabular-nums text-slate-900 dark:text-white">
                                      {isOpen ? (
                                        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-[#8E8E98]" />
                                      )}
                                      <span className="font-semibold truncate">
                                        {entry.tool_name}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-[#71717A] pl-5">
                                      {entry.data_source} ·{" "}
                                      <span className="tabular-nums">
                                        {new Date(
                                          entry.timestamp
                                        ).toLocaleTimeString()}
                                      </span>{" "}
                                      ·{" "}
                                      <span className="tabular-nums">
                                        {entry.duration_ms}ms
                                      </span>
                                    </div>
                                  </div>

                                  {entry.mandate_status &&
                                    entry.mandate_status !== "N/A" && (
                                      <span
                                        className={`text-[11px] tabular-nums font-semibold shrink-0 ${
                                          entry.mandate_status === "PASS"
                                            ? "text-emerald-600 dark:text-emerald-400"
                                            : "text-red-600 dark:text-red-400"
                                        }`}
                                      >
                                        {entry.mandate_status}
                                      </span>
                                    )}
                                </button>

                                <p className="text-[11px] text-slate-700 dark:text-[#D4D4D8] mt-1.5 pl-5 leading-relaxed">
                                  {entry.output_summary}
                                </p>

                                {isOpen && (
                                  <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-white/[0.06] space-y-2 pl-5">
                                    <div>
                                      <div className="text-[10px] text-slate-500 dark:text-[#71717A] mb-1">
                                        Input
                                      </div>
                                      <pre className="p-2.5 rounded-xl bg-slate-100 dark:bg-black text-[10px] font-mono text-slate-800 dark:text-[#D4D4D8] overflow-x-auto">
                                        {JSON.stringify(entry.input, null, 2)}
                                      </pre>
                                    </div>
                                    <div>
                                      <div className="text-[10px] text-slate-500 dark:text-[#71717A] mb-1">
                                        Output
                                      </div>
                                      <pre className="p-2.5 rounded-xl bg-slate-100 dark:bg-black text-[10px] font-mono text-slate-800 dark:text-[#D4D4D8] overflow-x-auto max-h-48">
                                        {JSON.stringify(entry.output, null, 2)}
                                      </pre>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* CoinGecko Attribution Footer */}
      <footer className="px-4 py-3 border-t border-slate-200 dark:border-white/[0.07] text-[11px] text-slate-500 dark:text-[#71717A] flex items-center justify-between gap-2">
        <span>Data by CoinGecko API</span>
        <span className="tabular-nums">
          {morningBrief?.generated_at
            ? new Date(morningBrief.generated_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : "Live on demand"}
        </span>
      </footer>
    </aside>
  );
}
