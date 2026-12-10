import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import {
  OperationType,
  db,
  handleFirestoreError,
  withFirestoreRetry,
} from "../lib/firebase";
import type {
  AfterReportData,
  AuditLogEntry,
  ChatMessage,
  DraftedPost,
  HenzyUserMemory,
  MandateRules,
  MorningBriefData,
  OnboardingProfile,
  PaperPortfolio,
  PaperTrade,
  UserProfileRecord,
  VoiceProfile,
} from "../types/henzy";

export type StateKind =
  | "portfolio"
  | "mandate"
  | "past_posts"
  | "voice_profile"
  | "morning_brief"
  | "after_report"
  | "chat_session"
  | "user_memory";

let activeUserId: string | null = null;
let parentProfileVerified = false;
const knownExistingStateDocs = new Set<string>();

export function setFirestoreActiveUser(uid: string | null) {
  activeUserId = uid;
  if (!uid) {
    parentProfileVerified = false;
    knownExistingStateDocs.clear();
  }
}

export function getFirestoreActiveUser(): string | null {
  return activeUserId;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function sanitizeMap(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(JSON.stringify(value ?? {}));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return {};
  }
}

const inFlightProfileEnsures = new Map<string, Promise<UserProfileRecord>>();

export async function ensureUserProfile(params: {
  uid: string;
  email: string;
  onboarding?: OnboardingProfile;
}): Promise<UserProfileRecord> {
  const existingPromise = inFlightProfileEnsures.get(params.uid);
  if (existingPromise) {
    return existingPromise;
  }
  const task = runEnsureUserProfile(params).finally(() => {
    inFlightProfileEnsures.delete(params.uid);
  });
  inFlightProfileEnsures.set(params.uid, task);
  return task;
}

async function runEnsureUserProfile(params: {
  uid: string;
  email: string;
  onboarding?: OnboardingProfile;
}): Promise<UserProfileRecord> {
  const { uid, email, onboarding } = params;
  const userPath = `users/${uid}`;
  const ref = doc(db, "users", uid);

  try {
    const snap = await withFirestoreRetry(() => getDoc(ref));
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        email: email.slice(0, 256),
        walletVerified: Boolean(onboarding?.walletVerified),
        onboardingMessagesUsed: Math.max(
          0,
          Math.min(100, Number(onboarding?.messagesUsed ?? 0))
        ),
        onboardingCompleted: Boolean(onboarding?.completed),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (onboarding?.walletAddress) {
        payload.walletAddress = onboarding.walletAddress.slice(0, 64);
      }
      if (onboarding?.tradingGoal) {
        payload.tradingGoal = onboarding.tradingGoal.slice(0, 1000);
      }
      if (onboarding?.contentGoal) {
        payload.contentGoal = onboarding.contentGoal.slice(0, 1000);
      }
      if (onboarding?.riskStyle) {
        payload.riskStyle = onboarding.riskStyle.slice(0, 200);
      }
      if (onboarding?.tradingFocus) {
        payload.tradingFocus = onboarding.tradingFocus;
      }
      if (Array.isArray(onboarding?.contentFormats) && onboarding.contentFormats.length > 0) {
        payload.contentFormats = onboarding.contentFormats.slice(0, 8).map((v) => String(v).slice(0, 40));
      }
      if (Array.isArray(onboarding?.contentAngles) && onboarding.contentAngles.length > 0) {
        payload.contentAngles = onboarding.contentAngles.slice(0, 10).map((v) => String(v).slice(0, 80));
      }

      await withFirestoreRetry(() => setDoc(ref, payload));
      parentProfileVerified = true;
      return {
        uid,
        email,
        walletAddress: onboarding?.walletAddress,
        walletVerified: Boolean(onboarding?.walletVerified),
        tradingGoal: onboarding?.tradingGoal,
        contentGoal: onboarding?.contentGoal,
        riskStyle: onboarding?.riskStyle,
        tradingFocus: onboarding?.tradingFocus,
        contentFormats: onboarding?.contentFormats,
        contentAngles: onboarding?.contentAngles,
        onboardingMessagesUsed: Number(onboarding?.messagesUsed ?? 0),
        onboardingCompleted: Boolean(onboarding?.completed),
      };
    }

    const existing = snap.data() as Record<string, unknown>;
    parentProfileVerified = true;

    const patch: Record<string, unknown> = {
      email: email.slice(0, 256),
      updatedAt: serverTimestamp(),
    };

    if (onboarding?.walletAddress) {
      patch.walletAddress = onboarding.walletAddress.slice(0, 64);
    }
    if (onboarding?.walletVerified) {
      patch.walletVerified = true;
    }
    if (onboarding?.tradingGoal && !existing.tradingGoal) {
      patch.tradingGoal = onboarding.tradingGoal.slice(0, 1000);
    }
    if (onboarding?.contentGoal && !existing.contentGoal) {
      patch.contentGoal = onboarding.contentGoal.slice(0, 1000);
    }
    if (onboarding?.riskStyle && !existing.riskStyle) {
      patch.riskStyle = onboarding.riskStyle.slice(0, 200);
    }
    if (onboarding?.tradingFocus) {
      patch.tradingFocus = onboarding.tradingFocus;
    }
    if (Array.isArray(onboarding?.contentFormats) && onboarding.contentFormats.length > 0) {
      patch.contentFormats = onboarding.contentFormats.slice(0, 8).map((v) => String(v).slice(0, 40));
    }
    if (Array.isArray(onboarding?.contentAngles) && onboarding.contentAngles.length > 0) {
      patch.contentAngles = onboarding.contentAngles.slice(0, 10).map((v) => String(v).slice(0, 80));
    }
    if (onboarding?.completed && !existing.onboardingCompleted) {
      patch.onboardingCompleted = true;
    }
    if (
      typeof onboarding?.messagesUsed === "number" &&
      onboarding.messagesUsed > Number(existing.onboardingMessagesUsed ?? 0)
    ) {
      patch.onboardingMessagesUsed = Math.min(100, onboarding.messagesUsed);
    }

    await withFirestoreRetry(() => updateDoc(ref, patch));

    return {
      uid,
      email: String(existing.email || email),
      walletAddress: (patch.walletAddress ?? existing.walletAddress) as
        | string
        | undefined,
      walletVerified: Boolean(patch.walletVerified ?? existing.walletVerified),
      tradingGoal: (patch.tradingGoal ?? existing.tradingGoal) as
        | string
        | undefined,
      contentGoal: (patch.contentGoal ?? existing.contentGoal) as
        | string
        | undefined,
      riskStyle: (patch.riskStyle ?? existing.riskStyle) as string | undefined,
      tradingFocus: (patch.tradingFocus ?? existing.tradingFocus) as
        | UserProfileRecord["tradingFocus"]
        | undefined,
      contentFormats: (patch.contentFormats ?? existing.contentFormats) as
        | UserProfileRecord["contentFormats"]
        | undefined,
      contentAngles: (patch.contentAngles ?? existing.contentAngles) as
        | string[]
        | undefined,
      onboardingMessagesUsed: Number(
        patch.onboardingMessagesUsed ?? existing.onboardingMessagesUsed ?? 0
      ),
      onboardingCompleted: Boolean(
        patch.onboardingCompleted ?? existing.onboardingCompleted
      ),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function updateUserWalletVerification(
  uid: string,
  walletAddress: string,
  walletVerified: boolean
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await withFirestoreRetry(() =>
      updateDoc(doc(db, "users", uid), {
        walletAddress: walletAddress.slice(0, 64),
        walletVerified,
        onboardingCompleted: true,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncStateDocToFirestore(
  kind: StateKind,
  rawPayload: unknown
): Promise<void> {
  const uid = activeUserId;
  if (!uid || !parentProfileVerified) return;
  const docId = sanitizeId(kind);
  const path = `users/${uid}/state/${docId}`;
  const ref = doc(db, "users", uid, "state", docId);
  const payload = sanitizeMap(rawPayload);

  try {
    const cacheKey = `${uid}:${docId}`;
    if (!knownExistingStateDocs.has(cacheKey)) {
      const snap = await withFirestoreRetry(() => getDoc(ref));
      if (snap.exists()) {
        knownExistingStateDocs.add(cacheKey);
      }
    }

    if (knownExistingStateDocs.has(cacheKey)) {
      await withFirestoreRetry(() =>
        updateDoc(ref, {
          payload,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await withFirestoreRetry(() =>
        setDoc(ref, {
          uid,
          kind,
          payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      knownExistingStateDocs.add(cacheKey);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncTradeToFirestore(trade: PaperTrade): Promise<void> {
  const uid = activeUserId;
  if (!uid || !parentProfileVerified) return;
  const tradeId = sanitizeId(trade.id);
  const path = `users/${uid}/trades/${tradeId}`;
  const ref = doc(db, "users", uid, "trades", tradeId);

  const payload: Record<string, unknown> = {
    uid,
    tradeId,
    venue: trade.venue ?? "coingecko_paper",
    coinId: String(trade.coin_id || "unknown").slice(0, 128),
    symbol: String(trade.symbol || "UNK").slice(0, 32),
    side: trade.side === "sell" ? "sell" : "buy",
    amountUsd: Math.max(0.01, Number(trade.amount_usd || 0.01)),
    spotPrice: Math.max(0.00000001, Number(trade.spot_price || 0.00000001)),
    execPrice: Math.max(0.00000001, Number(trade.exec_price || 0.00000001)),
    feeUsd: Math.max(0, Number(trade.fee_usd || 0)),
    slippagePct: Math.max(0, Number(trade.slippage_pct || 0)),
    qty: Math.max(0.00000001, Number(trade.qty || 0.00000001)),
    timestampIso: String(trade.timestamp || new Date().toISOString()).slice(
      0,
      64
    ),
    createdAt: serverTimestamp(),
  };

  if (
    trade.direction === "long" ||
    trade.direction === "short"
  ) {
    payload.direction = trade.direction;
  }
  if (typeof trade.leverage === "number" && trade.leverage >= 1) {
    payload.leverage = Math.min(50, trade.leverage);
  }
  if (typeof trade.margin_usd === "number" && trade.margin_usd > 0) {
    payload.marginUsd = trade.margin_usd;
  }
  if (
    typeof trade.liquidation_price === "number" &&
    trade.liquidation_price >= 0
  ) {
    payload.liquidationPrice = trade.liquidation_price;
  }
  if (
    typeof trade.realized_pnl_usd === "number" &&
    Number.isFinite(trade.realized_pnl_usd)
  ) {
    payload.realizedPnlUsd = trade.realized_pnl_usd;
  }

  try {
    await withFirestoreRetry(() => setDoc(ref, payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function syncDraftToFirestore(draft: DraftedPost): Promise<void> {
  const uid = activeUserId;
  if (!uid || !parentProfileVerified) return;
  const draftId = sanitizeId(draft.id);
  const path = `users/${uid}/drafts/${draftId}`;
  const ref = doc(db, "users", uid, "drafts", draftId);

  const voiceNotes = (draft.voice_notes || [])
    .slice(0, 5)
    .map((v) => String(v).slice(0, 200));

  try {
    await withFirestoreRetry(() =>
      setDoc(ref, {
        uid,
        draftId,
        source: String(draft.source || "reflection").slice(0, 64),
        format: String(draft.format || "tweet").slice(0, 64),
        topic: String(draft.topic || "discipline").slice(0, 240),
        draft: String(draft.draft || "Draft").slice(0, 4000),
        voiceNotes,
        studiedPostsCount: Math.max(
          0,
          Math.min(100, Number(draft.studied_posts_count || 0))
        ),
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function syncAuditLogToFirestore(
  entry: AuditLogEntry
): Promise<void> {
  const uid = activeUserId;
  if (!uid || !parentProfileVerified) return;
  const logId = sanitizeId(entry.id);
  const path = `users/${uid}/audit_logs/${logId}`;
  const ref = doc(db, "users", uid, "audit_logs", logId);

  try {
    await withFirestoreRetry(() =>
      setDoc(ref, {
        uid,
        logId,
        toolName: String(entry.tool_name || "tool").slice(0, 128),
        dataSource: String(entry.data_source || "local").slice(0, 128),
        mandateStatus:
          entry.mandate_status === "PASS" || entry.mandate_status === "VIOLATION"
            ? entry.mandate_status
            : "N/A",
        outputSummary: String(entry.output_summary || "").slice(0, 1000),
        durationMs: Math.max(0, Number(entry.duration_ms || 0)),
        timestampIso: String(entry.timestamp || new Date().toISOString()).slice(
          0,
          64
        ),
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface HydratedFirestoreWorkspace {
  portfolio?: PaperPortfolio;
  mandate?: MandateRules;
  pastPostsRaw?: string;
  voiceProfile?: VoiceProfile | null;
  morningBrief?: MorningBriefData | null;
  afterReport?: AfterReportData | null;
  chatMessages?: ChatMessage[];
  userMemory?: HenzyUserMemory | null;
  trades: PaperTrade[];
  drafts: DraftedPost[];
  auditLogs: AuditLogEntry[];
}

export async function hydrateWorkspaceFromFirestore(
  uid: string
): Promise<HydratedFirestoreWorkspace> {
  const result: HydratedFirestoreWorkspace = {
    trades: [],
    drafts: [],
    auditLogs: [],
  };

  try {
    const stateSnap = await withFirestoreRetry(() =>
      getDocs(query(collection(db, "users", uid, "state"), limit(20)))
    );
    stateSnap.forEach((docSnap) => {
      const data = docSnap.data() as { kind?: StateKind; payload?: unknown };
      const cacheKey = `${uid}:${docSnap.id}`;
      knownExistingStateDocs.add(cacheKey);

      if (data.kind === "portfolio" && data.payload) {
        result.portfolio = data.payload as PaperPortfolio;
      } else if (data.kind === "mandate" && data.payload) {
        result.mandate = data.payload as MandateRules;
      } else if (
        data.kind === "past_posts" &&
        data.payload &&
        typeof (data.payload as { raw?: unknown }).raw === "string"
      ) {
        result.pastPostsRaw = (data.payload as { raw: string }).raw;
      } else if (data.kind === "voice_profile") {
        result.voiceProfile = (data.payload ?? null) as VoiceProfile | null;
      } else if (data.kind === "morning_brief") {
        result.morningBrief = (data.payload ?? null) as MorningBriefData | null;
      } else if (data.kind === "after_report") {
        result.afterReport = (data.payload ?? null) as AfterReportData | null;
      } else if (
        data.kind === "chat_session" &&
        data.payload &&
        Array.isArray((data.payload as { messages?: unknown }).messages)
      ) {
        result.chatMessages = (data.payload as { messages: ChatMessage[] }).messages;
      } else if (data.kind === "user_memory" && data.payload) {
        result.userMemory = data.payload as HenzyUserMemory;
      }
    });

    const [tradesSnap, draftsSnap, auditSnap] = await withFirestoreRetry(() =>
      Promise.all([
        getDocs(
          query(
            collection(db, "users", uid, "trades"),
            orderBy("createdAt", "desc"),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, "users", uid, "drafts"),
            orderBy("createdAt", "desc"),
            limit(25)
          )
        ),
        getDocs(
          query(
            collection(db, "users", uid, "audit_logs"),
            orderBy("createdAt", "desc"),
            limit(50)
          )
        ),
      ])
    );

    tradesSnap.forEach((d) => {
      const row = d.data() as Record<string, unknown>;
      result.trades.push({
        id: String(row.tradeId || d.id),
        timestamp: String(row.timestampIso || new Date().toISOString()),
        venue: row.venue as PaperTrade["venue"],
        direction:
          row.direction === "long" || row.direction === "short"
            ? row.direction
            : undefined,
        leverage: typeof row.leverage === "number" ? row.leverage : undefined,
        margin_usd: typeof row.marginUsd === "number" ? row.marginUsd : undefined,
        liquidation_price:
          typeof row.liquidationPrice === "number"
            ? row.liquidationPrice
            : undefined,
        coin_id: String(row.coinId || ""),
        symbol: String(row.symbol || ""),
        side: row.side === "sell" ? "sell" : "buy",
        amount_usd: Number(row.amountUsd || 0),
        spot_price: Number(row.spotPrice || 0),
        exec_price: Number(row.execPrice || 0),
        fee_usd: Number(row.feeUsd || 0),
        slippage_pct: Number(row.slippagePct || 0),
        qty: Number(row.qty || 0),
        realized_pnl_usd:
          typeof row.realizedPnlUsd === "number"
            ? row.realizedPnlUsd
            : undefined,
      });
    });

    draftsSnap.forEach((d) => {
      const row = d.data() as Record<string, unknown>;
      result.drafts.push({
        id: String(row.draftId || d.id),
        created_at: new Date().toISOString(),
        source: String(row.source || "reflection"),
        format: String(row.format || "tweet"),
        topic: String(row.topic || ""),
        draft: String(row.draft || ""),
        voice_notes: Array.isArray(row.voiceNotes)
          ? row.voiceNotes.map(String)
          : [],
        studied_posts_count: Number(row.studiedPostsCount || 0),
      });
    });

    auditSnap.forEach((d) => {
      const row = d.data() as Record<string, unknown>;
      result.auditLogs.push({
        id: String(row.logId || d.id),
        timestamp: String(row.timestampIso || new Date().toISOString()),
        tool_name: String(row.toolName || ""),
        input: {},
        output_summary: String(row.outputSummary || ""),
        output: {},
        data_source: String(row.dataSource || ""),
        mandate_status: row.mandateStatus as AuditLogEntry["mandate_status"],
        duration_ms: Number(row.durationMs || 0),
      });
    });

    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}`);
  }
}
