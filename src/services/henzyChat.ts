import {
  HENZY_TOOLS,
  buildHenzySystemInstruction,
  executeToolCall,
  getToolStatusLabel,
} from "./henzyTools";
import { loadOnboarding, loadUserMemory } from "./storage";

export interface GeminiContent {
  role: "user" | "model";
  parts: Array<Record<string, unknown>>;
}

interface StreamTurnCallbacks {
  onTextChunk: (delta: string) => void;
  onToolStatus: (status: string | null) => void;
  onToolCalled: (toolName: string) => void;
}

interface StreamPassResult {
  text: string;
  functionCalls: Array<{
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  }>;
  modelContent: GeminiContent | null;
}

function sanitizeContentsForGemini(
  contents: GeminiContent[]
): GeminiContent[] {
  const nonEmpty = contents
    .map((c) => ({
      role: c.role,
      parts: Array.isArray(c.parts)
        ? c.parts.filter((p) => {
            if (!p || typeof p !== "object") return false;
            if (typeof p.text === "string") return p.text.trim().length > 0;
            return Object.keys(p).length > 0;
          })
        : [],
    }))
    .filter((c) => c.parts.length > 0);

  if (nonEmpty.length === 0) return [];

  // Ensure conversation starts cleanly with a user turn (fold leading model proactive text into first user turn if present)
  let leadingModelNotes: string[] = [];
  let startIdx = 0;
  while (
    startIdx < nonEmpty.length &&
    nonEmpty[startIdx].role === "model"
  ) {
    const textParts = nonEmpty[startIdx].parts
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n");
    if (textParts) leadingModelNotes.push(textParts);
    startIdx++;
  }

  const sliced = nonEmpty.slice(startIdx);
  if (sliced.length === 0) return [];

  if (leadingModelNotes.length > 0 && sliced[0].role === "user") {
    const firstPartText =
      typeof sliced[0].parts[0]?.text === "string"
        ? sliced[0].parts[0].text
        : "";
    if (firstPartText) {
      sliced[0] = {
        role: "user",
        parts: [
          {
            text: `[Context — your earlier proactive note:\n${leadingModelNotes.join("\n---\n").slice(0, 800)}]\n\nUser message: ${firstPartText}`,
          },
          ...sliced[0].parts.slice(1),
        ],
      };
    }
  }

  // Merge consecutive same-role plain text turns so Gemini receives strictly alternating turns,
  // and ensure functionCall / functionResponse turns are strictly paired so Gemini never 400s.
  const normalized: GeminiContent[] = [];
  for (const item of sliced) {
    const prev = normalized[normalized.length - 1];
    const hasFunctionCall = item.parts.some((p) => "functionCall" in p);
    const hasFunctionResponse = item.parts.some((p) => "functionResponse" in p);
    const hasStructPart = hasFunctionCall || hasFunctionResponse;
    const prevHasFunctionCall = Boolean(
      prev?.parts.some((p) => "functionCall" in p)
    );
    const prevHasStructPart = Boolean(
      prev?.parts.some((p) => "functionCall" in p || "functionResponse" in p)
    );

    // Drop orphaned functionResponse if not immediately preceded by model functionCall
    if (hasFunctionResponse && (!prev || prev.role !== "model" || !prevHasFunctionCall)) {
      continue;
    }

    if (prev && prev.role === item.role && !hasStructPart && !prevHasStructPart) {
      prev.parts = [...prev.parts, ...item.parts];
    } else {
      normalized.push({ role: item.role, parts: [...item.parts] });
    }
  }

  // Drop any trailing/unpaired model functionCall turn that lacks a following user functionResponse
  const paired: GeminiContent[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const curr = normalized[i];
    const hasFc = curr.role === "model" && curr.parts.some((p) => "functionCall" in p);
    if (hasFc) {
      const next = normalized[i + 1];
      const nextHasFr =
        next?.role === "user" && next.parts.some((p) => "functionResponse" in p);
      if (!nextHasFr) continue;
    }
    paired.push(curr);
  }

  const sanitized = paired;
  if (sanitized.length === 0) {
    const lastUser = [...nonEmpty]
      .reverse()
      .find(
        (c) =>
          c.role === "user" && !c.parts.some((p) => "functionResponse" in p)
      );
    return lastUser ? [lastUser] : [];
  }
  return sanitized;
}

function sliceHistorySafely(
  history: GeminiContent[],
  maxItems = 30
): GeminiContent[] {
  if (history.length <= maxItems) return history;
  let start = history.length - maxItems;
  while (start < history.length) {
    const item = history[start];
    const isPlainUser =
      item.role === "user" &&
      !item.parts.some((p) => "functionResponse" in p);
    if (isPlainUser) break;
    start++;
  }
  return start < history.length ? history.slice(start) : history.slice(-1);
}

function dedupeErrorText(raw: string): string {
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
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const part of parts) {
      if (!seen.has(part)) {
        seen.add(part);
        unique.push(part);
      }
    }
    return unique.join(" ");
  }
  return trimmed;
}

function extractReadableError(raw: string, status: number): string {
  const trimmed = raw.trim();
  if (!trimmed) return `Gemini API request failed (${status}).`;
  if (trimmed.startsWith("<")) {
    return `Server returned HTML instead of API stream (${status}). Ensure Cloudflare Worker backend is deployed.`;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return dedupeErrorText(parsed.error.trim());
    }
    if (
      parsed.error &&
      typeof parsed.error === "object" &&
      typeof parsed.error.message === "string"
    ) {
      return dedupeErrorText(parsed.error.message.trim());
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return dedupeErrorText(parsed.message.trim());
    }
  } catch {
    // not JSON
  }
  return dedupeErrorText(trimmed.slice(0, 300));
}

async function runSingleStreamPass(
  contents: GeminiContent[],
  onTextDelta: (delta: string) => void,
  options?: { systemInstruction?: string; useTools?: boolean }
): Promise<StreamPassResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75_000);

  try {
    const res = await fetch("/api/gemini/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: sanitizeContentsForGemini(contents),
        systemInstruction:
          options?.systemInstruction ?? buildHenzySystemInstruction(),
        tools: options?.useTools === false ? undefined : HENZY_TOOLS,
      }),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => "");
      if (res.status === 405) {
        const healthRes = await fetch("/api/health").catch(() => null);
        const healthCt = healthRes?.headers.get("content-type") || "";
        if (!healthRes || !healthRes.ok || !healthCt.includes("application/json")) {
          throw new Error(
            "API endpoint returned 405 (Method Not Allowed) because this deployment is serving static files only without the Cloudflare Worker backend. Redeploy with wrangler.jsonc (main: ./src/worker.ts) and add GEMINI_API_KEY under Settings → Variables and Secrets."
          );
        }
      }
      throw new Error(extractReadableError(errText, res.status));
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      const health = await fetch("/api/health")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as { hasGeminiKey?: boolean } | null;
      if (!health) {
        throw new Error(
          "API routes (/api/gemini/stream) are not reachable on this deployment. Check that src/worker.ts is deployed via wrangler.jsonc."
        );
      }
      if (health.hasGeminiKey === false) {
        throw new Error(
          "GEMINI_API_KEY is missing on the server. Add GEMINI_API_KEY in Cloudflare → Settings → Variables and Secrets (or via `npx wrangler secret put GEMINI_API_KEY`) and redeploy."
        );
      }
      throw new Error(
        "Gemini API endpoint did not return an event stream. Check server route deployment."
      );
    }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulatedText = "";
  let functionCalls: StreamPassResult["functionCalls"] = [];
  let modelContent: GeminiContent | null = null;

  const processEventBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventName === "chunk" && typeof parsed.text === "string") {
      accumulatedText += parsed.text;
      onTextDelta(parsed.text);
    } else if (eventName === "functionCalls") {
      if (Array.isArray(parsed.functionCalls)) {
        functionCalls =
          parsed.functionCalls as StreamPassResult["functionCalls"];
      }
      if (parsed.modelContent && typeof parsed.modelContent === "object") {
        modelContent = parsed.modelContent as GeminiContent;
      }
    } else if (eventName === "error") {
      throw new Error(
        typeof parsed.message === "string"
          ? dedupeErrorText(parsed.message)
          : "Gemini streaming error"
      );
    }
  };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

      let sepIdx = buffer.indexOf("\n\n");
      while (sepIdx !== -1) {
        const block = buffer.slice(0, sepIdx).trim();
        buffer = buffer.slice(sepIdx + 2);
        if (block.length > 0) {
          processEventBlock(block);
        }
        sepIdx = buffer.indexOf("\n\n");
      }
    }

    if (buffer.trim().length > 0) {
      processEventBlock(buffer.trim());
    }

    return {
      text: accumulatedText,
      functionCalls,
      modelContent,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Henzy timed out waiting for a response. Please try again.");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendHenzyMessage(
  history: GeminiContent[],
  userMessage: string,
  callbacks: StreamTurnCallbacks
): Promise<{
  finalText: string;
  updatedHistory: GeminiContent[];
  toolsInvoked: string[];
}> {
  const workingHistory: GeminiContent[] = [
    ...history,
    {
      role: "user",
      parts: [{ text: userMessage }],
    },
  ];

  const toolsInvoked: string[] = [];
  let combinedText = "";
  const MAX_TOOL_HOPS = 6;

  for (let hop = 0; hop < MAX_TOOL_HOPS; hop++) {
    const pass = await runSingleStreamPass(workingHistory, (delta) => {
      combinedText += delta;
      callbacks.onTextChunk(delta);
    });

    if (pass.functionCalls.length === 0) {
      if (pass.text.trim().length > 0) {
        workingHistory.push({
          role: "model",
          parts: [{ text: pass.text }],
        });
      }
      callbacks.onToolStatus(null);
      return {
        finalText: combinedText.trim(),
        updatedHistory: sliceHistorySafely(workingHistory, 30),
        toolsInvoked,
      };
    }

    if (pass.modelContent) {
      workingHistory.push(pass.modelContent);
    } else {
      workingHistory.push({
        role: "model",
        parts: pass.functionCalls.map((fc) => ({ functionCall: fc })),
      });
    }

    const responseParts: Array<Record<string, unknown>> = [];
    for (const fc of pass.functionCalls) {
      toolsInvoked.push(fc.name);
      callbacks.onToolCalled(fc.name);
      callbacks.onToolStatus(getToolStatusLabel(fc.name));

      const toolResult = await executeToolCall(fc.name, fc.args ?? {});
      responseParts.push({
        functionResponse: {
          ...(fc.id ? { id: fc.id } : {}),
          name: fc.name,
          response: { result: toolResult },
        },
      });
    }

    workingHistory.push({
      role: "user",
      parts: responseParts,
    });
  }

  callbacks.onToolStatus(null);
  return {
    finalText:
      combinedText.trim() ||
      "Reached tool execution limit for this turn. Please refine your request.",
    updatedHistory: sliceHistorySafely(workingHistory, 30),
    toolsInvoked,
  };
}

export async function sendOnboardingTurn(
  history: GeminiContent[],
  userMessage: string,
  messagesUsedAfterTurn: number,
  onTextChunk: (delta: string) => void
): Promise<{
  finalText: string;
  updatedHistory: GeminiContent[];
}> {
  const remaining = Math.max(0, 20 - messagesUsedAfterTurn);
  const mem = loadUserMemory();
  const onboarding = loadOnboarding();
  const memoryLines: string[] = [];
  if (onboarding.tradingFocus)
    memoryLines.push(`Selected trading focus: ${onboarding.tradingFocus}`);
  if (onboarding.contentFormats.length > 0)
    memoryLines.push(`Content formats: ${onboarding.contentFormats.join(", ")}`);
  if (onboarding.contentAngles.length > 0)
    memoryLines.push(`Content angles: ${onboarding.contentAngles.join("; ")}`);
  if (mem.preferredName) memoryLines.push(`Name: ${mem.preferredName}`);
  if (mem.tradingBackground)
    memoryLines.push(`Trading background: ${mem.tradingBackground}`);
  if (mem.communicationStyle)
    memoryLines.push(`Preferred tone: ${mem.communicationStyle}`);
  if (mem.likesAndPreferences.length > 0)
    memoryLines.push(`Likes: ${mem.likesAndPreferences.join("; ")}`);
  if (mem.dislikesOrAvoid.length > 0)
    memoryLines.push(`Dislikes: ${mem.dislikesOrAvoid.join("; ")}`);
  if (mem.memorableExperiences.length > 0)
    memoryLines.push(`Experiences: ${mem.memorableExperiences.join("; ")}`);

  const onboardingInstruction = `You are Henzy — a crisp, disciplined crypto trading coach and voice-matched content engine.
You are currently in the 20-message onboarding discovery session with a new user BEFORE they connect their Solana wallet and unlock the full workspace.
Your job in this conversation:
1. Learn whether they primarily focus on Solana Memes & New Launches, Solana Core Spot DEX, or Full Solana DEX so you can tailor their rug scanner, wallet audits, and paper swap sizing.
2. Learn who they are, their Solana DEX trading experience (including rug scars or sizing lessons), what they like/dislike, and their risk mandate rules.
3. Learn what type of content they create (X posts, threads, short video scripts, YouTube scripts, newsletter, alpha calls) and their signature content angles so you can help draft posts & scripts in their voice.
4. Adapt your tone immediately to match what you've already learned about them. Give sharp, grounded coaching perspective tailored to them — never generic hype, never promise returns, never fabricate live prices.
5. Keep replies tight (3–6 short lines max). Ask 1 focused follow-up question at a time.
6. Remaining onboarding messages after this turn: ${remaining} of 20.
${memoryLines.length > 0 ? `\nALREADY LEARNED ABOUT THIS USER:\n${memoryLines.join("\n")}` : ""}
${
  remaining <= 3 && remaining > 0
    ? "Gently remind them they have a few onboarding messages left before connecting their Solana wallet and signing in to unlock their tailored trading desk and Morning Briefs."
    : remaining === 0
      ? "This is their 20th onboarding message! Summarize their market focus, trading rules, and content angles concisely in 3 bullets and prompt them to finish signing in below to unlock the full Henzy workspace."
      : ""
}`;

  const workingHistory: GeminiContent[] = [
    ...history,
    { role: "user", parts: [{ text: userMessage }] },
  ];

  const pass = await runSingleStreamPass(workingHistory, onTextChunk, {
    systemInstruction: onboardingInstruction,
    useTools: false,
  });

  if (pass.text.trim().length > 0) {
    workingHistory.push({ role: "model", parts: [{ text: pass.text }] });
  }

  return {
    finalText: pass.text.trim(),
    updatedHistory: workingHistory.slice(-40),
  };
}
