import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = "gemini-4-hydrogen";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const cgServerCache = new Map<string, { data: unknown; fetchedAt: number }>();

  app.get("/api/coingecko", async (req, res) => {
    const endpoint = typeof req.query.path === "string" ? req.query.path : "";
    if (!endpoint.startsWith("/") || endpoint.includes("..")) {
      res.status(400).json({ error: "Invalid CoinGecko endpoint path." });
      return;
    }

    const now = Date.now();
    const cached = cgServerCache.get(endpoint);
    if (cached && now - cached.fetchedAt < 60_000) {
      res.json({
        data: cached.data,
        fetchedAt: cached.fetchedAt,
        cached: true,
      });
      return;
    }

    try {
      const headers: Record<string, string> = {
        Accept: "application/json",
        "User-Agent": "HenzyApp/1.0",
      };
      const key = process.env.VITE_COINGECKO_KEY || process.env.COINGECKO_API_KEY;
      if (key && key.trim() && !key.startsWith("MY_")) {
        headers["x-cg-demo-api-key"] = key.trim();
      }

      let cgRes = await fetch(`https://api.coingecko.com/api/v3${endpoint}`, {
        headers,
      });

      if ((cgRes.status === 400 || cgRes.status === 401 || cgRes.status === 403) && headers["x-cg-demo-api-key"]) {
        delete headers["x-cg-demo-api-key"];
        cgRes = await fetch(`https://api.coingecko.com/api/v3${endpoint}`, {
          headers,
        });
      }

      if (!cgRes.ok) {
        if (cached) {
          res.json({
            data: cached.data,
            fetchedAt: cached.fetchedAt,
            cached: true,
          });
          return;
        }
        res.status(cgRes.status).json({
          error: `CoinGecko API returned HTTP ${cgRes.status}`,
        });
        return;
      }

      const data = await cgRes.json();
      const fetchedAt = Date.now();
      cgServerCache.set(endpoint, { data, fetchedAt });
      res.json({ data, fetchedAt, cached: false });
    } catch (err: unknown) {
      if (cached) {
        res.json({
          data: cached.data,
          fetchedAt: cached.fetchedAt,
          cached: true,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : "CoinGecko request failed";
      res.status(502).json({ error: msg });
    }
  });

  app.post("/api/gemini/stream", async (req, res) => {
    const { contents, systemInstruction, tools } = req.body ?? {};
    if (!Array.isArray(contents)) {
      res.status(400).json({ error: "contents array is required" });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const ai = getGeminiClient();
      const stream = await ai.models.generateContentStream({
        model: MODEL_NAME,
        contents,
        config: {
          systemInstruction,
          tools,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const modelParts: Record<string, unknown>[] = [];
      const collectedFunctionCalls: unknown[] = [];
      let textBuffer = "";

      const flushTextBuffer = () => {
        if (textBuffer.length > 0) {
          modelParts.push({ text: textBuffer });
          textBuffer = "";
        }
      };

      for await (const chunk of stream) {
        const chunkText = chunk.text;
        if (chunkText) {
          sendEvent("chunk", { text: chunkText });
        }

        const candidateParts = chunk.candidates?.[0]?.content?.parts;
        if (Array.isArray(candidateParts)) {
          for (const part of candidateParts) {
            const p = part as Record<string, unknown>;
            if (p.functionCall) {
              flushTextBuffer();
              modelParts.push(p);
              collectedFunctionCalls.push(p.functionCall);
            } else if (p.thoughtSignature && !p.text) {
              flushTextBuffer();
              modelParts.push(p);
            } else if (typeof p.text === "string" && !p.thought) {
              textBuffer += p.text;
            } else if (p.thought && p.thoughtSignature) {
              flushTextBuffer();
              modelParts.push(p);
            }
          }
        }
      }
      flushTextBuffer();

      if (collectedFunctionCalls.length > 0) {
        sendEvent("functionCalls", {
          functionCalls: collectedFunctionCalls,
          modelContent: {
            role: "model",
            parts: modelParts,
          },
        });
      }

      sendEvent("done", {});
      res.end();
    } catch (err: unknown) {
      const errorObj = err as { message?: string; status?: number };
      const message =
        errorObj?.message || "Failed to stream response from Gemini API.";
      const status = typeof errorObj?.status === "number" ? errorObj.status : 500;
      sendEvent("error", { message, status });
      res.end();
    }
  });

  app.post("/api/gemini/analyze-voice", async (req, res) => {
    const { samples } = req.body ?? {};
    if (!Array.isArray(samples) || samples.length === 0) {
      res.status(400).json({ error: "At least one post sample is required." });
      return;
    }

    try {
      const ai = getGeminiClient();
      const joined = samples
        .map((s, idx) => `--- SAMPLE ${idx + 1} ---\n${String(s).trim()}`)
        .join("\n\n");

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Analyze the exact writing voice of the following user social posts. Measure real patterns strictly from these samples; do not invent traits not present in the text.\n\n${joined}`,
        config: {
          systemInstruction:
            "You are a precise linguistic style analyzer. Return accurate quantitative and qualitative voice metrics based strictly on the provided samples.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              avg_word_count: {
                type: Type.NUMBER,
                description: "Average number of words per post.",
              },
              avg_sentence_length: {
                type: Type.NUMBER,
                description: "Average words per sentence across all samples.",
              },
              emoji_frequency: {
                type: Type.STRING,
                description: "Frequency of emojis, e.g. none, rare, moderate, frequent.",
              },
              hashtag_use: {
                type: Type.STRING,
                description: "Hashtag usage pattern, e.g. none, 1-2 at end, inline.",
              },
              slang_words: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Specific slang, crypto terms, or casual vocabulary used.",
              },
              sentence_rhythm: {
                type: Type.STRING,
                description: "Short description of cadence, punctuation, and line breaks.",
              },
              signature_phrases: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Recurring phrases, openers, or structural habits.",
              },
              voice_summary: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Exactly 3 concise voice traits describing the user's style.",
              },
            },
            required: [
              "avg_word_count",
              "avg_sentence_length",
              "emoji_frequency",
              "hashtag_use",
              "slang_words",
              "sentence_rhythm",
              "signature_phrases",
              "voice_summary",
            ],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err: unknown) {
      const errorObj = err as { message?: string; status?: number };
      res.status(errorObj?.status || 500).json({
        error: errorObj?.message || "Failed to analyze user voice.",
      });
    }
  });

  app.post("/api/gemini/draft-post", async (req, res) => {
    const { samples, voiceProfile, source, format, topic, context } = req.body ?? {};
    if (!Array.isArray(samples) || samples.length === 0) {
      res.status(400).json({ error: "Past post samples are required." });
      return;
    }

    try {
      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: JSON.stringify({
          task: "Draft a social post strictly in the user's voice based on their real samples and verified trading context.",
          source,
          format,
          topic,
          verified_context: context,
          voice_profile: voiceProfile,
          user_past_posts: samples,
        }),
        config: {
          systemInstruction:
            "You write ONLY in the user's authentic voice extracted from their past posts (matching sentence length, capitalization, punctuation, emoji/hashtag habits, slang, and rhythm). Never sound like a generic AI or hype marketer. Never fabricate prices, P&L, or news not present in verified_context. Output ONLY the post draft text itself with no preamble.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ draft: (response.text ?? "").trim() });
    } catch (err: unknown) {
      const errorObj = err as { message?: string; status?: number };
      res.status(errorObj?.status || 500).json({
        error: errorObj?.message || "Failed to draft post.",
      });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build artifacts not found.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Henzy server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
