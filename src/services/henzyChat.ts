import {
  HENZY_SYSTEM_INSTRUCTION,
  HENZY_TOOLS,
  executeToolCall,
  getToolStatusLabel,
} from "./henzyTools";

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
  functionCalls: Array<{ id?: string; name: string; args?: Record<string, unknown> }>;
  modelContent: GeminiContent | null;
}

async function runSingleStreamPass(
  contents: GeminiContent[],
  onTextDelta: (delta: string) => void
): Promise<StreamPassResult> {
  const res = await fetch("/api/gemini/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents,
      systemInstruction: HENZY_SYSTEM_INSTRUCTION,
      tools: HENZY_TOOLS,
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
        functionCalls = parsed.functionCalls as StreamPassResult["functionCalls"];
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
