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

  // Merge consecutive same-role plain text turns so Gemini receives strictly alternating turns
  const normalized: GeminiContent[] = [];
  for (const item of sliced) {
    const prev = normalized[normalized.length - 1];
    const hasStructPart = item.parts.some(
      (p) => "functionCall" in p || "functionResponse" in p
    );
    const prevHasStructPart = prev?.parts.some(
      (p) => "functionCall" in p || "functionResponse" in p
    );
    if (prev && prev.role === item.role && !hasStructPart && !prevHasStructPart) {
      prev.parts = [...prev.parts, ...item.parts];
    } else {
      normalized.push({ role: item.role, parts: [...item.parts] });
    }
  }
  const sanitized = normalized;
  if (sanitized.length === 0) {
    const lastUser = [...nonEmpty].reverse().find((c) => c.role === "user");
    return lastUser ? [lastUser] : [];
  }
  return sanitized;
}

async function runSingleStreamPass(
  contents: GeminiContent[],
  onTextDelta: (delta: string) => void,
  options?: { systemInstruction?: string; useTools?: boolean }
): Promise<StreamPassResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65_000);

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
      throw new Error(errText || `Gemini API request failed (${res.status})`);
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      throw new Error(
        "Gemini API endpoint did not return an event stream. Make sure server routes (/functions/api) and GEMINI_API_KEY are deployed."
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
          ? parsed.message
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
        updatedHistory: workingHistory.slice(-30),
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
    updatedHistory: workingHistory.slice(-30),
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
1. Learn whether they primarily trade Meme Coins, Perpetuals (Futures), Spot, or All Markets so you can tailor their entire desk.
2. Learn who they are, their crypto trading experience, what they like/dislike, how they prefer to talk, and their risk rules.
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
