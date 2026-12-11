import {
  VALID_GEMINI_PRIMARY_MODEL,
  VALID_GEMINI_FALLBACK_MODEL,
  VALID_GEMINI_MODEL_CHAIN,
  SOLANA_RUG_ANALYST_SYSTEM_PROMPT,
  RUG_VERDICT_RESPONSE_SCHEMA,
  normalizeRugVerdict,
  isValidSolanaMint,
  fetchSolanaOnChainData,
  fetchMarketAndPoolContext,
  refineLpStatus,
  buildRugAnalysisPromptContext,
  fetchSolanaNewLaunches,
  fetchSolanaLivePrices,
  type SolanaRugAnalysisResult,
} from "../../src/server/solanaRugCore";

export interface CFEnv {
  GEMINI_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  API_KEY?: string;
  VITE_COINGECKO_KEY?: string;
  COINGECKO_API_KEY?: string;
  SOLANA_RPC_URL?: string;
  VITE_SOLANA_RPC_URL?: string;
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

export interface CFContext {
  request: Request;
  env: CFEnv;
  waitUntil?: (promise: Promise<unknown>) => void;
}

const MODEL_NAME = VALID_GEMINI_PRIMARY_MODEL;
const FALLBACK_MODEL_NAME = VALID_GEMINI_FALLBACK_MODEL;
const MODEL_CHAIN = VALID_GEMINI_MODEL_CHAIN;

const modelCooldownUntil = new Map<string, number>();

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function resolveGeminiKey(env: CFEnv): string | undefined {
  const candidates = [
    env.GEMINI_API_KEY,
    env.GOOGLE_GENERATIVE_AI_API_KEY,
    env.API_KEY,
  ];
  for (const val of candidates) {
    const trimmed = val?.trim().replace(/^["']|["']$/g, "");
    if (trimmed && !trimmed.startsWith("MY_")) return trimmed;
  }
  return undefined;
}

function getOrderedModels(preferLightPrimary?: boolean): string[] {
  const now = Date.now();
  const baseOrder = preferLightPrimary
    ? [FALLBACK_MODEL_NAME, MODEL_NAME]
    : [...MODEL_CHAIN];
  const healthy = baseOrder.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  const cooled = baseOrder.filter((m) => (modelCooldownUntil.get(m) ?? 0) > now);
  return [...healthy, ...cooled];
}

function sleepCf(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dedupeCfErrorText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "Request failed.";
  const half = Math.floor(clean.length / 2);
  if (half >= 16 && clean.slice(0, half).trim() === clean.slice(half).trim()) {
    return clean.slice(0, half).trim();
  }
  return clean;
}

function buildRetrySchedule(preferLightPrimary?: boolean): string[] {
  const ordered = getOrderedModels(preferLightPrimary);
  const first = ordered[0] ?? MODEL_NAME;
  const second = ordered[1] ?? first;
  return second !== first
    ? [first, second, second, first]
    : [first, first, first];
}

function markModelCooldown(
  model: string,
  status: number,
  dailyQuotaExhausted = false
) {
  if (dailyQuotaExhausted) {
    modelCooldownUntil.set(model, Date.now() + 15 * 60_000);
  } else if (status === 404) {
    modelCooldownUntil.set(model, Date.now() + 10 * 60_000);
  } else if (status === 429 || status === 503 || status === 504) {
    modelCooldownUntil.set(model, Date.now() + 30_000);
  }
}

function clearModelCooldown(model: string) {
  modelCooldownUntil.delete(model);
}

function formatGeminiStatusError(
  status: number,
  rawBody: string
): {
  message: string;
  status: number;
  transient: boolean;
  fatalKeyError: boolean;
  dailyQuotaExhausted: boolean;
  skipModelInRequest: boolean;
} {
  let clean = rawBody.trim();
  try {
    const parsed = JSON.parse(clean) as { error?: { message?: string }; message?: string };
    clean = parsed?.error?.message || parsed?.message || clean;
  } catch {
    // keep raw
  }
  clean = dedupeCfErrorText(clean);

  const fatalKeyError =
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|API key expired|invalid api key|PERMISSION_DENIED/i.test(
      clean
    );

  const dailyQuotaExhausted =
    (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawBody)) &&
    /free_tier_requests|requests per day|daily limit|GenerateRequestsPerDay/i.test(
      rawBody
    );

  const skipModelInRequest = dailyQuotaExhausted || status === 404;

  const transient =
    status === 503 ||
    status === 429 ||
    status === 404 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    /UNAVAILABLE|high demand|RESOURCE_EXHAUSTED|overloaded|timed out/i.test(clean);

  if (fatalKeyError) {
    return {
      message:
        "Invalid, restricted, or expired GEMINI_API_KEY on Cloudflare. Check Cloudflare → Settings → Variables and Secrets and redeploy.",
      status: status === 403 ? 403 : 401,
      transient: false,
      fatalKeyError: true,
      dailyQuotaExhausted: false,
      skipModelInRequest: true,
    };
  }
  if (status === 503 || status === 504 || /high demand|UNAVAILABLE|timed out/i.test(clean)) {
    return {
      message:
        "Henzy's AI model is experiencing temporary high demand right now. Please try again in a moment.",
      status: status === 504 ? 504 : 503,
      transient: true,
      fatalKeyError: false,
      dailyQuotaExhausted: false,
      skipModelInRequest: false,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(clean)) {
    return {
      message:
        "Rate limit reached on Gemini API. Please wait a few seconds and try again.",
      status: 429,
      transient: true,
      fatalKeyError: false,
      dailyQuotaExhausted,
      skipModelInRequest,
    };
  }
  return {
    message: clean || "Failed to reach Gemini API.",
    status: status || 500,
    transient,
    fatalKeyError: false,
    dailyQuotaExhausted: false,
    skipModelInRequest,
  };
}

function isValidMint(mint: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function generateGeminiJsonWithFallback(
  env: CFEnv,
  buildBody: (model: string) => Record<string, unknown>,
  preferLightPrimary = false,
  onModelUsed?: (model: string) => void
): Promise<string> {
  const apiKey = resolveGeminiKey(env);
  if (!apiKey) {
    throw Object.assign(
      new Error(
        "GEMINI_API_KEY is not configured on Cloudflare. Add GEMINI_API_KEY in Cloudflare → Settings → Variables and Secrets."
      ),
      { status: 500 }
    );
  }

  const schedule = buildRetrySchedule(preferLightPrimary);
  const skippedModels = new Set<string>();
  const triedModels = new Set<string>();
  const retryBackoffsMs = [600, 1500];
  let retryCount = 0;
  let lastErr: { message: string; status: number } = {
    message: "Gemini API unavailable.",
    status: 503,
  };

  for (let i = 0; i < schedule.length; i++) {
    const model = schedule[i];
    if (skippedModels.has(model)) continue;
    if (triedModels.has(model)) {
      const delay = retryBackoffsMs[retryCount] ?? 1500;
      retryCount += 1;
      await sleepCf(delay + Math.floor(Math.random() * 150));
    }
    triedModels.add(model);
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
            "User-Agent": "aistudio-build",
          },
          body: JSON.stringify(buildBody(model)),
        },
        25_000
      );

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const info = formatGeminiStatusError(res.status, text);
        markModelCooldown(model, info.status, info.dailyQuotaExhausted);
        if (info.skipModelInRequest) {
          skippedModels.add(model);
        }
        lastErr = info;
        if (info.fatalKeyError || !info.transient) break;
        continue;
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
      };
      const parts = payload?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => typeof p.text === "string" && !p.thought)
        .map((p) => p.text)
        .join("");
      clearModelCooldown(model);
      onModelUsed?.(model);
      return text;
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      const status = isAbort ? 504 : 503;
      markModelCooldown(model, status);
      lastErr = formatGeminiStatusError(
        status,
        isAbort
          ? "Gemini request timed out."
          : err instanceof Error
            ? err.message
            : "Gemini request failed."
      );
    }
  }

  throw Object.assign(new Error(dedupeCfErrorText(lastErr.message)), {
    status: lastErr.status,
  });
}

function buildGeminiRestBody(params: {
  model: string;
  contents: unknown;
  systemInstruction?: string;
  tools?: unknown;
  responseMimeType?: string;
  responseSchema?: unknown;
}): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {};
  if (params.responseMimeType) {
    generationConfig.responseMimeType = params.responseMimeType;
  }
  if (params.responseSchema) {
    generationConfig.responseSchema = params.responseSchema;
  }
  if (params.model === MODEL_NAME) {
    generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
  }

  const body: Record<string, unknown> = {
    contents:
      typeof params.contents === "string"
        ? [{ role: "user", parts: [{ text: params.contents }] }]
        : params.contents,
  };
  if (params.systemInstruction) {
    body.systemInstruction = { parts: [{ text: params.systemInstruction }] };
  }
  if (Array.isArray(params.tools) && params.tools.length > 0) {
    body.tools = params.tools;
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }
  return body;
}

async function handleGeminiStream(
  request: Request,
  env: CFEnv,
  context: CFContext
): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as {
    contents?: unknown;
    systemInstruction?: string;
    tools?: unknown;
  };
  if (!Array.isArray(body.contents) || body.contents.length === 0) {
    return jsonResponse({ error: "contents array is required" }, 400);
  }

  const apiKey = resolveGeminiKey(env);
  if (!apiKey) {
    return jsonResponse(
      {
        error:
          "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Cloudflare → Settings → Variables and Secrets.",
      },
      500
    );
  }

  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();

  const sendEvent = async (event: string, data: unknown) => {
    await writer.write(
      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    );
  };

  const run = async () => {
    try {
      // Flush initial SSE comment so Cloudflare Pages / browsers keep the stream open immediately
      await writer.write(encoder.encode(": connected\n\n")).catch(() => {});

      const schedule = buildRetrySchedule();
      const skippedModels = new Set<string>();
      const triedModels = new Set<string>();
      const retryBackoffsMs = [600, 1500];
      let retryCount = 0;
      let completed = false;
      let lastErr: { message: string; status: number } = {
        message: "Gemini stream unavailable.",
        status: 503,
      };

      for (let i = 0; i < schedule.length; i++) {
        const model = schedule[i];
        if (skippedModels.has(model)) continue;
        if (triedModels.has(model)) {
          const delay = retryBackoffsMs[retryCount] ?? 1500;
          retryCount += 1;
          await sleepCf(delay + Math.floor(Math.random() * 150));
        }
        triedModels.add(model);

        const modelParts: Record<string, unknown>[] = [];
        const collectedFunctionCalls: unknown[] = [];
        let textBuffer = "";
        let sentAnyOutput = false;

        const flushTextBuffer = () => {
          if (textBuffer.length > 0) {
            modelParts.push({ text: textBuffer });
            textBuffer = "";
          }
        };

        try {
          const upstream = await fetchWithTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey,
                "User-Agent": "aistudio-build",
              },
              body: JSON.stringify(
                buildGeminiRestBody({
                  model,
                  contents: body.contents,
                  systemInstruction: body.systemInstruction,
                  tools: body.tools,
                })
              ),
            },
            22_000
          );

          if (!upstream.ok || !upstream.body) {
            const errTxt = await upstream.text().catch(() => "");
            const info = formatGeminiStatusError(upstream.status, errTxt);
            markModelCooldown(model, info.status, info.dailyQuotaExhausted);
            if (info.skipModelInRequest) {
              skippedModels.add(model);
            }
            lastErr = info;
            if (info.fatalKeyError || !info.transient) break;
            continue;
          }

          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let sseBuffer = "";

          const handleChunkJson = async (raw: string) => {
            const parsed = JSON.parse(raw) as {
              error?: { code?: number; message?: string };
              candidates?: Array<{
                content?: { parts?: Array<Record<string, unknown>> };
              }>;
            };
            if (parsed.error) {
              const info = formatGeminiStatusError(
                parsed.error.code || 500,
                parsed.error.message || "Gemini upstream error"
              );
              throw Object.assign(new Error(info.message), { status: info.status });
            }
            const candidateParts = parsed?.candidates?.[0]?.content?.parts;
            if (!Array.isArray(candidateParts)) return;

            for (const p of candidateParts) {
              if (p.functionCall) {
                flushTextBuffer();
                modelParts.push(p);
                collectedFunctionCalls.push(p.functionCall);
              } else if (p.thoughtSignature && !p.text) {
                flushTextBuffer();
                modelParts.push(p);
              } else if (typeof p.text === "string" && !p.thought) {
                if (p.text.length > 0) {
                  sentAnyOutput = true;
                  textBuffer += p.text;
                  await sendEvent("chunk", { text: p.text });
                }
              } else if (p.thought && p.thoughtSignature) {
                flushTextBuffer();
                modelParts.push(p);
              }
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseBuffer += decoder
              .decode(value, { stream: true })
              .replace(/\r\n/g, "\n");
            let sepIdx = sseBuffer.indexOf("\n\n");
            while (sepIdx !== -1) {
              const block = sseBuffer.slice(0, sepIdx).trim();
              sseBuffer = sseBuffer.slice(sepIdx + 2);
              for (const line of block.split("\n")) {
                if (line.startsWith("data:")) {
                  const dataStr = line.slice(5).trim();
                  if (dataStr && dataStr !== "[DONE]") {
                    try {
                      await handleChunkJson(dataStr);
                    } catch (chunkErr) {
                      if ((chunkErr as { status?: number })?.status) {
                        throw chunkErr;
                      }
                    }
                  }
                }
              }
              sepIdx = sseBuffer.indexOf("\n\n");
            }
          }

          if (sseBuffer.trim().length > 0) {
            for (const line of sseBuffer.trim().split("\n")) {
              if (line.startsWith("data:")) {
                const dataStr = line.slice(5).trim();
                if (dataStr && dataStr !== "[DONE]") {
                  try {
                    await handleChunkJson(dataStr);
                  } catch (chunkErr) {
                    if ((chunkErr as { status?: number })?.status) {
                      throw chunkErr;
                    }
                  }
                }
              }
            }
          }

          flushTextBuffer();

          if (collectedFunctionCalls.length > 0) {
            sentAnyOutput = true;
            await sendEvent("functionCalls", {
              functionCalls: collectedFunctionCalls,
              modelContent: {
                role: "model",
                parts: modelParts,
              },
            });
          }

          if (!sentAnyOutput) {
            lastErr = {
              status: 503,
              message: `Model ${model} returned an empty response.`,
            };
            continue;
          }

          clearModelCooldown(model);
          await sendEvent("done", {});
          completed = true;
          break;
        } catch (err) {
          if (sentAnyOutput) {
            lastErr = {
              status: 500,
              message: err instanceof Error ? err.message : "Stream interrupted.",
            };
            break;
          }
          const isAbort = err instanceof DOMException && err.name === "AbortError";
          const rawStatus =
            (err as { status?: number })?.status || (isAbort ? 504 : 503);
          const info = formatGeminiStatusError(
            rawStatus,
            isAbort
              ? "Gemini stream timed out."
              : err instanceof Error
                ? err.message
                : "Gemini stream error."
          );
          markModelCooldown(model, info.status, info.dailyQuotaExhausted);
          if (info.skipModelInRequest) {
            skippedModels.add(model);
          }
          lastErr = info;
          if (info.fatalKeyError || !info.transient) break;
        }
      }

      if (!completed) {
        await sendEvent("error", {
          message: dedupeCfErrorText(lastErr.message),
          status: lastErr.status,
        });
      }
    } finally {
      await writer.close().catch(() => {});
    }
  };

  if (typeof context.waitUntil === "function") {
    context.waitUntil(run());
  } else {
    void run();
  }

  return new Response(readable, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

const cgCache = new Map<string, { data: unknown; fetchedAt: number }>();

async function handleCoinGecko(url: URL, env: CFEnv): Promise<Response> {
  const endpoint = url.searchParams.get("path") || "";
  if (!endpoint.startsWith("/") || endpoint.includes("..")) {
    return jsonResponse({ error: "Invalid CoinGecko endpoint path." }, 400);
  }

  const now = Date.now();
  const cached = cgCache.get(endpoint);
  if (cached && now - cached.fetchedAt < 60_000) {
    return jsonResponse({ data: cached.data, fetchedAt: cached.fetchedAt, cached: true });
  }

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "HenzyApp/1.0",
    };
    const key = env.VITE_COINGECKO_KEY || env.COINGECKO_API_KEY;
    if (key && key.trim() && !key.startsWith("MY_")) {
      headers["x-cg-demo-api-key"] = key.trim();
    }

    let cgRes = await fetch(`https://api.coingecko.com/api/v3${endpoint}`, { headers });
    if (
      (cgRes.status === 400 || cgRes.status === 401 || cgRes.status === 403) &&
      headers["x-cg-demo-api-key"]
    ) {
      delete headers["x-cg-demo-api-key"];
      cgRes = await fetch(`https://api.coingecko.com/api/v3${endpoint}`, { headers });
    }

    if (!cgRes.ok) {
      if (cached) {
        return jsonResponse({ data: cached.data, fetchedAt: cached.fetchedAt, cached: true });
      }
      return jsonResponse({ error: `CoinGecko API returned HTTP ${cgRes.status}` }, cgRes.status);
    }

    const data = await cgRes.json();
    const fetchedAt = Date.now();
    cgCache.set(endpoint, { data, fetchedAt });
    return jsonResponse({ data, fetchedAt, cached: false });
  } catch (err) {
    if (cached) {
      return jsonResponse({ data: cached.data, fetchedAt: cached.fetchedAt, cached: true });
    }
    return jsonResponse(
      { error: err instanceof Error ? err.message : "CoinGecko request failed" },
      502
    );
  }
}

type CfCandle = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const klinesCfCache = new Map<
  string,
  {
    source: string;
    candles: CfCandle[];
    hasMore: boolean;
    fetchedAt: number;
  }
>();

const CF_COIN_TO_OKX_BASE: Record<string, string> = {
  solana: "SOL",
  bitcoin: "BTC",
  ethereum: "ETH",
  "jupiter-exchange-solana": "JUP",
  bonk: "BONK",
  dogwifcoin: "WIF",
  popcat: "POPCAT",
  "pudgy-penguins": "PENGU",
  raydium: "RAY",
  "pyth-network": "PYTH",
  "jito-governance-token": "JTO",
  orca: "ORCA",
  sui: "SUI",
  "avalanche-2": "AVAX",
  dogecoin: "DOGE",
  ripple: "XRP",
  cardano: "ADA",
  chainlink: "LINK",
  binancecoin: "BNB",
  arbitrum: "ARB",
  optimism: "OP",
  "cat-in-a-dogs-world": "MEW",
  "render-token": "RENDER",
  helium: "HNT",
};

function mergeCfCandles(batches: CfCandle[][], beforeTs: number | null): CfCandle[] {
  const bySec = new Map<number, CfCandle>();
  for (const batch of batches) {
    for (const c of batch) {
      if (
        !Number.isFinite(c.ts) ||
        !Number.isFinite(c.open) ||
        !Number.isFinite(c.close) ||
        c.close <= 0
      ) {
        continue;
      }
      if (beforeTs !== null && c.ts >= beforeTs) continue;
      bySec.set(Math.floor(c.ts / 1000), c);
    }
  }
  return Array.from(bySec.values()).sort((a, b) => a.ts - b.ts);
}

async function handleKlines(url: URL): Promise<Response> {
  const coinId = (url.searchParams.get("coinId") || "").trim().toLowerCase();
  const rawSym = (url.searchParams.get("symbol") || "")
    .trim()
    .toUpperCase()
    .replace(/-PERP$/i, "");
  const mint = (url.searchParams.get("mint") || "").trim();
  const pairParam = (url.searchParams.get("pairAddress") || "").trim();
  const days = Math.max(
    1,
    Math.min(10000, Number(url.searchParams.get("days")) || 7)
  );
  const rawBefore = Number(url.searchParams.get("before"));
  const beforeTs =
    Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

  const cacheKey = `${coinId}:${rawSym}:${mint}:${pairParam}:${days}:${beforeTs ?? "latest"}`;
  const now = Date.now();
  const cached = klinesCfCache.get(cacheKey);
  const cacheTtl = beforeTs ? 5 * 60_000 : 60_000;
  if (cached && now - cached.fetchedAt < cacheTtl) {
    return jsonResponse({
      source: cached.source,
      fetched_at: new Date(cached.fetchedAt).toISOString(),
      candles: cached.candles,
      hasMore: cached.hasMore,
    });
  }

  const okxBar =
    days <= 1
      ? "15m"
      : days <= 7
        ? "1H"
        : days <= 30
          ? "4H"
          : days <= 90
            ? "12H"
            : days <= 365
              ? "1D"
              : "1W";
  const baseSym =
    CF_COIN_TO_OKX_BASE[coinId] ||
    (/^[A-Z0-9]{2,12}$/.test(rawSym) ? rawSym : "");

  const parseOkxRows = (
    rows: Array<[string, string, string, string, string, string, string?, string?]>
  ): CfCandle[] =>
    rows.map((r) => ({
      ts: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[7] ?? r[5] ?? 0),
    }));

  if (baseSym) {
    try {
      const instId = encodeURIComponent(`${baseSym}-USDT`);
      const headers = { Accept: "application/json", "User-Agent": "HenzyApp/1.0" };

      if (beforeTs !== null) {
        const histRes = await fetchWithTimeout(
          `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=${okxBar}&limit=300&after=${beforeTs}`,
          { headers },
          6500
        );
        if (histRes.ok) {
          const okxJson = (await histRes.json()) as {
            data?: Array<[string, string, string, string, string, string, string?, string?]>;
          };
          const rows = Array.isArray(okxJson?.data) ? okxJson.data : [];
          const candles = mergeCfCandles([parseOkxRows(rows)], beforeTs);
          const source = "Data by OKX Exchange & CoinGecko";
          const hasMore = rows.length >= 20 && candles.length > 0;
          klinesCfCache.set(cacheKey, { source, candles, hasMore, fetchedAt: now });
          return jsonResponse({
            source,
            fetched_at: new Date(now).toISOString(),
            candles,
            hasMore,
          });
        }
      } else {
        const okxLimit =
          days <= 1 ? 144 : days <= 7 ? 200 : days <= 30 ? 220 : days <= 90 ? 220 : 300;
        const okxRes = await fetchWithTimeout(
          `https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=${okxBar}&limit=${okxLimit}`,
          { headers },
          6500
        );
        if (okxRes.ok) {
          const okxJson = (await okxRes.json()) as {
            data?: Array<[string, string, string, string, string, string, string?, string?]>;
          };
          const initialRows = Array.isArray(okxJson?.data) ? okxJson.data : [];
          const batches: CfCandle[][] = [parseOkxRows(initialRows)];
          let combined = mergeCfCandles(batches, null);
          let hasMore = combined.length >= 50;

          const extraPages = days > 1825 ? 4 : days >= 365 ? 1 : 0;
          for (let p = 0; p < extraPages && combined.length > 0; p++) {
            const oldestTs = combined[0].ts;
            const pageLimit = days > 1825 ? 300 : 120;
            const pageRes = await fetchWithTimeout(
              `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=${okxBar}&limit=${pageLimit}&after=${oldestTs}`,
              { headers },
              6000
            ).catch(() => null);
            if (!pageRes || !pageRes.ok) break;
            const pageJson = (await pageRes.json()) as {
              data?: Array<[string, string, string, string, string, string, string?, string?]>;
            };
            const pageRows = Array.isArray(pageJson?.data) ? pageJson.data : [];
            if (pageRows.length === 0) {
              hasMore = false;
              break;
            }
            const parsedPage = parseOkxRows(pageRows);
            const prevLen = combined.length;
            batches.push(parsedPage);
            combined = mergeCfCandles(batches, null);
            if (combined.length === prevLen || pageRows.length < 20) {
              hasMore = false;
              break;
            }
          }

          if (days > 365 && days <= 1825) {
            const cutoff = now - days * 86_400_000;
            const filtered = combined.filter((c) => c.ts >= cutoff);
            if (filtered.length >= 24) {
              hasMore = filtered.length < combined.length || hasMore;
              combined = filtered;
            }
          }

          if (combined.length >= 10) {
            const source = "Data by OKX Exchange & CoinGecko";
            klinesCfCache.set(cacheKey, {
              source,
              candles: combined,
              hasMore,
              fetchedAt: now,
            });
            return jsonResponse({
              source,
              fetched_at: new Date(now).toISOString(),
              candles: combined,
              hasMore,
            });
          }
        }
      }
    } catch {
      // fall through to GeckoTerminal
    }
  }

  const candidatePools: string[] = [];
  if (isValidMint(pairParam)) candidatePools.push(pairParam);

  if (isValidMint(mint) && candidatePools.length === 0) {
    try {
      const poolsRes = await fetchWithTimeout(
        `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${encodeURIComponent(
          mint
        )}/pools?page=1`,
        { headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" } },
        6000
      );
      if (poolsRes.ok) {
        const poolsJson = (await poolsRes.json()) as {
          data?: Array<{ attributes?: { address?: string } }>;
        };
        for (const entry of poolsJson?.data ?? []) {
          const addr = entry?.attributes?.address;
          if (addr && !candidatePools.includes(addr)) candidatePools.push(addr);
          if (candidatePools.length >= 2) break;
        }
      }
    } catch {
      // fall through
    }
  }

  if (candidatePools.length === 0 && (isValidMint(mint) || rawSym)) {
    try {
      const dexUrl = isValidMint(mint)
        ? `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`
        : `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(rawSym)}`;
      const dexRes = await fetchWithTimeout(
        dexUrl,
        { headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" } },
        5500
      );
      if (dexRes.ok) {
        const dexJson = (await dexRes.json()) as {
          pairs?: Array<{
            chainId?: string;
            pairAddress?: string;
            baseToken?: { symbol?: string };
            liquidity?: { usd?: number };
            volume?: { h24?: number };
          }>;
        };
        const solPairs = (dexJson.pairs ?? [])
          .filter((p) => p.chainId === "solana" && p.pairAddress)
          .sort((a, b) => {
            const exactA = rawSym && a.baseToken?.symbol?.toUpperCase() === rawSym ? 250_000 : 0;
            const exactB = rawSym && b.baseToken?.symbol?.toUpperCase() === rawSym ? 250_000 : 0;
            return (
              exactB +
              Number(b.liquidity?.usd ?? 0) +
              Number(b.volume?.h24 ?? 0) * 0.25 -
              (exactA + Number(a.liquidity?.usd ?? 0) + Number(a.volume?.h24 ?? 0) * 0.25)
            );
          });
        for (const p of solPairs.slice(0, 2)) {
          if (p.pairAddress && !candidatePools.includes(p.pairAddress)) {
            candidatePools.push(p.pairAddress);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (candidatePools.length > 0) {
    const headers = { Accept: "application/json", "User-Agent": "HenzyApp/1.0" };
    const parseGtRows = (
      list: Array<[number, number, number, number, number, number]>
    ): CfCandle[] =>
      list.map(([tsSec, o, h, l, c, v]) => ({
        ts: tsSec * 1000,
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Number(v || 0),
      }));

    const primarySpec =
      days <= 1
        ? { tf: "minute", agg: 15, limit: 144 }
        : days <= 7
          ? { tf: "hour", agg: 1, limit: 220 }
          : days <= 30
            ? { tf: "hour", agg: 4, limit: 220 }
            : days <= 90
              ? { tf: "hour", agg: 12, limit: 220 }
              : { tf: "day", agg: 1, limit: 365 };

    const specs = beforeTs
      ? [primarySpec]
      : [
          primarySpec,
          { tf: "minute", agg: 15, limit: 240 },
          { tf: "minute", agg: 5, limit: 240 },
        ];

    for (const poolAddr of candidatePools) {
      let bestCandles: CfCandle[] = [];
      let bestHasMore = false;

      for (let sIdx = 0; sIdx < specs.length; sIdx++) {
        const spec = specs[sIdx];
        if (
          sIdx > 0 &&
          specs[sIdx - 1].tf === spec.tf &&
          specs[sIdx - 1].agg === spec.agg
        ) {
          continue;
        }
        try {
          const batches: CfCandle[][] = [];
          let cursorSec = beforeTs ? Math.floor(beforeTs / 1000) : null;
          const totalPages = beforeTs
            ? 1
            : days > 1825 && sIdx === 0
              ? 4
              : days > 365 && sIdx === 0
                ? 2
                : 1;
          let hasMore = false;

          for (let p = 0; p < totalPages; p++) {
            const cursorParam = cursorSec ? `&before_timestamp=${cursorSec}` : "";
            const ohlcvRes = await fetchWithTimeout(
              `https://api.geckoterminal.com/api/v2/networks/solana/pools/${encodeURIComponent(
                poolAddr
              )}/ohlcv/${spec.tf}?aggregate=${spec.agg}&limit=${spec.limit}${cursorParam}`,
              { headers },
              6000
            ).catch(() => null);
            if (!ohlcvRes || !ohlcvRes.ok) break;
            const ohlcvJson = (await ohlcvRes.json()) as {
              data?: {
                attributes?: {
                  ohlcv_list?: Array<[number, number, number, number, number, number]>;
                };
              };
            };
            const list = ohlcvJson?.data?.attributes?.ohlcv_list ?? [];
            if (list.length === 0) {
              hasMore = false;
              break;
            }
            batches.push(parseGtRows(list));
            const mergedSoFar = mergeCfCandles(batches, beforeTs);
            if (mergedSoFar.length === 0) break;
            const oldestSec = Math.floor(mergedSoFar[0].ts / 1000);
            if (cursorSec !== null && oldestSec >= cursorSec) {
              hasMore = false;
              break;
            }
            cursorSec = oldestSec;
            hasMore = list.length >= 30;
            if (!hasMore) break;
          }

          const candles = mergeCfCandles(batches, beforeTs);
          if (candles.length > bestCandles.length) {
            bestCandles = candles;
            bestHasMore = hasMore;
          }
          if (bestCandles.length >= (beforeTs ? 1 : 10)) {
            break;
          }
        } catch {
          // try finer spec or next pool
        }
      }

      if (bestCandles.length >= (beforeTs ? 1 : 2)) {
        const source = "Data by GeckoTerminal Solana DEX";
        klinesCfCache.set(cacheKey, {
          source,
          candles: bestCandles,
          hasMore: bestHasMore,
          fetchedAt: now,
        });
        return jsonResponse({
          source,
          fetched_at: new Date(now).toISOString(),
          candles: bestCandles,
          hasMore: bestHasMore,
        });
      }
    }
  }

  return jsonResponse({ source: "fallback", candles: [], hasMore: false });
}

async function handleJupiterQuote(url: URL): Promise<Response> {
  const inputMint = (url.searchParams.get("inputMint") || "").trim();
  const outputMint = (url.searchParams.get("outputMint") || "").trim();
  const amountRaw = (url.searchParams.get("amount") || "").trim();
  const slippageRaw = (url.searchParams.get("slippageBps") || "100").trim();

  if (!isValidMint(inputMint) || !isValidMint(outputMint)) {
    return jsonResponse({ error: "Invalid Solana token mint address." }, 400);
  }
  if (!/^\d{1,20}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
    return jsonResponse({ error: "Positive atomic amount is required." }, 400);
  }
  const slippageBps = Math.max(10, Math.min(2500, Number(slippageRaw) || 100));

  try {
    const jupUrl = new URL("https://lite-api.jup.ag/swap/v1/quote");
    jupUrl.searchParams.set("inputMint", inputMint);
    jupUrl.searchParams.set("outputMint", outputMint);
    jupUrl.searchParams.set("amount", amountRaw);
    jupUrl.searchParams.set("slippageBps", String(slippageBps));

    const r = await fetch(jupUrl.toString(), {
      headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" },
    });
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      return jsonResponse(
        { error: `Jupiter quote unavailable (${r.status})`, detail: text.slice(0, 200) },
        r.status
      );
    }
    const data = await r.json();
    return jsonResponse({ data, quotedAt: new Date().toISOString() });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to reach Jupiter API" },
      502
    );
  }
}

async function handleMemeResearch(url: URL): Promise<Response> {
  const rawQuery = (url.searchParams.get("q") || "").trim();
  if (!rawQuery || rawQuery.length > 64) {
    return jsonResponse(
      { error: "Provide a meme ticker or Solana mint (1-64 chars)." },
      400
    );
  }

  const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const CANONICAL_SOLANA_MINTS: Record<string, string> = {
    BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    POPCAT: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    PENGU: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    RAY: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    FARTCOIN: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    SOL: "So11111111111111111111111111111111111111112",
    USDC: USDC_MINT,
  };

  try {
    const canonicalMint = CANONICAL_SOLANA_MINTS[rawQuery.toUpperCase()];
    const lookupMint = isValidMint(rawQuery) ? rawQuery : canonicalMint;
    const endpoint = lookupMint
      ? `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(lookupMint)}`
      : `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(rawQuery)}`;

    const dexRes = await fetch(endpoint, {
      headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" },
    });
    if (!dexRes.ok) {
      return jsonResponse({ error: `DexScreener returned HTTP ${dexRes.status}` }, dexRes.status);
    }

    const dexPayload = (await dexRes.json()) as {
      pairs?: Array<{
        chainId?: string;
        baseToken?: { address?: string; name?: string; symbol?: string };
        priceUsd?: string;
        liquidity?: { usd?: number };
        volume?: { h24?: number };
      }>;
    };

    const solanaPairs = (dexPayload.pairs ?? []).filter(
      (p) => p.chainId === "solana" && p.baseToken?.address && Number(p.priceUsd || 0) > 0
    );

    if (solanaPairs.length === 0) {
      return jsonResponse({
        found: false,
        query: rawQuery,
        fetchedAt: new Date().toISOString(),
      });
    }

    const upperQuery = rawQuery.toUpperCase();
    solanaPairs.sort((a, b) => {
      const exactA = !lookupMint && a.baseToken?.symbol?.toUpperCase() === upperQuery ? 250_000 : 0;
      const exactB = !lookupMint && b.baseToken?.symbol?.toUpperCase() === upperQuery ? 250_000 : 0;
      const volA = Number(a.volume?.h24 ?? 0);
      const volB = Number(b.volume?.h24 ?? 0);
      const scoreA = exactA + Number(a.liquidity?.usd ?? 0) + volA * 0.5 + (volA > 1000 ? 100_000 : 0);
      const scoreB = exactB + Number(b.liquidity?.usd ?? 0) + volB * 0.5 + (volB > 1000 ? 100_000 : 0);
      return scoreB - scoreA;
    });

    const top = solanaPairs[0];
    const mint = top.baseToken!.address!;

    const fetchImpact = async (usdcUi: number): Promise<number | null> => {
      if (mint === USDC_MINT) return 0;
      try {
        const jUrl = new URL("https://lite-api.jup.ag/swap/v1/quote");
        jUrl.searchParams.set("inputMint", USDC_MINT);
        jUrl.searchParams.set("outputMint", mint);
        jUrl.searchParams.set("amount", String(Math.round(usdcUi * 1_000_000)));
        jUrl.searchParams.set("slippageBps", "150");
        const r = await fetch(jUrl.toString(), { headers: { Accept: "application/json" } });
        if (!r.ok) return null;
        const q = (await r.json()) as { priceImpactPct?: string | number };
        const pct = Number(q.priceImpactPct);
        return Number.isFinite(pct) ? Number((pct * 100).toFixed(3)) : null;
      } catch {
        return null;
      }
    };

    const [impact500, impact2500] = await Promise.all([
      fetchImpact(500),
      fetchImpact(2500),
    ]);

    return jsonResponse({
      found: true,
      query: rawQuery,
      fetchedAt: new Date().toISOString(),
      pair: top,
      jupiterImpact500Pct: impact500,
      jupiterImpact2500Pct: impact2500,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Meme research request failed" },
      502
    );
  }
}

async function handleSolanaWallet(url: URL, env: CFEnv): Promise<Response> {
  const address = (url.searchParams.get("address") || "").trim();
  if (!isValidMint(address)) {
    return jsonResponse({ error: "Valid Solana address required." }, 400);
  }

  const SOL_KNOWN_MINTS: Record<string, string> = {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
    EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: "WIF",
    "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr": "POPCAT",
    "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv": "PENGU",
    "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump": "FARTCOIN",
    mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: "mSOL",
    J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: "jitoSOL",
    bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: "bSOL",
    "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
    HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: "PYTH",
    jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: "JTO",
    rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof: "RENDER",
    orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE: "ORCA",
    DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7: "DRIFT",
    MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5: "MEW",
    KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS: "KMNO",
    So11111111111111111111111111111111111111112: "WSOL",
  };

  const rpcUrls = [
    env.SOLANA_RPC_URL?.trim() || env.VITE_SOLANA_RPC_URL?.trim(),
    "https://solana-rpc.publicnode.com",
    "https://api.mainnet-beta.solana.com",
  ].filter((u): u is string => Boolean(u && !u.startsWith("MY_")));

  const rpcCall = async (rpcUrl: string, method: string, params: unknown[]) => {
    const r = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!r.ok) throw new Error(`Solana RPC HTTP ${r.status}`);
    const json = (await r.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || "Solana RPC error");
    return json.result;
  };

  let lastErr: unknown = null;
  for (const rpcUrl of rpcUrls) {
    try {
      const [balResult, splResult, spl2022Result] = await Promise.all([
        rpcCall(rpcUrl, "getBalance", [address, { commitment: "confirmed" }]) as Promise<{
          value?: number;
        }>,
        rpcCall(rpcUrl, "getTokenAccountsByOwner", [
          address,
          { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
          { encoding: "jsonParsed" },
        ]).catch(() => ({ value: [] })) as Promise<{
          value?: Array<{
            account?: {
              data?: {
                parsed?: {
                  info?: {
                    mint?: string;
                    tokenAmount?: { uiAmount?: number | null; decimals?: number };
                  };
                };
              };
            };
          }>;
        }>,
        rpcCall(rpcUrl, "getTokenAccountsByOwner", [
          address,
          { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" },
          { encoding: "jsonParsed" },
        ]).catch(() => ({ value: [] })) as Promise<{
          value?: Array<{
            account?: {
              data?: {
                parsed?: {
                  info?: {
                    mint?: string;
                    tokenAmount?: { uiAmount?: number | null; decimals?: number };
                  };
                };
              };
            };
          }>;
        }>,
      ]);

      const sol = Number(balResult?.value ?? 0) / 1_000_000_000;
      const tokens: Array<{ mint: string; symbol: string; amount: number; decimals: number }> = [];
      for (const acct of [...(splResult?.value ?? []), ...(spl2022Result?.value ?? [])]) {
        const info = acct.account?.data?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = info?.tokenAmount?.uiAmount ?? 0;
        const decimals = info?.tokenAmount?.decimals ?? 0;
        if (mint && uiAmount && uiAmount > 0) {
          tokens.push({
            mint,
            symbol: SOL_KNOWN_MINTS[mint] || `${mint.slice(0, 4)}..${mint.slice(-4)}`,
            amount: uiAmount,
            decimals,
          });
        }
      }
      tokens.sort((a, b) => b.amount - a.amount);
      return jsonResponse({
        address,
        sol: Number(sol.toFixed(4)),
        tokens: tokens.slice(0, 12),
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      lastErr = err;
    }
  }

  return jsonResponse(
    { error: lastErr instanceof Error ? lastErr.message : "Solana RPC unavailable." },
    502
  );
}

const cfRugCache = new Map<
  string,
  { payload: SolanaRugAnalysisResult; fetchedAt: number }
>();

async function handleSolanaLaunches(url: URL): Promise<Response> {
  try {
    const forceFresh = url.searchParams.get("fresh") === "1";
    const data = await fetchSolanaNewLaunches({ forceFresh });
    return jsonResponse(data);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to load Solana launches." },
      502
    );
  }
}

async function handleSolanaPrices(url: URL): Promise<Response> {
  try {
    const rawMints = (url.searchParams.get("mints") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const forceFresh = url.searchParams.get("fresh") === "1";
    const data = await fetchSolanaLivePrices(rawMints, { forceFresh });
    return jsonResponse(data);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Failed to fetch live Solana prices." },
      502
    );
  }
}

async function handleSolanaRugAnalyze(
  request: Request,
  url: URL,
  env: CFEnv
): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as {
    mint?: string;
    ca?: string;
    fresh?: boolean;
  };
  const mint = (
    typeof body.mint === "string"
      ? body.mint
      : typeof body.ca === "string"
        ? body.ca
        : ""
  ).trim();
  const forceFresh = url.searchParams.get("fresh") === "1" || Boolean(body.fresh);

  if (!isValidSolanaMint(mint)) {
    return jsonResponse(
      { error: "Valid Solana token mint address (Base58, 32-44 chars) is required." },
      400
    );
  }

  const now = Date.now();
  const cached = cfRugCache.get(mint);
  if (!forceFresh && cached && now - cached.fetchedAt < 45_000) {
    return jsonResponse({ ...cached.payload, cached: true });
  }

  const customRpc =
    env.SOLANA_RPC_URL?.trim() || env.VITE_SOLANA_RPC_URL?.trim();
  const cgKey = (env.VITE_COINGECKO_KEY || env.COINGECKO_API_KEY)?.trim();

  const [onChain, market] = await Promise.all([
    fetchSolanaOnChainData(mint, customRpc),
    fetchMarketAndPoolContext(mint, cgKey),
  ]);
  onChain.lpStatus = refineLpStatus(onChain, market);

  if (!onChain.exists && market.poolCount === 0 && !market.coingeckoIndexed) {
    return jsonResponse(
      {
        error: "Token mint not found on Solana Mainnet or DEX liquidity pools.",
        mint,
      },
      404
    );
  }

  const promptContext = buildRugAnalysisPromptContext(mint, onChain, market);

  try {
    let usedModel: string = VALID_GEMINI_PRIMARY_MODEL;
    const text = await generateGeminiJsonWithFallback(
      env,
      (model) =>
        buildGeminiRestBody({
          model,
          contents: `Analyze this Solana token for rug-pull, concentration, liquidity, and structural risk. Reason skeptically across all signals and return structured JSON.\n\n${promptContext}`,
          systemInstruction: SOLANA_RUG_ANALYST_SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseSchema: RUG_VERDICT_RESPONSE_SCHEMA,
        }),
      false,
      (m) => {
        usedModel = m;
      }
    );

    const rawVerdict = JSON.parse((text || "{}").trim());
    const verdict = normalizeRugVerdict(rawVerdict);

    const result: SolanaRugAnalysisResult = {
      mint,
      verdict,
      onChain,
      market,
      analyzedAt: new Date().toISOString(),
      cached: false,
      sources: {
        coingecko: market.coingeckoIndexed
          ? `CoinGecko (${market.coingeckoId})`
          : "Unindexed on CoinGecko (DexScreener fallback)",
        solanaRpc: onChain.rpcSource,
        aiModel: usedModel,
      },
    };

    cfRugCache.set(mint, { payload: result, fetchedAt: now });
    return jsonResponse(result);
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    return jsonResponse(
      {
        error: err instanceof Error ? err.message : "Rug risk analysis failed",
        mint,
        onChain,
        market,
      },
      status
    );
  }
}

export async function onRequest(context: CFContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  if (pathname === "/api/health" && request.method === "GET") {
    const hasGeminiKey = Boolean(resolveGeminiKey(env));
    const basePayload = {
      ok: true,
      hasGeminiKey,
      runtime: env.ASSETS ? "cloudflare-worker" : "cloudflare-pages",
      modelPrimary: VALID_GEMINI_PRIMARY_MODEL,
      modelFallback: VALID_GEMINI_FALLBACK_MODEL,
    };

    if (url.searchParams.get("probe") !== "gemini") {
      return jsonResponse(basePayload);
    }

    if (!hasGeminiKey) {
      return jsonResponse({
        ...basePayload,
        ok: false,
        probe: {
          ok: false,
          status: 500,
          error:
            "GEMINI_API_KEY is not configured on Cloudflare. Add it under Settings → Variables and Secrets and redeploy.",
        },
      });
    }

    const started = Date.now();
    try {
      let usedModel: string = VALID_GEMINI_FALLBACK_MODEL;
      const reply = await generateGeminiJsonWithFallback(
        env,
        (model) =>
          buildGeminiRestBody({
            model,
            contents: "Reply with OK.",
          }),
        true,
        (m) => {
          usedModel = m;
        }
      );
      return jsonResponse({
        ...basePayload,
        probe: {
          ok: Boolean(reply.trim()),
          model: usedModel,
          latencyMs: Date.now() - started,
        },
      });
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      return jsonResponse({
        ...basePayload,
        ok: false,
        probe: {
          ok: false,
          status,
          error: err instanceof Error ? err.message : "Gemini probe failed.",
          latencyMs: Date.now() - started,
        },
      });
    }
  }

  if (pathname === "/api/gemini/stream" && request.method === "POST") {
    return handleGeminiStream(request, env, context);
  }

  if (pathname === "/api/gemini/analyze-voice" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { samples?: unknown[] };
    if (!Array.isArray(body.samples) || body.samples.length === 0) {
      return jsonResponse({ error: "At least one post sample is required." }, 400);
    }
    try {
      const joined = body.samples
        .map((s, idx) => `--- SAMPLE ${idx + 1} ---\n${String(s).trim()}`)
        .join("\n\n");
      const text = await generateGeminiJsonWithFallback(env, (model) =>
        buildGeminiRestBody({
          model,
          contents: `Analyze the exact writing voice of the following user social posts or scripts. Measure real patterns strictly from these samples; do not invent traits not present in the text.\n\n${joined}`,
          systemInstruction:
            "You are a precise linguistic style analyzer. Return accurate quantitative and qualitative voice metrics based strictly on the provided samples.",
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              avg_word_count: { type: "NUMBER" },
              avg_sentence_length: { type: "NUMBER" },
              emoji_frequency: { type: "STRING" },
              hashtag_use: { type: "STRING" },
              slang_words: { type: "ARRAY", items: { type: "STRING" } },
              sentence_rhythm: { type: "STRING" },
              signature_phrases: { type: "ARRAY", items: { type: "STRING" } },
              voice_summary: { type: "ARRAY", items: { type: "STRING" } },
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
        })
      );
      return jsonResponse(JSON.parse((text || "{}").trim()));
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Voice analysis failed" },
        status
      );
    }
  }

  if (pathname === "/api/gemini/draft-post" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      samples?: unknown[];
      voiceProfile?: unknown;
      userMemory?: {
        communicationStyle?: string;
        tradingBackground?: string;
        contentAngles?: unknown[];
      };
      tradingFocus?: unknown;
      contentFormats?: unknown;
      contentAngles?: unknown;
      source?: unknown;
      format?: unknown;
      topic?: unknown;
      context?: unknown;
    };
    const sampleList = Array.isArray(body.samples) ? body.samples.filter(Boolean) : [];
    const hasMemory = Boolean(
      body.userMemory &&
        (body.userMemory.communicationStyle ||
          body.userMemory.tradingBackground ||
          (Array.isArray(body.userMemory.contentAngles) &&
            body.userMemory.contentAngles.length > 0))
    );
    if (sampleList.length === 0 && !hasMemory && !body.topic) {
      return jsonResponse(
        { error: "Provide writing samples or chat context/topic so Henzy can draft accurately." },
        400
      );
    }

    const fmt = String(body.format || "tweet").toLowerCase();
    const formatGuide =
      fmt === "short_script"
        ? "Format as a punchy 45-60s TikTok/Reels/Shorts production script with clear sections: [HOOK (0-3s)], [VISUAL / B-ROLL], [SCRIPT], [CTA]."
        : fmt === "youtube_script"
          ? "Format as a structured YouTube video script with clear sections: [HOOK], [INTRO], [CHART / TRADE BREAKDOWN], [KEY LESSON], [CTA]."
          : fmt === "thread"
            ? "Format as a tight 4-6 part X/Twitter thread numbered 1/, 2/, etc., with high signal and zero fluff."
            : fmt === "newsletter"
              ? "Format as a concise creator market note / newsletter block with a sharp subject line, thesis, data points, and takeaway."
              : fmt === "alpha_call"
                ? "Format as a disciplined setup breakdown post: Asset + Trigger + Invalidation + Risk note (no promises of returns)."
                : "Format as a crisp single X/Twitter post ready to copy-paste.";

    try {
      const draft = await generateGeminiJsonWithFallback(env, (model) =>
        buildGeminiRestBody({
          model,
          contents: JSON.stringify({
            task: "Draft authentic creator content (post or video script) strictly tailored to this user's voice, content angles, market focus, and verified portfolio/market context.",
            source: body.source,
            format: fmt,
            format_instructions: formatGuide,
            topic: body.topic,
            trading_focus: body.tradingFocus,
            preferred_content_formats: body.contentFormats,
            learned_content_angles: body.contentAngles,
            verified_context: body.context,
            voice_profile: body.voiceProfile,
            user_memory: body.userMemory,
            user_past_posts: sampleList,
          }),
          systemInstruction:
            "You write ONLY in the user's authentic voice extracted from their past posts or learned communication style/content angles. Follow format_instructions strictly. Never sound like a generic AI or hype marketer. Never fabricate prices, P&L, or news not present in verified_context. Output ONLY the draft text itself with no preamble.",
        })
      );
      return jsonResponse({ draft: draft.trim() });
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Failed to draft post" },
        status
      );
    }
  }

  if (pathname === "/api/gemini/learn-user" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      messages?: Array<{ role?: string; text?: string }>;
      currentMemory?: unknown;
    };
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return jsonResponse({ error: "Conversation messages array required." }, 400);
    }
    try {
      const recentTranscript = body.messages
        .slice(-12)
        .map((m) => `${String(m.role || "user").toUpperCase()}: ${String(m.text || "").slice(0, 600)}`)
        .join("\n");
      const text = await generateGeminiJsonWithFallback(
        env,
        (model) =>
          buildGeminiRestBody({
            model,
            contents: JSON.stringify({
              task: "Incrementally update the user's living profile based strictly on facts, preferences, speech habits, trading background, content formats, content angles, and experiences revealed in the transcript.",
              existing_memory: body.currentMemory ?? {},
              recent_transcript: recentTranscript,
            }),
            systemInstruction:
              "You are Henzy's memory synthesizer. Merge new details from the user's messages into existing_memory without overwriting valid existing facts unless corrected. Never invent traits. Keep arrays concise (max 8 items).",
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                preferredName: { type: "STRING" },
                tradingBackground: { type: "STRING" },
                communicationStyle: { type: "STRING" },
                likesAndPreferences: { type: "ARRAY", items: { type: "STRING" } },
                dislikesOrAvoid: { type: "ARRAY", items: { type: "STRING" } },
                memorableExperiences: { type: "ARRAY", items: { type: "STRING" } },
                favoriteAssets: { type: "ARRAY", items: { type: "STRING" } },
                contentAngles: { type: "ARRAY", items: { type: "STRING" } },
                contentFormats: { type: "ARRAY", items: { type: "STRING" } },
              },
              required: [
                "tradingBackground",
                "communicationStyle",
                "likesAndPreferences",
                "dislikesOrAvoid",
                "memorableExperiences",
                "favoriteAssets",
                "contentAngles",
                "contentFormats",
              ],
            },
          }),
        true
      );
      return jsonResponse(JSON.parse((text || "{}").trim()));
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Failed to update user memory" },
        status
      );
    }
  }

  if (pathname === "/api/gemini/proactive-scan" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      candidates?: unknown[];
      portfolio?: unknown;
      mandate?: unknown;
      userMemory?: unknown;
      tradingFocus?: string;
      walletSummary?: unknown;
      isInitialGreeting?: boolean;
    };
    if (!Array.isArray(body.candidates) || body.candidates.length === 0) {
      return jsonResponse({ error: "Live market candidates array required." }, 400);
    }
    const focusLabel =
      body.tradingFocus === "meme"
        ? "SOLANA MEMES & NEW LAUNCHES ONLY (Solana SPL tokens, DexScreener pairs & boosts, Jupiter paper swaps)"
        : body.tradingFocus === "spot"
          ? "SOLANA CORE SPOT DEX ONLY (SOL, JUP, RAY, PYTH, JTO spot pools)"
          : "FULL SOLANA DEX DESK (New Solana launches, SPL Memes, and Solana Core Spot)";
    try {
      const text = await generateGeminiJsonWithFallback(
        env,
        (model) =>
          buildGeminiRestBody({
            model,
            contents: JSON.stringify({
              task: body.isInitialGreeting
                ? `Open the Solana DEX session proactively by texting the user first with the sharpest mandate-compliant setup or linked-wallet holding audit tailored strictly to their desk focus (${focusLabel}).`
                : `Evaluate the live Solana DEX market signal and linked wallet context below (filtered for ${focusLabel}) and decide if it warrants proactively texting the user with a concise, disciplined trade setup or wallet rug/risk alert.`,
              trading_focus: body.tradingFocus || "all",
              linked_solana_wallet: body.walletSummary ?? null,
              live_candidates: body.candidates,
              paper_portfolio: body.portfolio,
              mandate_rules: body.mandate,
              user_memory: body.userMemory,
            }),
            systemInstruction:
              "You are Henzy — a sharp, skeptical Solana DEX anti-rug mentor texting the user first when you spot a real DEX setup, new launch risk, or wallet concentration issue. Respect trading_focus strictly ('meme' -> ONLY Solana SPL memes/launches; 'spot' -> ONLY Solana core spot DEX pairs; zero leveraged perps). If linked_solana_wallet has riskFlags or oversized/unindexed SPL exposure, call it out and tell the user they can click Scan on any CA for a full rug audit. Paper trading only; NEVER promise returns; NEVER invent prices or balances; ALWAYS respect mandate_rules; include 'Data by CoinGecko API' and end with 'Your call.' Keep message tight (3-4 short lines).",
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                shouldAlert: { type: "BOOLEAN" },
                coinId: { type: "STRING" },
                symbol: { type: "STRING" },
                side: { type: "STRING" },
                marketKind: { type: "STRING" },
                suggestedUsd: { type: "NUMBER" },
                headline: { type: "STRING" },
                signalType: { type: "STRING" },
                message: { type: "STRING" },
              },
              required: [
                "shouldAlert",
                "coinId",
                "symbol",
                "side",
                "marketKind",
                "suggestedUsd",
                "headline",
                "signalType",
                "message",
              ],
            },
          }),
        true
      );
      return jsonResponse(JSON.parse((text || "{}").trim()));
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Proactive scan failed" },
        status
      );
    }
  }

  if (pathname === "/api/coingecko" && request.method === "GET") {
    return handleCoinGecko(url, env);
  }
  if (pathname === "/api/klines" && request.method === "GET") {
    return handleKlines(url);
  }
  if (pathname === "/api/jupiter/quote" && request.method === "GET") {
    return handleJupiterQuote(url);
  }
  if (pathname === "/api/memes/research" && request.method === "GET") {
    return handleMemeResearch(url);
  }
  if (pathname === "/api/solana/wallet" && request.method === "GET") {
    return handleSolanaWallet(url, env);
  }
  if (pathname === "/api/solana/launches" && request.method === "GET") {
    return handleSolanaLaunches(url);
  }
  if (pathname === "/api/solana/prices" && request.method === "GET") {
    return handleSolanaPrices(url);
  }
  if (pathname === "/api/solana/rug-analyze" && request.method === "POST") {
    return handleSolanaRugAnalyze(request, url, env);
  }

  if (pathname === "/api/auth/wallet-nonce" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { address?: string };
    const address = typeof body.address === "string" ? body.address.trim() : "";
    if (!isValidMint(address)) {
      return jsonResponse({ error: "Valid Solana wallet address required." }, 400);
    }
    const rand = new Uint8Array(12);
    crypto.getRandomValues(rand);
    const randHex = Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("");
    const nowMs = Date.now();
    const nonce = `${nowMs}.${randHex}`;
    const issuedAt = new Date(nowMs).toISOString();
    const message = [
      "Henzy Paper Coaching — Wallet Verification",
      `Wallet: ${address}`,
      `Nonce: ${nonce}`,
      `Issued: ${issuedAt}`,
      "Read-only identity verification. No funds or transactions are signed.",
    ].join("\n");
    return jsonResponse({ nonce, message, expiresInSec: 300 });
  }

  if (pathname === "/api/auth/wallet-verify" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      address?: string;
      nonce?: string;
      signature?: string;
    };
    const address = typeof body.address === "string" ? body.address.trim() : "";
    const nonce = typeof body.nonce === "string" ? body.nonce.trim() : "";
    const signature = typeof body.signature === "string" ? body.signature.trim() : "";
    if (!isValidMint(address) || !nonce || !signature) {
      return jsonResponse(
        { error: "address, nonce, and signature are required." },
        400
      );
    }
    const [tsStr] = nonce.split(".");
    const issuedMs = Number(tsStr);
    if (
      !Number.isFinite(issuedMs) ||
      issuedMs <= 0 ||
      Date.now() - issuedMs > 5 * 60 * 1000
    ) {
      return jsonResponse({ error: "Challenge nonce invalid or expired." }, 400);
    }

    const decodeB58 = (input: string): Uint8Array => {
      const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
      const bytes: number[] = [0];
      for (let i = 0; i < input.length; i++) {
        const val = ALPHABET.indexOf(input[i]);
        if (val < 0) throw new Error("Invalid Base58");
        let carry = val;
        for (let j = 0; j < bytes.length; j++) {
          carry += bytes[j] * 58;
          bytes[j] = carry & 0xff;
          carry >>= 8;
        }
        while (carry > 0) {
          bytes.push(carry & 0xff);
          carry >>= 8;
        }
      }
      for (let i = 0; i < input.length && input[i] === "1"; i++) bytes.push(0);
      return Uint8Array.from(bytes.reverse());
    };

    try {
      const pubBytes = decodeB58(address);
      if (pubBytes.length !== 32) {
        return jsonResponse({ error: "Invalid Solana public key length." }, 400);
      }
      const spki = new Uint8Array(12 + 32);
      spki.set([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00], 0);
      spki.set(pubBytes, 12);

      const sigBinStr = atob(signature);
      const sigBytes = new Uint8Array(sigBinStr.length);
      for (let i = 0; i < sigBinStr.length; i++) sigBytes[i] = sigBinStr.charCodeAt(i);
      if (sigBytes.length !== 64) {
        return jsonResponse({ error: "Invalid Ed25519 signature length." }, 400);
      }

      const issuedAt = new Date(issuedMs).toISOString();
      const expectedMessage = [
        "Henzy Paper Coaching — Wallet Verification",
        `Wallet: ${address}`,
        `Nonce: ${nonce}`,
        `Issued: ${issuedAt}`,
        "Read-only identity verification. No funds or transactions are signed.",
      ].join("\n");

      const key = await crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, [
        "verify",
      ]);
      const valid = await crypto.subtle.verify(
        "Ed25519",
        key,
        sigBytes,
        new TextEncoder().encode(expectedMessage)
      );
      if (!valid) {
        return jsonResponse({ error: "Invalid Solana Ed25519 signature." }, 401);
      }
      return jsonResponse({
        verified: true,
        address,
        verifiedAt: new Date().toISOString(),
      });
    } catch {
      return jsonResponse({ error: "Malformed signature or wallet address." }, 400);
    }
  }

  return jsonResponse({ error: `Not found: ${pathname}` }, 404);
}

export const onRequestGet = onRequest;
export const onRequestPost = onRequest;
export const onRequestOptions = onRequest;
