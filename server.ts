import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  VALID_GEMINI_PRIMARY_MODEL,
  VALID_GEMINI_FALLBACK_MODEL,
  VALID_GEMINI_MODEL_CHAIN,
  SOLANA_RUG_ANALYST_SYSTEM_PROMPT,
  normalizeRugVerdict,
  isValidSolanaMint,
  fetchSolanaOnChainData,
  fetchMarketAndPoolContext,
  refineLpStatus,
  buildRugAnalysisPromptContext,
  fetchSolanaNewLaunches,
  fetchSolanaLivePrices,
  type SolanaRugAnalysisResult,
} from "./src/server/solanaRugCore";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = VALID_GEMINI_PRIMARY_MODEL;
const FALLBACK_MODEL_NAME = VALID_GEMINI_FALLBACK_MODEL;
const MODEL_CHAIN = VALID_GEMINI_MODEL_CHAIN;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`${label} timed out after ${ms}ms`) as Error & {
          status?: number;
        };
        err.status = 504;
        reject(err);
      }, ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function unwrapErrorMessage(raw: string): string {
  let current = raw.trim();
  for (let i = 0; i < 4; i++) {
    if (!current.startsWith("{")) break;
    try {
      const parsed = JSON.parse(current) as {
        message?: unknown;
        error?: { message?: unknown } | unknown;
      };
      if (
        parsed?.error &&
        typeof parsed.error === "object" &&
        typeof (parsed.error as { message?: unknown }).message === "string"
      ) {
        current = ((parsed.error as { message: string }).message || "").trim();
        continue;
      }
      if (typeof parsed?.message === "string") {
        current = parsed.message.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return current || "Request failed.";
}

function dedupeErrorText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "Request failed.";
  const half = Math.floor(clean.length / 2);
  if (half >= 16 && clean.slice(0, half).trim() === clean.slice(half).trim()) {
    return clean.slice(0, half).trim();
  }
  return clean;
}

function formatGeminiError(err: unknown): {
  message: string;
  status: number;
  transient: boolean;
  fatalKeyError: boolean;
  dailyQuotaExhausted: boolean;
  skipModelInRequest: boolean;
} {
  const errObj = err as { message?: string; status?: number; code?: number };
  const rawMsg =
    typeof errObj?.message === "string"
      ? errObj.message
      : err instanceof Error
        ? err.message
        : String(err ?? "");
  const clean = dedupeErrorText(unwrapErrorMessage(rawMsg));
  const status =
    typeof errObj?.status === "number"
      ? errObj.status
      : typeof errObj?.code === "number"
        ? errObj.code
        : /504|timed out/i.test(rawMsg)
          ? 504
          : /503|UNAVAILABLE/i.test(rawMsg)
            ? 503
            : /429|RESOURCE_EXHAUSTED/i.test(rawMsg)
              ? 429
              : /404|NOT_FOUND/i.test(rawMsg)
                ? 404
                : /403|PERMISSION_DENIED/i.test(rawMsg)
                  ? 403
                  : /401/i.test(rawMsg)
                    ? 401
                    : 500;
  const fatalKeyError =
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|API key expired|invalid api key|not configured|PERMISSION_DENIED/i.test(
      clean
    );
  const dailyQuotaExhausted =
    (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) &&
    /free_tier_requests|requests per day|daily limit|GenerateRequestsPerDay/i.test(
      rawMsg
    );
  const skipModelInRequest = dailyQuotaExhausted || status === 404;
  const transient =
    status === 503 ||
    status === 429 ||
    status === 404 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    /UNAVAILABLE|high demand|RESOURCE_EXHAUSTED|overloaded|timed out|ECONNRESET|fetch failed/i.test(
      rawMsg
    );

  if (fatalKeyError) {
    return {
      message: clean || "Invalid, restricted, or missing GEMINI_API_KEY.",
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
    status,
    transient,
    fatalKeyError: false,
    dailyQuotaExhausted: false,
    skipModelInRequest,
  };
}

const modelCooldownUntil = new Map<string, number>();

function getOrderedModels(preferLightPrimary?: boolean): string[] {
  const now = Date.now();
  const baseOrder = preferLightPrimary
    ? [FALLBACK_MODEL_NAME, MODEL_NAME]
    : [...MODEL_CHAIN];
  const healthy = baseOrder.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  const cooled = baseOrder.filter((m) => (modelCooldownUntil.get(m) ?? 0) > now);
  return [...healthy, ...cooled];
}

function buildRetrySchedule(preferLightPrimary?: boolean): string[] {
  const ordered = getOrderedModels(preferLightPrimary);
  const first = ordered[0] ?? MODEL_NAME;
  const second = ordered[1] ?? first;
  // Try primary -> fallback -> fallback (after backoff) -> primary (after backoff)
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

async function generateWithFallback(
  ai: GoogleGenAI,
  paramsForModel: (model: string) => Parameters<GoogleGenAI["models"]["generateContent"]>[0],
  options?: { preferLightPrimary?: boolean; onModelUsed?: (model: string) => void }
) {
  const schedule = buildRetrySchedule(options?.preferLightPrimary);
  const skippedModels = new Set<string>();
  const triedModels = new Set<string>();
  const retryBackoffsMs = [600, 1500];
  let retryCount = 0;
  let lastErr: unknown;
  for (let i = 0; i < schedule.length; i++) {
    const model = schedule[i];
    if (skippedModels.has(model)) continue;
    if (triedModels.has(model)) {
      const delay = retryBackoffsMs[retryCount] ?? 1500;
      retryCount += 1;
      await sleep(delay + Math.floor(Math.random() * 150));
    }
    triedModels.add(model);
    try {
      const res = await withTimeout(
        ai.models.generateContent(paramsForModel(model)),
        25_000,
        `gemini:${model}`
      );
      clearModelCooldown(model);
      options?.onModelUsed?.(model);
      return res;
    } catch (err) {
      lastErr = err;
      const info = formatGeminiError(err);
      markModelCooldown(model, info.status, info.dailyQuotaExhausted);
      if (info.skipModelInRequest) {
        skippedModels.add(model);
      }
      if (info.fatalKeyError || !info.transient) {
        throw err;
      }
    }
  }
  const finalInfo = formatGeminiError(lastErr);
  console.error(
    `[gemini/generate] all fallback models failed (${finalInfo.status}): ${finalInfo.message}`
  );
  throw lastErr;
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodeBase58(input: string): Uint8Array {
  if (!input || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(input)) {
    throw new Error("Invalid Base58 string");
  }
  const bytes: number[] = [0];
  for (let i = 0; i < input.length; i++) {
    const value = BASE58_ALPHABET.indexOf(input[i]);
    if (value < 0) throw new Error("Invalid Base58 character");
    let carry = value;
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
  for (let i = 0; i < input.length && input[i] === "1"; i++) {
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

function verifySolanaEd25519(
  addressBase58: string,
  message: string,
  signatureBase64OrBase58: string
): boolean {
  const pubRaw = decodeBase58(addressBase58);
  if (pubRaw.length !== 32) {
    return false;
  }
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  const spkiDer = Buffer.concat([spkiPrefix, Buffer.from(pubRaw)]);
  const keyObj = crypto.createPublicKey({
    key: spkiDer,
    format: "der",
    type: "spki",
  });

  let sigBuf: Buffer;
  if (/^[1-9A-HJ-NP-Za-km-z]{80,96}$/.test(signatureBase64OrBase58)) {
    sigBuf = Buffer.from(decodeBase58(signatureBase64OrBase58));
  } else {
    sigBuf = Buffer.from(signatureBase64OrBase58, "base64");
  }

  if (sigBuf.length !== 64) {
    return false;
  }

  return crypto.verify(null, Buffer.from(message, "utf8"), keyObj, sigBuf);
}

function resolveGeminiApiKey(): string | undefined {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    process.env.API_KEY,
  ];
  for (const val of candidates) {
    const trimmed = val?.trim().replace(/^["']|["']$/g, "");
    if (trimmed && !trimmed.startsWith("MY_")) {
      return trimmed;
    }
  }
  return undefined;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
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

function isValidMint(mint: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint);
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: "4mb" }));

  app.get("/api/health", async (req, res) => {
    const hasGeminiKey = Boolean(resolveGeminiApiKey());
    const basePayload = {
      ok: true,
      runtime: "express-node",
      hasGeminiKey,
      modelPrimary: VALID_GEMINI_PRIMARY_MODEL,
      modelFallback: VALID_GEMINI_FALLBACK_MODEL,
    };

    if (req.query.probe !== "gemini") {
      res.json(basePayload);
      return;
    }

    if (!hasGeminiKey) {
      res.json({
        ...basePayload,
        ok: false,
        probe: {
          ok: false,
          status: 500,
          error: "GEMINI_API_KEY is not configured in environment.",
        },
      });
      return;
    }

    const started = Date.now();
    try {
      const ai = getGeminiClient();
      let usedModel: string = VALID_GEMINI_FALLBACK_MODEL;
      const response = await generateWithFallback(
        ai,
        (model) => ({
          model,
          contents: "Reply with OK.",
        }),
        {
          preferLightPrimary: true,
          onModelUsed: (m) => {
            usedModel = m;
          },
        }
      );
      res.json({
        ...basePayload,
        probe: {
          ok: Boolean(response.text?.trim()),
          model: usedModel,
          latencyMs: Date.now() - started,
        },
      });
    } catch (err) {
      const info = formatGeminiError(err);
      res.json({
        ...basePayload,
        ok: false,
        probe: {
          ok: false,
          status: info.status,
          error: info.message,
          latencyMs: Date.now() - started,
        },
      });
    }
  });

  // In-memory challenge nonce store for Solana wallet signature verification
  const walletNonces = new Map<
    string,
    { address: string; message: string; expiresAt: number }
  >();

  app.post("/api/auth/wallet-nonce", (req, res) => {
    const address =
      typeof req.body?.address === "string" ? req.body.address.trim() : "";
    if (!isValidMint(address)) {
      res.status(400).json({ error: "Valid Solana wallet address required." });
      return;
    }

    const now = Date.now();
    for (const [key, val] of walletNonces.entries()) {
      if (val.expiresAt < now) walletNonces.delete(key);
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const issuedAt = new Date().toISOString();
    const message = [
      "Henzy Paper Coaching — Wallet Verification",
      `Wallet: ${address}`,
      `Nonce: ${nonce}`,
      `Issued: ${issuedAt}`,
      "Read-only identity verification. No funds or transactions are signed.",
    ].join("\n");

    walletNonces.set(nonce, {
      address,
      message,
      expiresAt: now + 5 * 60 * 1000,
    });

    res.json({ nonce, message, expiresInSec: 300 });
  });

  app.post("/api/auth/wallet-verify", (req, res) => {
    const address =
      typeof req.body?.address === "string" ? req.body.address.trim() : "";
    const nonce =
      typeof req.body?.nonce === "string" ? req.body.nonce.trim() : "";
    const signature =
      typeof req.body?.signature === "string" ? req.body.signature.trim() : "";

    if (!isValidMint(address) || !nonce || !signature) {
      res
        .status(400)
        .json({ error: "address, nonce, and signature are required." });
      return;
    }

    const record = walletNonces.get(nonce);
    if (!record || record.address !== address || record.expiresAt < Date.now()) {
      res.status(400).json({ error: "Challenge nonce invalid or expired." });
      return;
    }

    walletNonces.delete(nonce);

    try {
      const valid = verifySolanaEd25519(address, record.message, signature);
      if (!valid) {
        res.status(401).json({ error: "Invalid Solana Ed25519 signature." });
        return;
      }
      res.json({
        verified: true,
        address,
        verifiedAt: new Date().toISOString(),
      });
    } catch {
      res.status(400).json({ error: "Malformed signature or wallet address." });
    }
  });

  // CoinGecko 60s cached proxy fallback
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

      if (
        (cgRes.status === 400 ||
          cgRes.status === 401 ||
          cgRes.status === 403) &&
        headers["x-cg-demo-api-key"]
      ) {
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

  // High-density OHLCV klines proxy (OKX Exchange + GeckoTerminal Solana DEX) with multi-year & scroll-back pagination
  type ServerCandle = {
    ts: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  };
  const klinesServerCache = new Map<
    string,
    {
      source: string;
      candles: ServerCandle[];
      hasMore: boolean;
      fetchedAt: number;
    }
  >();

  const COIN_TO_OKX_BASE: Record<string, string> = {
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

  function mergeCleanCandles(
    batches: ServerCandle[][],
    beforeTs: number | null
  ): ServerCandle[] {
    const bySec = new Map<number, ServerCandle>();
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

  app.get("/api/klines", async (req, res) => {
    const coinId =
      typeof req.query.coinId === "string"
        ? req.query.coinId.trim().toLowerCase()
        : "";
    const rawSym =
      typeof req.query.symbol === "string"
        ? req.query.symbol.trim().toUpperCase().replace(/-PERP$/i, "")
        : "";
    const mint =
      typeof req.query.mint === "string" ? req.query.mint.trim() : "";
    const pairParam =
      typeof req.query.pairAddress === "string"
        ? req.query.pairAddress.trim()
        : "";
    const days = Math.max(1, Math.min(10000, Number(req.query.days) || 7));
    const rawBefore = Number(req.query.before);
    const beforeTs =
      Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

    const cacheKey = `${coinId}:${rawSym}:${mint}:${pairParam}:${days}:${beforeTs ?? "latest"}`;
    const now = Date.now();
    const cached = klinesServerCache.get(cacheKey);
    const cacheTtl = beforeTs ? 5 * 60_000 : 60_000;
    if (cached && now - cached.fetchedAt < cacheTtl) {
      res.json({
        source: cached.source,
        fetched_at: new Date(cached.fetchedAt).toISOString(),
        candles: cached.candles,
        hasMore: cached.hasMore,
      });
      return;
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
      COIN_TO_OKX_BASE[coinId] || (/^[A-Z0-9]{2,12}$/.test(rawSym) ? rawSym : "");

    const parseOkxRows = (
      rows: Array<[string, string, string, string, string, string, string?, string?]>
    ): ServerCandle[] =>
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
          const histRes = await withTimeout(
            fetch(
              `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=${okxBar}&limit=300&after=${beforeTs}`,
              { headers }
            ),
            6500,
            "okx:history-candles"
          );
          if (histRes.ok) {
            const okxJson = (await histRes.json()) as {
              data?: Array<[string, string, string, string, string, string, string?, string?]>;
            };
            const rows = Array.isArray(okxJson?.data) ? okxJson.data : [];
            const candles = mergeCleanCandles([parseOkxRows(rows)], beforeTs);
            const source = "Data by OKX Exchange & CoinGecko";
            const hasMore = rows.length >= 20 && candles.length > 0;
            klinesServerCache.set(cacheKey, {
              source,
              candles,
              hasMore,
              fetchedAt: now,
            });
            res.json({
              source,
              fetched_at: new Date(now).toISOString(),
              candles,
              hasMore,
            });
            return;
          }
        } else {
          const okxLimit =
            days <= 1 ? 144 : days <= 7 ? 200 : days <= 30 ? 220 : days <= 90 ? 220 : 300;
          const okxRes = await withTimeout(
            fetch(
              `https://www.okx.com/api/v5/market/candles?instId=${instId}&bar=${okxBar}&limit=${okxLimit}`,
              { headers }
            ),
            6500,
            "okx:candles"
          );
          if (okxRes.ok) {
            const okxJson = (await okxRes.json()) as {
              data?: Array<[string, string, string, string, string, string, string?, string?]>;
            };
            const initialRows = Array.isArray(okxJson?.data) ? okxJson.data : [];
            const batches: ServerCandle[][] = [parseOkxRows(initialRows)];
            let combined = mergeCleanCandles(batches, null);
            let hasMore = combined.length >= 50;

            const extraPages = days > 1825 ? 4 : days >= 365 ? 1 : 0;
            for (let p = 0; p < extraPages && combined.length > 0; p++) {
              const oldestTs = combined[0].ts;
              const pageLimit = days > 1825 ? 300 : 120;
              const pageRes = await withTimeout(
                fetch(
                  `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=${okxBar}&limit=${pageLimit}&after=${oldestTs}`,
                  { headers }
                ),
                6000,
                "okx:history-page"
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
              combined = mergeCleanCandles(batches, null);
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
              klinesServerCache.set(cacheKey, {
                source,
                candles: combined,
                hasMore,
                fetchedAt: now,
              });
              res.json({
                source,
                fetched_at: new Date(now).toISOString(),
                candles: combined,
                hasMore,
              });
              return;
            }
          }
        }
      } catch {
        // fall through to GeckoTerminal
      }
    }

    // Solana DEX pool resolution + GeckoTerminal OHLCV (supports fresh launches with minute fallback)
    const candidatePools: string[] = [];
    if (isValidMint(pairParam)) candidatePools.push(pairParam);

    if (isValidMint(mint) && candidatePools.length === 0) {
      try {
        const poolsRes = await withTimeout(
          fetch(
            `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${encodeURIComponent(
              mint
            )}/pools?page=1`,
            { headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" } }
          ),
          6000,
          "geckoterminal:pools"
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
        // try DexScreener fallback below
      }
    }

    if (candidatePools.length === 0 && (isValidMint(mint) || rawSym)) {
      try {
        const dexUrl = isValidMint(mint)
          ? `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`
          : `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(rawSym)}`;
        const dexRes = await withTimeout(
          fetch(dexUrl, {
            headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" },
          }),
          5500,
          "dexscreener:pool-resolve"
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
      ): ServerCandle[] =>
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
        let bestCandles: ServerCandle[] = [];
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
            const batches: ServerCandle[][] = [];
            let cursorSec = beforeTs ? Math.floor(beforeTs / 1000) : null;
            const totalPages = beforeTs ? 1 : days > 1825 && sIdx === 0 ? 4 : days > 365 && sIdx === 0 ? 2 : 1;
            let hasMore = false;

            for (let p = 0; p < totalPages; p++) {
              const cursorParam = cursorSec ? `&before_timestamp=${cursorSec}` : "";
              const ohlcvRes = await withTimeout(
                fetch(
                  `https://api.geckoterminal.com/api/v2/networks/solana/pools/${encodeURIComponent(
                    poolAddr
                  )}/ohlcv/${spec.tf}?aggregate=${spec.agg}&limit=${spec.limit}${cursorParam}`,
                  { headers }
                ),
                6000,
                "geckoterminal:ohlcv"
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
              const mergedSoFar = mergeCleanCandles(batches, beforeTs);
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

            const candles = mergeCleanCandles(batches, beforeTs);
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
          klinesServerCache.set(cacheKey, {
            source,
            candles: bestCandles,
            hasMore: bestHasMore,
            fetchedAt: now,
          });
          res.json({
            source,
            fetched_at: new Date(now).toISOString(),
            candles: bestCandles,
            hasMore: bestHasMore,
          });
          return;
        }
      }
    }

    res.json({ source: "fallback", candles: [], hasMore: false });
  });

  // Jupiter Solana DEX quote proxy (allowlisted host: lite-api.jup.ag)
  app.get("/api/jupiter/quote", async (req, res) => {
    const inputMint =
      typeof req.query.inputMint === "string" ? req.query.inputMint.trim() : "";
    const outputMint =
      typeof req.query.outputMint === "string"
        ? req.query.outputMint.trim()
        : "";
    const amountRaw =
      typeof req.query.amount === "string" ? req.query.amount.trim() : "";
    const slippageRaw =
      typeof req.query.slippageBps === "string"
        ? req.query.slippageBps.trim()
        : "100";

    if (!isValidMint(inputMint) || !isValidMint(outputMint)) {
      res.status(400).json({ error: "Invalid Solana token mint address." });
      return;
    }
    if (!/^\d{1,20}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
      res.status(400).json({ error: "Positive atomic amount is required." });
      return;
    }
    const slippageBps = Math.max(10, Math.min(2500, Number(slippageRaw) || 100));

    try {
      const url = new URL("https://lite-api.jup.ag/swap/v1/quote");
      url.searchParams.set("inputMint", inputMint);
      url.searchParams.set("outputMint", outputMint);
      url.searchParams.set("amount", amountRaw);
      url.searchParams.set("slippageBps", String(slippageBps));

      const jupRes = await fetch(url.toString(), {
        headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" },
      });

      if (!jupRes.ok) {
        const text = await jupRes.text().catch(() => "");
        res.status(jupRes.status).json({
          error: `Jupiter quote unavailable (${jupRes.status})`,
          detail: text.slice(0, 200),
        });
        return;
      }

      const data = await jupRes.json();
      res.json({ data, quotedAt: new Date().toISOString() });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to reach Jupiter API";
      res.status(502).json({ error: msg });
    }
  });

  // Meme research aggregator: DexScreener Solana pool telemetry + Jupiter swap impact
  app.get("/api/memes/research", async (req, res) => {
    const rawQuery =
      typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!rawQuery || rawQuery.length > 64) {
      res
        .status(400)
        .json({ error: "Provide a meme ticker or Solana mint (1-64 chars)." });
      return;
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
        res
          .status(dexRes.status)
          .json({ error: `DexScreener returned HTTP ${dexRes.status}` });
        return;
      }

      const dexPayload = (await dexRes.json()) as {
        pairs?: Array<{
          chainId?: string;
          dexId?: string;
          pairAddress?: string;
          baseToken?: { address?: string; name?: string; symbol?: string };
          quoteToken?: { address?: string; symbol?: string };
          priceUsd?: string;
          liquidity?: { usd?: number };
          fdv?: number;
          marketCap?: number;
          volume?: { h24?: number; h6?: number; h1?: number; m5?: number };
          priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
          txns?: {
            h24?: { buys?: number; sells?: number };
            h1?: { buys?: number; sells?: number };
          };
          pairCreatedAt?: number;
        }>;
      };

      const solanaPairs = (dexPayload.pairs ?? []).filter(
        (p) =>
          p.chainId === "solana" &&
          p.baseToken?.address &&
          Number(p.priceUsd || 0) > 0
      );

      if (solanaPairs.length === 0) {
        res.json({
          found: false,
          query: rawQuery,
          fetchedAt: new Date().toISOString(),
        });
        return;
      }

      const upperQuery = rawQuery.toUpperCase();
      // Rank by exact symbol match + liquidity + 24h volume to avoid illiquid/zero-volume clone pools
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
          const url = new URL("https://lite-api.jup.ag/swap/v1/quote");
          url.searchParams.set("inputMint", USDC_MINT);
          url.searchParams.set("outputMint", mint);
          url.searchParams.set("amount", String(Math.round(usdcUi * 1_000_000)));
          url.searchParams.set("slippageBps", "150");
          const r = await fetch(url.toString(), {
            headers: { Accept: "application/json" },
          });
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

      res.json({
        found: true,
        query: rawQuery,
        fetchedAt: new Date().toISOString(),
        pair: top,
        jupiterImpact500Pct: impact500,
        jupiterImpact2500Pct: impact2500,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Meme research request failed";
      res.status(502).json({ error: msg });
    }
  });

  // Alpaca Paper API routes removed — Henzy operates strictly as a Solana DEX terminal.

  // Server-side Solana wallet balance + SPL token proxy (avoids browser 403 on public RPCs)
  app.get("/api/solana/wallet", async (req, res) => {
    const address =
      typeof req.query.address === "string" ? req.query.address.trim() : "";
    if (!isValidMint(address)) {
      res.status(400).json({ error: "Valid Solana address required." });
      return;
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
      process.env.VITE_SOLANA_RPC_URL?.trim(),
      "https://solana-rpc.publicnode.com",
      "https://api.mainnet-beta.solana.com",
    ].filter((u): u is string => Boolean(u && !u.startsWith("MY_")));

    const rpcCall = async (url: string, method: string, params: unknown[]) => {
      const r = await fetch(url, {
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
    for (const url of rpcUrls) {
      try {
        const [balResult, splResult, spl2022Result] = await Promise.all([
          rpcCall(url, "getBalance", [address, { commitment: "confirmed" }]) as Promise<{
            value?: number;
          }>,
          rpcCall(url, "getTokenAccountsByOwner", [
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
          rpcCall(url, "getTokenAccountsByOwner", [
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
        const tokens: Array<{
          mint: string;
          symbol: string;
          amount: number;
          decimals: number;
        }> = [];
        const allAccounts = [
          ...(splResult?.value ?? []),
          ...(spl2022Result?.value ?? []),
        ];
        for (const acct of allAccounts) {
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

        res.json({
          address,
          sol: Number(sol.toFixed(4)),
          tokens: tokens.slice(0, 12),
          fetchedAt: new Date().toISOString(),
        });
        return;
      } catch (err) {
        lastErr = err;
      }
    }

    res.status(502).json({
      error: lastErr instanceof Error ? lastErr.message : "Solana RPC unavailable.",
    });
  });

  // Solana DEX New Launches & Boosted Runners (DexScreener profiles/boosts + GeckoTerminal new pools)
  app.get("/api/solana/launches", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const forceFresh = req.query.fresh === "1";
      const data = await fetchSolanaNewLaunches({ forceFresh });
      res.json(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load Solana launches.";
      res.status(502).json({ error: msg });
    }
  });

  // Live batch Solana DEX price & flow ticker (5s screener, drawer & paper positions)
  app.get("/api/solana/prices", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const rawMints =
        typeof req.query.mints === "string"
          ? req.query.mints.split(",").map((s) => s.trim()).filter(Boolean)
          : [];
      const forceFresh = req.query.fresh === "1";
      const data = await fetchSolanaLivePrices(rawMints, { forceFresh });
      res.json(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to fetch live Solana prices.";
      res.status(502).json({ error: msg });
    }
  });

  // Solana Token Rug/Risk Analyzer (Solana RPC + CoinGecko + DexScreener + Jupiter + AI reasoning)
  const rugAnalysisCache = new Map<
    string,
    { payload: SolanaRugAnalysisResult; fetchedAt: number }
  >();

  app.post("/api/solana/rug-analyze", async (req, res) => {
    const rawMint =
      typeof req.body?.mint === "string"
        ? req.body.mint
        : typeof req.body?.ca === "string"
          ? req.body.ca
          : "";
    const mint = rawMint.trim();
    const forceFresh = req.query.fresh === "1" || Boolean(req.body?.fresh);

    if (!isValidSolanaMint(mint)) {
      res.status(400).json({
        error: "Valid Solana token mint address (Base58, 32-44 chars) is required.",
      });
      return;
    }

    const now = Date.now();
    const cached = rugAnalysisCache.get(mint);
    if (!forceFresh && cached && now - cached.fetchedAt < 45_000) {
      res.json({ ...cached.payload, cached: true });
      return;
    }

    const customRpc = process.env.VITE_SOLANA_RPC_URL?.trim();
    const cgKey = (process.env.VITE_COINGECKO_KEY || process.env.COINGECKO_API_KEY)?.trim();

    const [onChain, market] = await Promise.all([
      fetchSolanaOnChainData(mint, customRpc),
      fetchMarketAndPoolContext(mint, cgKey),
    ]);
    onChain.lpStatus = refineLpStatus(onChain, market);

    if (!onChain.exists && market.poolCount === 0 && !market.coingeckoIndexed) {
      res.status(404).json({
        error: "Token mint not found on Solana Mainnet or DEX liquidity pools.",
        mint,
      });
      return;
    }

    const promptContext = buildRugAnalysisPromptContext(mint, onChain, market);

    try {
      const ai = getGeminiClient();
      let usedModel: string = VALID_GEMINI_PRIMARY_MODEL;
      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: `Analyze this Solana token for rug-pull, concentration, liquidity, and structural risk. Reason skeptically across all signals and return structured JSON.\n\n${promptContext}`,
        config: {
          systemInstruction: SOLANA_RUG_ANALYST_SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              riskScore: {
                type: Type.INTEGER,
                description:
                  "Overall rug/loss risk score from 0 (lowest risk) to 100 (extreme rug risk).",
              },
              riskLevel: {
                type: Type.STRING,
                description: "Must be exactly one of: Low, Medium, High, Extreme",
              },
              summary: {
                type: Type.STRING,
                description: "Crisp 1-2 sentence bottom-line verdict.",
              },
              explanation: {
                type: Type.STRING,
                description:
                  "Detailed skeptical AI reasoning (2 short paragraphs) explaining WHY risks exist across holders, authorities, liquidity vs FDV, flow, and age.",
              },
              redFlags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "3 to 6 concise, concrete red flags.",
              },
              positiveSignals: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "1 to 4 verified stabilizing signals (or empty array).",
              },
              recommendation: {
                type: Type.STRING,
                description: "Short direct trader recommendation.",
              },
              dataQualityNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Explicit notes on CoinGecko indexing, RPC limits, or LP verification.",
              },
            },
            required: [
              "riskScore",
              "riskLevel",
              "summary",
              "explanation",
              "redFlags",
              "positiveSignals",
              "recommendation",
              "dataQualityNotes",
            ],
          },
          ...(model === MODEL_NAME
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }), {
        onModelUsed: (m) => {
          usedModel = m;
        },
      });

      const rawVerdict = JSON.parse((response.text ?? "{}").trim());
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

      rugAnalysisCache.set(mint, { payload: result, fetchedAt: now });
      res.json(result);
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      res.status(info.status).json({
        error: info.message,
        mint,
        onChain,
        market,
      });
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
      const schedule = buildRetrySchedule();
      const skippedModels = new Set<string>();
      const triedModels = new Set<string>();
      const retryBackoffsMs = [600, 1500];
      let retryCount = 0;

      let completed = false;
      let lastErr: unknown;

      for (let i = 0; i < schedule.length; i++) {
        const model = schedule[i];
        if (skippedModels.has(model)) continue;
        if (triedModels.has(model)) {
          const delay = retryBackoffsMs[retryCount] ?? 1500;
          retryCount += 1;
          await sleep(delay + Math.floor(Math.random() * 150));
        }
        triedModels.add(model);

        const modelParts: Record<string, unknown>[] = [];
        const collectedFunctionCalls: unknown[] = [];
        let textBuffer = "";
        let sentAnyOutput = false;
        let gotFirstChunk = false;

        const flushTextBuffer = () => {
          if (textBuffer.length > 0) {
            modelParts.push({ text: textBuffer });
            textBuffer = "";
          }
        };

        try {
          const stream = await withTimeout(
            ai.models.generateContentStream({
              model,
              contents: contents as Parameters<
                GoogleGenAI["models"]["generateContentStream"]
              >[0]["contents"],
              config: {
                systemInstruction,
                tools,
                ...(model === MODEL_NAME
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            }),
            22_000,
            `gemini-stream-init:${model}`
          );

          const iterator = stream[Symbol.asyncIterator]();
          while (true) {
            const nextStep = await withTimeout(
              iterator.next(),
              gotFirstChunk ? 22_000 : 18_000,
              `gemini-stream-chunk:${model}`
            );
            if (nextStep.done) break;
            gotFirstChunk = true;

            const chunk = nextStep.value;
            const chunkText = chunk.text;
            if (chunkText) {
              sentAnyOutput = true;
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
            sentAnyOutput = true;
            sendEvent("functionCalls", {
              functionCalls: collectedFunctionCalls,
              modelContent: {
                role: "model",
                parts: modelParts,
              },
            });
          }

          if (!sentAnyOutput) {
            lastErr = new Error(`Model ${model} returned an empty response.`);
            continue;
          }

          clearModelCooldown(model);
          sendEvent("done", {});
          res.end();
          completed = true;
          break;
        } catch (attemptErr) {
          lastErr = attemptErr;
          const info = formatGeminiError(attemptErr);
          markModelCooldown(model, info.status, info.dailyQuotaExhausted);
          if (info.skipModelInRequest) {
            skippedModels.add(model);
          }
          // Only retry or switch model if nothing has been streamed to client yet
          if (sentAnyOutput) {
            throw attemptErr;
          }
          if (info.fatalKeyError || !info.transient) {
            throw attemptErr;
          }
        }
      }

      if (!completed) {
        throw lastErr ?? new Error("Gemini stream unavailable.");
      }
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      console.error(
        `[gemini/stream] all fallback models failed (${info.status}): ${info.message}`
      );
      sendEvent("error", { message: info.message, status: info.status });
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

      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: `Analyze the exact writing voice of the following user social posts or scripts. Measure real patterns strictly from these samples; do not invent traits not present in the text.\n\n${joined}`,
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
          ...(model === MODEL_NAME
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }));

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/draft-post", async (req, res) => {
    const {
      samples,
      voiceProfile,
      userMemory,
      tradingFocus,
      contentFormats,
      contentAngles,
      source,
      format,
      topic,
      context,
    } = req.body ?? {};
    const sampleList = Array.isArray(samples) ? samples.filter(Boolean) : [];
    const hasMemory = Boolean(
      userMemory &&
        (userMemory.communicationStyle ||
          userMemory.tradingBackground ||
          (Array.isArray(userMemory.contentAngles) && userMemory.contentAngles.length > 0))
    );

    if (sampleList.length === 0 && !hasMemory && !topic) {
      res.status(400).json({
        error: "Provide writing samples or chat context/topic so Henzy can draft accurately.",
      });
      return;
    }

    const fmt = String(format || "tweet").toLowerCase();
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
      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: JSON.stringify({
          task: "Draft authentic creator content (post or video script) strictly tailored to this user's voice, content angles, market focus, and verified portfolio/market context.",
          source,
          format: fmt,
          format_instructions: formatGuide,
          topic,
          trading_focus: tradingFocus,
          preferred_content_formats: contentFormats,
          learned_content_angles: contentAngles,
          verified_context: context,
          voice_profile: voiceProfile,
          user_memory: userMemory,
          user_past_posts: sampleList,
        }),
        config: {
          systemInstruction:
            "You write ONLY in the user's authentic voice extracted from their past posts or learned communication style/content angles (matching sentence length, capitalization, punctuation, emoji/hashtag habits, slang, and rhythm). Follow format_instructions strictly (especially structured script tags when drafting short_script or youtube_script). Never sound like a generic AI or hype marketer. Never fabricate prices, P&L, or news not present in verified_context. Output ONLY the draft text itself with no preamble.",
          ...(model === MODEL_NAME
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }));

      res.json({ draft: (response.text ?? "").trim() });
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/learn-user", async (req, res) => {
    const { messages, currentMemory } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: "Conversation messages array required." });
      return;
    }

    try {
      const ai = getGeminiClient();
      const recentTranscript = messages
        .slice(-12)
        .map(
          (m: { role?: string; text?: string }) =>
            `${String(m.role || "user").toUpperCase()}: ${String(m.text || "").slice(0, 600)}`
        )
        .join("\n");

      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: JSON.stringify({
          task: "Incrementally update the user's living profile based strictly on facts, preferences, speech habits, trading background, content formats, content angles, and experiences revealed in the transcript.",
          existing_memory: currentMemory ?? {},
          recent_transcript: recentTranscript,
        }),
        config: {
          systemInstruction:
            "You are Henzy's memory synthesizer. Merge new details from the user's messages into existing_memory without overwriting valid existing facts unless the user corrected them. Never invent or hallucinate traits not supported by the transcript. Pay special attention to what type of content they create (X posts, threads, TikTok/Reels scripts, YouTube scripts, newsletters, trade recaps) and their niche angles. Keep arrays concise (max 8 items, short concrete phrases).",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              preferredName: {
                type: Type.STRING,
                description: "Name or handle if user shared one, else empty string.",
              },
              tradingBackground: {
                type: Type.STRING,
                description:
                  "1-2 sentence summary of their Solana DEX trading experience, focus (memes/new launches/SOL spot), time horizon, and style.",
              },
              communicationStyle: {
                type: Type.STRING,
                description:
                  "How they talk: tone, directness, slang, detail vs brevity preference.",
              },
              likesAndPreferences: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "What they enjoy, prefer, or ask for repeatedly.",
              },
              dislikesOrAvoid: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Things they dislike, avoid, or push back against.",
              },
              memorableExperiences: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  "Specific trading wins, rug scars, losses, or stories they shared.",
              },
              favoriteAssets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Solana tokens or DEX pairs they trade or follow.",
              },
              contentAngles: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Specific topics, hooks, or angles they create content around.",
              },
              contentFormats: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  "Formats they make e.g. X posts, threads, short video scripts, YouTube scripts, newsletter, trade recaps.",
              },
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
          ...(model === MODEL_NAME
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }), { preferLightPrimary: true });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/proactive-scan", async (req, res) => {
    const {
      candidates,
      portfolio,
      mandate,
      userMemory,
      tradingFocus,
      walletSummary,
      isInitialGreeting,
    } = req.body ?? {};
    if (!Array.isArray(candidates) || candidates.length === 0) {
      res.status(400).json({ error: "Live market candidates array required." });
      return;
    }

    const focusLabel =
      tradingFocus === "meme"
        ? "SOLANA MEMES & NEW LAUNCHES ONLY (Solana SPL tokens, DexScreener pairs & boosts, Jupiter paper swaps)"
        : tradingFocus === "spot"
          ? "SOLANA CORE SPOT DEX ONLY (SOL, JUP, RAY, PYTH, JTO spot pools)"
          : "FULL SOLANA DEX DESK (New Solana launches, SPL Memes, and Solana Core Spot)";

    try {
      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: JSON.stringify({
          task: isInitialGreeting
            ? `Open the Solana DEX session proactively by texting the user first with the sharpest mandate-compliant setup or linked-wallet holding audit tailored strictly to their desk focus (${focusLabel}).`
            : `Evaluate the live Solana DEX market signal and linked wallet context below (filtered for ${focusLabel}) and decide if it warrants proactively texting the user with a concise, disciplined trade setup or wallet rug/risk alert.`,
          trading_focus: tradingFocus || "all",
          linked_solana_wallet: walletSummary ?? null,
          live_candidates: candidates,
          paper_portfolio: portfolio,
          mandate_rules: mandate,
          user_memory: userMemory,
        }),
        config: {
          systemInstruction:
            "You are Henzy — a sharp, skeptical Solana DEX anti-rug mentor texting the user first when you spot a real DEX setup, new launch risk, or wallet concentration issue. Sound like a real trench mentor with personality (direct, disciplined on rug risk, zero hype). HARD RULES: Respect trading_focus strictly ('meme' -> ONLY Solana SPL memes/launches; 'spot' -> ONLY Solana core spot DEX pairs; zero leveraged perps). If linked_solana_wallet has riskFlags or oversized/unindexed SPL exposure, call it out and tell the user they can click Scan on any CA for a full rug audit. Paper trading only; NEVER promise returns; NEVER invent prices or balances; ALWAYS respect mandate_rules; include 'Data by CoinGecko API' and end with 'Your call.' Keep message tight (3-4 short lines).",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              shouldAlert: {
                type: Type.BOOLEAN,
                description:
                  "True if there is a worthwhile opportunity, setup, or wallet risk review to send now.",
              },
              coinId: {
                type: Type.STRING,
                description: "CoinGecko ID or Solana mint identifier of the featured asset.",
              },
              symbol: {
                type: Type.STRING,
                description: "Uppercase ticker symbol (e.g. SOL, BONK, WIF, JUP).",
              },
              side: {
                type: Type.STRING,
                description: "'buy' or 'sell'.",
              },
              marketKind: {
                type: Type.STRING,
                description: "One of: meme, spot",
              },
              suggestedUsd: {
                type: Type.NUMBER,
                description:
                  "Mandate-compliant suggested paper USD size (0 if watch-only, high rug risk, or cap reached).",
              },
              headline: {
                type: Type.STRING,
                description: "Short 4-7 word title of the setup or risk alert.",
              },
              signalType: {
                type: Type.STRING,
                description:
                  "One of: pullback, momentum, position_review, watchlist",
              },
              message: {
                type: Type.STRING,
                description:
                  "The exact proactive chat message from Henzy citing real price/24h%/mandate check and ending with 'Your call.'",
              },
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
          ...(model === MODEL_NAME
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      }), { preferLightPrimary: true });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err: unknown) {
      const info = formatGeminiError(err);
      res.status(info.status).json({ error: info.message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        port: PORT,
        ws: { server: httpServer },
      },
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

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Henzy server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
