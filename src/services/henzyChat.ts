import {
  HENZY_TOOLS,
  buildHenzySystemInstruction,
  executeToolCall,
  getToolStatusLabel,
} from "./henzyTools";
import { loadUserMemory } from "./storage";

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

async function runSingleStreamPass(
  contents: GeminiContent[],
  onTextDelta: (delta: string) => void,
  options?: { systemInstruction?: string; useTools?: boolean }
): Promise<StreamPassResult> {
  const res = await fetch("/api/gemini/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents,
      systemInstruction:
        options?.systemInstruction ?? buildHenzySystemInstruction(),
      tools: options?.useTools === false ? undefined : HENZY_TOOLS,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Gemini API request failed (${res.status})`);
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
    buffer += decoder.decode(value, { stream: true });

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
          id: fc.id,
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
  const memoryLines: string[] = [];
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
1. Learn who they are, their crypto/Solana trading experience, what they like/dislike, how they prefer to talk, what they plan to achieve with disciplined paper trading (risk limits, assets, meme coin research), and what they plan to achieve with content creation (X/Twitter voice, consistency).
2. Adapt your tone immediately to match what you've already learned about them. Give sharp, grounded coaching perspective tailored to them — never generic hype, never promise returns, never fabricate live prices.
3. Keep replies tight (3–6 short lines max). Ask 1 focused follow-up question at a time.
4. Remaining onboarding messages after this turn: ${remaining} of 20.
${memoryLines.length > 0 ? `\nALREADY LEARNED ABOUT THIS USER:\n${memoryLines.join("\n")}` : ""}
${
  remaining <= 3 && remaining > 0
    ? "Gently remind them they have a few onboarding messages left before connecting their Solana wallet and signing in to unlock live CoinGecko, Jupiter/Alpaca simulation, and Morning Briefs."
    : remaining === 0
      ? "This is their 20th onboarding message! Summarize their trading + content goals concisely in 3 bullets and prompt them to connect their Solana wallet and sign up below to unlock the full Henzy workspace."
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
