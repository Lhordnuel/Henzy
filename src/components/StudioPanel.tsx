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
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import {
  buildAfterReport,
  buildMorningBrief,
  runAnalyzeUserVoice,
} from "../services/henzyTools";
import {
  clearAuditLog,
  loadChatMessages,
  parsePastPosts,
  resetUserMemory,
  savePastPostsRaw,
} from "../services/storage";
import { learnFromConversation } from "../services/userLearning";
import type {
  AfterReportData,
  AuditLogEntry,
  DraftedPost,
  HenzyUserMemory,
  MorningBriefData,
  VoiceProfile,
} from "../types/henzy";

import { TradeDeskPanel } from "./TradeDeskPanel";

export type StudioTab =
  | "morning_brief"
  | "trade_desk"
  | "after_report"
  | "content"
  | "audit_log";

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
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  useEffect(() => {
    setPostsInput(pastPostsRaw);
  }, [pastPostsRaw]);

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

  const tabs: Array<{ id: StudioTab; label: string }> = [
    { id: "morning_brief", label: "Brief" },
    { id: "trade_desk", label: "Trade" },
    { id: "after_report", label: "Report" },
    { id: "content", label: "Content" },
    { id: "audit_log", label: "Audit" },
  ];

  return (
    <aside className="flex flex-col h-full bg-black lg:border-l lg:border-white/[0.08] overflow-hidden">
      {/* Smooth Animated Segmented Tabs */}
      <div className="px-3 py-2.5 border-b border-white/[0.07] bg-black">
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0B0B0E] border border-white/[0.08]">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className="relative min-h-[38px] px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap truncate"
              >
                {active && (
                  <motion.span
                    layoutId="studio-tab-active"
                    transition={{ type: "spring", stiffness: 450, damping: 36 }}
                    className="absolute inset-0 rounded-lg bg-[#F4F4F5]"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    active ? "text-black font-semibold" : "text-[#8E8E98] hover:text-white"
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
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
              />
            )}

            {/* MORNING BRIEF TAB */}
            {activeTab === "morning_brief" && (
              <div className="space-y-4">
                {briefError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-300">
                    {briefError}
                  </div>
                )}

                {!morningBrief ? (
                  <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-5 space-y-3.5">
                    <h3 className="text-sm font-semibold text-white">
                      Morning Brief
                    </h3>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed">
                      Pull live CoinGecko market snapshot, trending coins, portfolio vs mandate guardrails, and today's decision prompt.
                    </p>
                    <button
                      type="button"
                      onClick={handleRunBrief}
                      disabled={loadingBrief}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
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
                        <h3 className="text-sm font-semibold text-white">
                          Morning Brief
                        </h3>
                        <p className="text-[11px] text-[#71717A] tabular-nums tabular-nums">
                          {new Date(morningBrief.generated_at).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRunBrief}
                        disabled={loadingBrief}
                        className="min-h-[36px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white whitespace-nowrap active:scale-95 transition-all"
                      >
                        {loadingBrief ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>

                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">
                          Market Snapshot
                        </span>
                        {morningBrief.market_snapshot.btc_dominance_pct !==
                          null && (
                          <span className="tabular-nums text-[#8E8E98] tabular-nums">
                            BTC Dom{" "}
                            {morningBrief.market_snapshot.btc_dominance_pct.toFixed(
                              1
                            )}
                            %
                          </span>
                        )}
                      </div>
                      <div className="divide-y divide-white/[0.06]">
                        {morningBrief.market_snapshot.coins.map((c) => (
                          <div
                            key={c.id}
                            className="py-2 flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-white">
                              {c.symbol}
                            </span>
                            <div className="tabular-nums tabular-nums flex items-center gap-3">
                              <span className="text-[#F4F4F5]">
                                $
                                {c.price.toLocaleString(undefined, {
                                  maximumFractionDigits: 4,
                                })}
                              </span>
                              <span
                                className={
                                  c.change_24h >= 0
                                    ? "text-emerald-400"
                                    : "text-red-400"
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

                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-2">
                      <h4 className="text-xs font-semibold text-white">
                        Trending
                      </h4>
                      <div className="space-y-1.5">
                        {morningBrief.trending.map((t) => (
                          <div
                            key={t.id}
                            className="flex items-center justify-between text-xs py-0.5"
                          >
                            <span className="text-[#F4F4F5]">
                              {t.symbol}{" "}
                              <span className="text-[#71717A]">· {t.name}</span>
                            </span>
                            <span className="tabular-nums text-[#8E8E98] tabular-nums">
                              {t.market_cap_rank
                                ? `#${t.market_cap_rank}`
                                : "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-1.5">
                      <h4 className="text-xs font-semibold text-white">
                        Upcoming News
                      </h4>
                      <p className="text-xs text-[#8E8E98] leading-relaxed">
                        {morningBrief.upcoming_news.note}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">
                          Portfolio vs Mandate
                        </span>
                        <span
                          className={`font-semibold ${
                            morningBrief.portfolio_vs_mandate.alerts.length ===
                            0
                              ? "text-emerald-400"
                              : "text-red-400"
                          }`}
                        >
                          {morningBrief.portfolio_vs_mandate.alerts.length === 0
                            ? "Fits Mandate"
                            : "Alert Active"}
                        </span>
                      </div>
                      <div className="text-xs text-[#8E8E98] tabular-nums tabular-nums">
                        $
                        {morningBrief.portfolio_vs_mandate.total_value.toLocaleString()}{" "}
                        · Cash {morningBrief.portfolio_vs_mandate.cash_pct}% ·
                        Trades {morningBrief.portfolio_vs_mandate.trades_today}/
                        {morningBrief.portfolio_vs_mandate.max_trades_per_day}
                      </div>
                      {morningBrief.portfolio_vs_mandate.alerts.map(
                        (alert, idx) => (
                          <p key={idx} className="text-xs text-red-400">
                            • {alert}
                          </p>
                        )
                      )}
                    </div>

                    <div className="rounded-2xl bg-[#111116] border border-white/[0.14] p-4 space-y-3">
                      <div className="text-xs font-semibold text-white">
                        Decision Prompt
                      </div>
                      <p className="text-xs text-[#D4D4D8] leading-relaxed">
                        {morningBrief.decision_prompt}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onTriggerPrompt(
                            "Let's walk through today's morning brief decision prompt."
                          )
                        }
                        className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all whitespace-nowrap"
                      >
                        Discuss with Henzy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* AFTER REPORT TAB */}
            {activeTab === "after_report" && (
              <div className="space-y-4">
                {reportError && (
                  <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-300">
                    {reportError}
                  </div>
                )}

                {!afterReport ? (
                  <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-5 space-y-3.5">
                    <h3 className="text-sm font-semibold text-white">
                      After Report
                    </h3>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed">
                      Evaluate your latest paper execution against live CoinGecko prices and extract one clear lesson.
                    </p>
                    <button
                      type="button"
                      onClick={handleRunAfterReport}
                      disabled={loadingReport}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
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
                        <h3 className="text-sm font-semibold text-white">
                          After Report
                        </h3>
                        <p className="text-[11px] text-[#71717A] tabular-nums tabular-nums">
                          {new Date(afterReport.generated_at).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRunAfterReport}
                        disabled={loadingReport}
                        className="min-h-[36px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white whitespace-nowrap active:scale-95 transition-all"
                      >
                        {loadingReport ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>

                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3 text-xs leading-relaxed">
                      <div>
                        <div className="text-[#8E8E98] font-medium mb-0.5">
                          What happened
                        </div>
                        <p className="text-[#F4F4F5]">
                          {afterReport.what_happened}
                        </p>
                      </div>
                      <div className="pt-2.5 border-t border-white/[0.06]">
                        <div className="text-[#8E8E98] font-medium mb-0.5">
                          P&L
                        </div>
                        <p className="text-white tabular-nums tabular-nums">
                          {afterReport.pnl}
                        </p>
                      </div>
                      <div className="pt-2.5 border-t border-white/[0.06]">
                        <div className="text-emerald-400 font-medium mb-0.5">
                          What went right
                        </div>
                        <p className="text-[#F4F4F5]">{afterReport.right}</p>
                      </div>
                      <div className="pt-2.5 border-t border-white/[0.06]">
                        <div className="text-amber-300 font-medium mb-0.5">
                          What went wrong
                        </div>
                        <p className="text-[#F4F4F5]">{afterReport.wrong}</p>
                      </div>
                      <div className="pt-2.5 border-t border-white/[0.06]">
                        <div className="text-[#8E8E98] font-medium mb-0.5">
                          One lesson
                        </div>
                        <p className="text-white font-medium">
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
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all whitespace-nowrap"
                    >
                      Draft This as a Post
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* CONTENT TAB */}
            {activeTab === "content" && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-white">
                      Your Writing Samples
                    </h3>
                    <span className="text-xs tabular-nums text-[#8E8E98] tabular-nums">
                      {parsedSamples.length} post
                      {parsedSamples.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <textarea
                    rows={5}
                    value={postsInput}
                    onChange={(e) => handlePostsChange(e.target.value)}
                    placeholder="Paste 2–3 posts so I can match your voice (separate each post with a blank line)..."
                    className="w-full rounded-xl bg-black border border-white/[0.1] p-3 text-xs text-white placeholder:text-[#71717A] focus:outline-none focus:border-white/35 leading-relaxed transition-colors"
                  />

                  {voiceError && (
                    <p className="text-xs text-red-400">{voiceError}</p>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAnalyzeVoice}
                      disabled={analyzingVoice || parsedSamples.length === 0}
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-[#F4F4F5] hover:bg-white text-black text-xs font-semibold active:scale-[0.99] transition-all flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-35"
                    >
                      {analyzingVoice ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {analyzingVoice ? "Analyzing..." : "Analyze Voice"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={parsedSamples.length === 0}
                      onClick={() =>
                        onTriggerPrompt(
                          "Draft a tweet about my trading discipline today."
                        )
                      }
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white active:scale-[0.99] transition-all whitespace-nowrap disabled:opacity-35"
                    >
                      Draft Post
                    </button>
                  </div>
                </div>

                {voiceProfile ? (
                  <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-white">
                        Voice Profile ({voiceProfile.sample_count} samples)
                      </h4>
                      <span className="text-[11px] tabular-nums text-[#71717A] tabular-nums">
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
                      <ul className="space-y-1 text-xs text-emerald-400">
                        {voiceProfile.voice_summary.map((trait, idx) => (
                          <li key={idx}>• {trait}</li>
                        ))}
                      </ul>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-white/[0.06] text-xs">
                      <div>
                        <span className="text-[#71717A] block text-[11px]">
                          Avg words/post
                        </span>
                        <span className="tabular-nums text-white tabular-nums">
                          {voiceProfile.avg_word_count}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A] block text-[11px]">
                          Avg sentence
                        </span>
                        <span className="tabular-nums text-white tabular-nums">
                          {voiceProfile.avg_sentence_length} words
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A] block text-[11px]">
                          Emojis
                        </span>
                        <span className="text-[#F4F4F5]">
                          {voiceProfile.emoji_frequency}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A] block text-[11px]">
                          Hashtags
                        </span>
                        <span className="text-[#F4F4F5]">
                          {voiceProfile.hashtag_use}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-white/[0.06] space-y-1.5 text-xs">
                      <div>
                        <span className="text-[#71717A]">Rhythm: </span>
                        <span className="text-[#F4F4F5]">
                          {voiceProfile.sentence_rhythm}
                        </span>
                      </div>
                      {voiceProfile.slang_words.length > 0 && (
                        <div>
                          <span className="text-[#71717A]">Vocabulary: </span>
                          <span className="text-[#F4F4F5]">
                            {voiceProfile.slang_words.join(", ")}
                          </span>
                        </div>
                      )}
                      {voiceProfile.signature_phrases.length > 0 && (
                        <div>
                          <span className="text-[#71717A]">Signatures: </span>
                          <span className="text-[#F4F4F5]">
                            {voiceProfile.signature_phrases.join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 text-xs text-[#8E8E98]">
                    Paste 2–3 posts so I can match your voice
                  </div>
                )}

                {/* Adaptive Memory Card */}
                <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Brain className="w-3.5 h-3.5 text-[#D4D4D8] shrink-0" />
                      <h4 className="text-xs font-semibold text-white truncate">
                        What Henzy Knows About You
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleRefreshMemory}
                        disabled={learningMemory}
                        className="min-h-[30px] px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-[#E4E4E7] transition-colors whitespace-nowrap disabled:opacity-40"
                      >
                        {learningMemory ? "Syncing..." : "Learn"}
                      </button>
                      {userMemory.learnedFactsCount > 0 && (
                        <button
                          type="button"
                          onClick={resetUserMemory}
                          title="Reset learned memory"
                          aria-label="Reset learned memory"
                          className="min-h-[30px] min-w-[30px] rounded-lg hover:bg-white/[0.08] text-[#71717A] hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {userMemory.learnedFactsCount === 0 ? (
                    <p className="text-xs text-[#8E8E98] leading-relaxed">
                      As you talk to Henzy about your background, favorite setups, tone preferences, and past trades, Henzy adapts here automatically.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {userMemory.preferredName && (
                        <div>
                          <span className="text-[#71717A]">Call you: </span>
                          <span className="text-white font-medium">
                            {userMemory.preferredName}
                          </span>
                        </div>
                      )}
                      {userMemory.tradingBackground && (
                        <div>
                          <span className="text-[#71717A] block text-[11px]">
                            Trading background
                          </span>
                          <p className="text-[#E4E4E7] leading-relaxed">
                            {userMemory.tradingBackground}
                          </p>
                        </div>
                      )}
                      {userMemory.communicationStyle && (
                        <div>
                          <span className="text-[#71717A] block text-[11px]">
                            How you talk &amp; preferred tone
                          </span>
                          <p className="text-[#E4E4E7] leading-relaxed">
                            {userMemory.communicationStyle}
                          </p>
                        </div>
                      )}
                      {userMemory.likesAndPreferences.length > 0 && (
                        <div>
                          <span className="text-[#71717A] block text-[11px]">
                            Likes &amp; preferences
                          </span>
                          <p className="text-emerald-300/90 leading-relaxed">
                            {userMemory.likesAndPreferences.join(" · ")}
                          </p>
                        </div>
                      )}
                      {userMemory.dislikesOrAvoid.length > 0 && (
                        <div>
                          <span className="text-[#71717A] block text-[11px]">
                            Avoids / dislikes
                          </span>
                          <p className="text-amber-300/90 leading-relaxed">
                            {userMemory.dislikesOrAvoid.join(" · ")}
                          </p>
                        </div>
                      )}
                      {userMemory.memorableExperiences.length > 0 && (
                        <div>
                          <span className="text-[#71717A] block text-[11px]">
                            Past trading experiences
                          </span>
                          <ul className="space-y-0.5 text-[#D4D4D8]">
                            {userMemory.memorableExperiences.map((exp, idx) => (
                              <li key={idx}>• {exp}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {userMemory.favoriteAssets.length > 0 && (
                        <div>
                          <span className="text-[#71717A]">Assets watched: </span>
                          <span className="text-white tabular-nums">
                            {userMemory.favoriteAssets.join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-white">
                    Drafted Posts ({drafts.length})
                  </h4>
                  {drafts.length === 0 ? (
                    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 text-xs text-[#8E8E98] flex items-center gap-2">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span>
                        Ask Henzy to draft a post once your samples are pasted.
                      </span>
                    </div>
                  ) : (
                    drafts.map((d) => (
                      <div
                        key={d.id}
                        className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E8E98]">
                          <span className="truncate">
                            {d.format} · {d.topic} · {d.studied_posts_count}{" "}
                            samples
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyDraft(d.id, d.draft)}
                            className="min-h-[32px] px-2 flex items-center gap-1 text-white hover:text-[#D4D4D8] shrink-0"
                          >
                            {copiedId === d.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <p className="text-xs text-[#F4F4F5] whitespace-pre-wrap leading-relaxed">
                          {d.draft}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* AUDIT LOG TAB */}
            {activeTab === "audit_log" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-white">
                    Audit Log ({auditLog.length})
                  </h3>
                  {auditLog.length > 0 && (
                    <button
                      type="button"
                      onClick={clearAuditLog}
                      className="min-h-[34px] px-2 text-xs text-[#8E8E98] hover:text-red-400 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                {auditLog.length === 0 ? (
                  <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 text-xs text-[#8E8E98]">
                    Every tool call, CoinGecko fetch, wallet read, and mandate check appears here with timestamped inputs and outputs.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {auditLog.map((entry) => {
                      const isOpen = expandedAuditId === entry.id;
                      return (
                        <div
                          key={entry.id}
                          className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-3.5 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAuditId(isOpen ? null : entry.id)
                            }
                            className="w-full min-h-[36px] text-left flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5 tabular-nums text-white">
                                {isOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#8E8E98]" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#8E8E98]" />
                                )}
                                <span className="font-semibold truncate">
                                  {entry.tool_name}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#71717A] pl-5">
                                {entry.data_source} ·{" "}
                                <span className="tabular-nums tabular-nums">
                                  {new Date(
                                    entry.timestamp
                                  ).toLocaleTimeString()}
                                </span>{" "}
                                ·{" "}
                                <span className="tabular-nums tabular-nums">
                                  {entry.duration_ms}ms
                                </span>
                              </div>
                            </div>

                            {entry.mandate_status &&
                              entry.mandate_status !== "N/A" && (
                                <span
                                  className={`text-[11px] tabular-nums font-semibold shrink-0 ${
                                    entry.mandate_status === "PASS"
                                      ? "text-emerald-400"
                                      : "text-red-400"
                                  }`}
                                >
                                  {entry.mandate_status}
                                </span>
                              )}
                          </button>

                          <p className="text-[11px] text-[#D4D4D8] mt-1.5 pl-5 leading-relaxed">
                            {entry.output_summary}
                          </p>

                          {isOpen && (
                            <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] space-y-2 pl-5">
                              <div>
                                <div className="text-[10px] text-[#71717A] mb-1">
                                  Input
                                </div>
                                <pre className="p-2.5 rounded-xl bg-black text-[10px] font-mono text-[#D4D4D8] overflow-x-auto">
                                  {JSON.stringify(entry.input, null, 2)}
                                </pre>
                              </div>
                              <div>
                                <div className="text-[10px] text-[#71717A] mb-1">
                                  Output
                                </div>
                                <pre className="p-2.5 rounded-xl bg-black text-[10px] font-mono text-[#D4D4D8] overflow-x-auto max-h-48">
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
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* CoinGecko Attribution Footer */}
      <footer className="px-4 py-3 border-t border-white/[0.07] text-[11px] text-[#71717A] flex items-center justify-between gap-2">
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
