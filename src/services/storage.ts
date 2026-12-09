import type {
  AfterReportData,
  AuditLogEntry,
  ChartDrawing,
  ChatMessage,
  DraftedPost,
  HenzyUserMemory,
  MandateRules,
  MorningBriefData,
  OnboardingProfile,
  PaperPortfolio,
  VoiceProfile,
} from "../types/henzy";
import {
  hydrateWorkspaceFromFirestore,
  syncAuditLogToFirestore,
  syncDraftToFirestore,
  syncStateDocToFirestore,
  syncTradeToFirestore,
} from "./firestoreSync";

const KEYS = {
  PORTFOLIO: "henzy_portfolio_v1",
  MANDATE: "henzy_mandate_v1",
  PAST_POSTS: "henzy_past_posts_v1",
  VOICE_PROFILE: "henzy_voice_profile_v1",
  DRAFTS: "henzy_drafts_v1",
  MORNING_BRIEF: "henzy_morning_brief_v1",
  AFTER_REPORT: "henzy_after_report_v1",
  AUDIT_LOG: "henzy_audit_log_v1",
  CHAT_MESSAGES: "henzy_chat_messages_v1",
  ONBOARDING: "henzy_onboarding_v1",
  USER_MEMORY: "henzy_user_memory_v1",
  CHART_DRAWINGS: "henzy_chart_drawings_v1",
  LOCAL_MODE: "henzy_local_mode_v1",
} as const;

export const STATE_EVENT = "henzy-state-updated";

export function emitStateUpdate() {
  window.dispatchEvent(new CustomEvent(STATE_EVENT));
}

export const DEFAULT_PORTFOLIO: PaperPortfolio = {
  cash: 10000,
  initial_cash: 10000,
  positions: [],
  trades: [],
};

export const DEFAULT_MANDATE: MandateRules = {
  max_single_asset_pct: 25,
  min_stablecoin_pct: 20,
  drawdown_alert_pct: 15,
  whitelist: [
    "solana",
    "jupiter-exchange-solana",
    "usd-coin",
    "bonk",
    "dogwifcoin",
    "raydium",
    "jito-governance-token",
  ],
  max_trades_per_day: 3,
};

export const DEFAULT_ONBOARDING: OnboardingProfile = {
  tradingGoal: "",
  contentGoal: "",
  riskStyle: "",
  tradingFocus: "all",
  contentFormats: [],
  contentAngles: [],
  messagesUsed: 0,
  completed: false,
  walletVerified: false,
};

export const DEFAULT_USER_MEMORY: HenzyUserMemory = {
  tradingBackground: "",
  communicationStyle: "",
  likesAndPreferences: [],
  dislikesOrAvoid: [],
  memorableExperiences: [],
  favoriteAssets: [],
  contentAngles: [],
  contentFormats: [],
  learnedFactsCount: 0,
  updatedAt: "",
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
  emitStateUpdate();
}

export function loadOnboarding(): OnboardingProfile {
  const saved = readJson<Partial<OnboardingProfile>>(
    KEYS.ONBOARDING,
    DEFAULT_ONBOARDING
  );
  const rawFocus = String(saved.tradingFocus ?? "all");
  const normalizedFocus: OnboardingProfile["tradingFocus"] =
    rawFocus === "meme" || rawFocus === "spot" ? rawFocus : "all";
  return {
    ...DEFAULT_ONBOARDING,
    ...saved,
    tradingFocus: normalizedFocus,
    contentFormats: Array.isArray(saved.contentFormats)
      ? saved.contentFormats
      : [],
    contentAngles: Array.isArray(saved.contentAngles)
      ? saved.contentAngles
      : [],
  };
}

export function saveOnboarding(profile: OnboardingProfile) {
  writeJson(KEYS.ONBOARDING, profile);
  void syncStateDocToFirestore("user_memory", {
    ...loadUserMemory(),
    contentAngles:
      profile.contentAngles.length > 0
        ? Array.from(
            new Set([
              ...profile.contentAngles,
              ...loadUserMemory().contentAngles,
            ])
          ).slice(0, 8)
        : loadUserMemory().contentAngles,
    contentFormats: profile.contentFormats,
  }).catch(() => {});
}

export function loadLocalMode(): boolean {
  try {
    return localStorage.getItem(KEYS.LOCAL_MODE) === "true";
  } catch {
    return false;
  }
}

export function saveLocalMode(enabled: boolean) {
  try {
    localStorage.setItem(KEYS.LOCAL_MODE, enabled ? "true" : "false");
  } catch {
    // ignore
  }
}

export function loadChartDrawings(coinId: string): ChartDrawing[] {
  const all = readJson<Record<string, ChartDrawing[]>>(KEYS.CHART_DRAWINGS, {});
  return Array.isArray(all[coinId]) ? all[coinId] : [];
}

export function saveChartDrawings(coinId: string, drawings: ChartDrawing[]) {
  const all = readJson<Record<string, ChartDrawing[]>>(KEYS.CHART_DRAWINGS, {});
  all[coinId] = drawings.slice(-40);
  writeJson(KEYS.CHART_DRAWINGS, all);
}

export function loadUserMemory(): HenzyUserMemory {
  const saved = readJson<Partial<HenzyUserMemory>>(
    KEYS.USER_MEMORY,
    DEFAULT_USER_MEMORY
  );
  return {
    ...DEFAULT_USER_MEMORY,
    ...saved,
    contentFormats: Array.isArray(saved.contentFormats)
      ? saved.contentFormats
      : [],
  };
}

export function saveUserMemory(memory: HenzyUserMemory) {
  writeJson(KEYS.USER_MEMORY, memory);
  void syncStateDocToFirestore("user_memory", memory).catch(() => {});
}

export function resetUserMemory() {
  writeJson(KEYS.USER_MEMORY, {
    ...DEFAULT_USER_MEMORY,
    updatedAt: new Date().toISOString(),
  });
  void syncStateDocToFirestore("user_memory", DEFAULT_USER_MEMORY).catch(
    () => {}
  );
}

export function loadPortfolio(): PaperPortfolio {
  return readJson<PaperPortfolio>(KEYS.PORTFOLIO, DEFAULT_PORTFOLIO);
}

export function savePortfolio(portfolio: PaperPortfolio) {
  writeJson(KEYS.PORTFOLIO, portfolio);
  void syncStateDocToFirestore("portfolio", portfolio).catch(() => {});
}

export function resetPortfolio(): PaperPortfolio {
  const fresh: PaperPortfolio = {
    cash: 10000,
    initial_cash: 10000,
    positions: [],
    trades: [],
  };
  writeJson(KEYS.PORTFOLIO, fresh);
  void syncStateDocToFirestore("portfolio", fresh).catch(() => {});
  return fresh;
}

export function loadMandate(): MandateRules {
  return readJson<MandateRules>(KEYS.MANDATE, DEFAULT_MANDATE);
}

export function saveMandate(rules: MandateRules) {
  writeJson(KEYS.MANDATE, rules);
  void syncStateDocToFirestore("mandate", rules).catch(() => {});
}

export function loadPastPostsRaw(): string {
  try {
    return localStorage.getItem(KEYS.PAST_POSTS) ?? "";
  } catch {
    return "";
  }
}

let pastPostsSyncTimer: ReturnType<typeof setTimeout> | null = null;
export function savePastPostsRaw(raw: string) {
  localStorage.setItem(KEYS.PAST_POSTS, raw);
  emitStateUpdate();
  if (pastPostsSyncTimer) clearTimeout(pastPostsSyncTimer);
  pastPostsSyncTimer = setTimeout(() => {
    void syncStateDocToFirestore("past_posts", { raw }).catch(() => {});
  }, 800);
}

export function parsePastPosts(raw: string): string[] {
  return raw
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export function loadVoiceProfile(): VoiceProfile | null {
  return readJson<VoiceProfile | null>(KEYS.VOICE_PROFILE, null);
}

export function saveVoiceProfile(profile: VoiceProfile | null) {
  writeJson(KEYS.VOICE_PROFILE, profile);
  if (profile) {
    void syncStateDocToFirestore("voice_profile", profile).catch(() => {});
  }
}

export function loadDrafts(): DraftedPost[] {
  return readJson<DraftedPost[]>(KEYS.DRAFTS, []);
}

export function saveDraft(draft: DraftedPost) {
  const existing = loadDrafts();
  writeJson(KEYS.DRAFTS, [draft, ...existing].slice(0, 25));
  void syncDraftToFirestore(draft).catch(() => {});
}

export function loadMorningBrief(): MorningBriefData | null {
  return readJson<MorningBriefData | null>(KEYS.MORNING_BRIEF, null);
}

export function saveMorningBrief(brief: MorningBriefData) {
  writeJson(KEYS.MORNING_BRIEF, brief);
  void syncStateDocToFirestore("morning_brief", brief).catch(() => {});
}

export function loadAfterReport(): AfterReportData | null {
  return readJson<AfterReportData | null>(KEYS.AFTER_REPORT, null);
}

export function saveAfterReport(report: AfterReportData) {
  writeJson(KEYS.AFTER_REPORT, report);
  void syncStateDocToFirestore("after_report", report).catch(() => {});
}

export function loadAuditLog(): AuditLogEntry[] {
  return readJson<AuditLogEntry[]>(KEYS.AUDIT_LOG, []);
}

export function appendAuditLog(entry: AuditLogEntry) {
  const existing = loadAuditLog();
  writeJson(KEYS.AUDIT_LOG, [entry, ...existing].slice(0, 150));
  void syncAuditLogToFirestore(entry).catch(() => {});
}

export function clearAuditLog() {
  writeJson(KEYS.AUDIT_LOG, []);
}

export function loadChatMessages(): ChatMessage[] {
  return readJson<ChatMessage[]>(KEYS.CHAT_MESSAGES, []);
}

export function saveChatMessages(messages: ChatMessage[]) {
  const trimmed = messages.slice(-60);
  writeJson(KEYS.CHAT_MESSAGES, trimmed);
  void syncStateDocToFirestore("chat_session", { messages: trimmed }).catch(
    () => {}
  );
}

export function persistNewTradeRecord(
  trade: PaperPortfolio["trades"][number]
) {
  void syncTradeToFirestore(trade).catch(() => {});
}

const inFlightHydrations = new Map<string, Promise<void>>();

export async function syncLocalFromFirestore(uid: string): Promise<void> {
  const existing = inFlightHydrations.get(uid);
  if (existing) return existing;

  const task = runSyncLocalFromFirestore(uid).finally(() => {
    inFlightHydrations.delete(uid);
  });
  inFlightHydrations.set(uid, task);
  return task;
}

async function runSyncLocalFromFirestore(uid: string): Promise<void> {
  const remote = await hydrateWorkspaceFromFirestore(uid);

  if (remote.portfolio) {
    const mergedPortfolio: PaperPortfolio = {
      ...remote.portfolio,
      trades:
        remote.trades.length > 0 ? remote.trades : remote.portfolio.trades ?? [],
    };
    localStorage.setItem(KEYS.PORTFOLIO, JSON.stringify(mergedPortfolio));
  } else {
    await syncStateDocToFirestore("portfolio", loadPortfolio());
  }

  if (remote.mandate) {
    localStorage.setItem(KEYS.MANDATE, JSON.stringify(remote.mandate));
  } else {
    await syncStateDocToFirestore("mandate", loadMandate());
  }

  if (typeof remote.pastPostsRaw === "string") {
    localStorage.setItem(KEYS.PAST_POSTS, remote.pastPostsRaw);
  } else if (loadPastPostsRaw()) {
    await syncStateDocToFirestore("past_posts", { raw: loadPastPostsRaw() });
  }

  if (remote.voiceProfile) {
    localStorage.setItem(KEYS.VOICE_PROFILE, JSON.stringify(remote.voiceProfile));
  }
  if (remote.morningBrief) {
    localStorage.setItem(
      KEYS.MORNING_BRIEF,
      JSON.stringify(remote.morningBrief)
    );
  }
  if (remote.afterReport) {
    localStorage.setItem(KEYS.AFTER_REPORT, JSON.stringify(remote.afterReport));
  }
  if (remote.drafts.length > 0) {
    localStorage.setItem(KEYS.DRAFTS, JSON.stringify(remote.drafts));
  }
  if (remote.auditLogs.length > 0) {
    localStorage.setItem(KEYS.AUDIT_LOG, JSON.stringify(remote.auditLogs));
  }

  // Merge onboarding/remote chat messages cleanly
  if (remote.chatMessages && remote.chatMessages.length > 0) {
    localStorage.setItem(
      KEYS.CHAT_MESSAGES,
      JSON.stringify(remote.chatMessages)
    );
  } else if (loadChatMessages().length > 0) {
    await syncStateDocToFirestore("chat_session", {
      messages: loadChatMessages(),
    });
  }

  if (remote.userMemory) {
    localStorage.setItem(KEYS.USER_MEMORY, JSON.stringify(remote.userMemory));
  } else if (loadUserMemory().learnedFactsCount > 0) {
    await syncStateDocToFirestore("user_memory", loadUserMemory());
  }

  emitStateUpdate();
}
