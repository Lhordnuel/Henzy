import type {
  AfterReportData,
  AuditLogEntry,
  ChatMessage,
  DraftedPost,
  MandateRules,
  MorningBriefData,
  PaperPortfolio,
  VoiceProfile,
} from "../types/henzy";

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
  whitelist: ["bitcoin", "ethereum", "solana", "usd-coin", "jupiter-exchange-solana"],
  max_trades_per_day: 3,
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

export function loadPortfolio(): PaperPortfolio {
  return readJson<PaperPortfolio>(KEYS.PORTFOLIO, DEFAULT_PORTFOLIO);
}

export function savePortfolio(portfolio: PaperPortfolio) {
  writeJson(KEYS.PORTFOLIO, portfolio);
}

export function resetPortfolio(): PaperPortfolio {
  const fresh: PaperPortfolio = {
    cash: 10000,
    initial_cash: 10000,
    positions: [],
    trades: [],
  };
  writeJson(KEYS.PORTFOLIO, fresh);
  return fresh;
}

export function loadMandate(): MandateRules {
  return readJson<MandateRules>(KEYS.MANDATE, DEFAULT_MANDATE);
}

export function saveMandate(rules: MandateRules) {
  writeJson(KEYS.MANDATE, rules);
}

export function loadPastPostsRaw(): string {
  try {
    return localStorage.getItem(KEYS.PAST_POSTS) ?? "";
  } catch {
    return "";
  }
}

export function savePastPostsRaw(raw: string) {
  localStorage.setItem(KEYS.PAST_POSTS, raw);
  emitStateUpdate();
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
}

export function loadDrafts(): DraftedPost[] {
  return readJson<DraftedPost[]>(KEYS.DRAFTS, []);
}

export function saveDraft(draft: DraftedPost) {
  const existing = loadDrafts();
  writeJson(KEYS.DRAFTS, [draft, ...existing].slice(0, 25));
}

export function loadMorningBrief(): MorningBriefData | null {
  return readJson<MorningBriefData | null>(KEYS.MORNING_BRIEF, null);
}

export function saveMorningBrief(brief: MorningBriefData) {
  writeJson(KEYS.MORNING_BRIEF, brief);
}

export function loadAfterReport(): AfterReportData | null {
  return readJson<AfterReportData | null>(KEYS.AFTER_REPORT, null);
}

export function saveAfterReport(report: AfterReportData) {
  writeJson(KEYS.AFTER_REPORT, report);
}

export function loadAuditLog(): AuditLogEntry[] {
  return readJson<AuditLogEntry[]>(KEYS.AUDIT_LOG, []);
}

export function appendAuditLog(entry: AuditLogEntry) {
  const existing = loadAuditLog();
  writeJson(KEYS.AUDIT_LOG, [entry, ...existing].slice(0, 150));
}

export function clearAuditLog() {
  writeJson(KEYS.AUDIT_LOG, []);
}

export function loadChatMessages(): ChatMessage[] {
  return readJson<ChatMessage[]>(KEYS.CHAT_MESSAGES, []);
}

export function saveChatMessages(messages: ChatMessage[]) {
  writeJson(KEYS.CHAT_MESSAGES, messages.slice(-60));
}
