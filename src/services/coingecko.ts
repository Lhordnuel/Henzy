import type { CoinMarketItem, SolanaRadarItem } from "../types/henzy";

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";
const PRICE_CACHE_KEY = "henzy_price_cache_v1";
const ENDPOINT_CACHE_KEY = "henzy_cg_endpoint_cache_v1";
const CACHE_TTL_MS = 60_000;
const STALE_THRESHOLD_MS = 5 * 60 * 1000;

const TICKER_TO_ID: Record<string, string> = {
  btc: "bitcoin",
  bitcoin: "bitcoin",
  eth: "ethereum",
  ethereum: "ethereum",
  sol: "solana",
  solana: "solana",
  usdc: "usd-coin",
  "usd-coin": "usd-coin",
  usdt: "tether",
  tether: "tether",
  jup: "jupiter-exchange-solana",
  jupiter: "jupiter-exchange-solana",
  bonk: "bonk",
  wif: "dogwifcoin",
  dogwifhat: "dogwifcoin",
  sui: "sui",
  avax: "avalanche-2",
  doge: "dogecoin",
  xrp: "ripple",
  ada: "cardano",
  link: "chainlink",
  bnb: "binancecoin",
  arb: "arbitrum",
  op: "optimism",
  ray: "raydium",
  pyth: "pyth-network",
  jto: "jito-governance-token",
  rndr: "render-token",
  render: "render-token",
  popcat: "popcat",
  pengu: "pudgy-penguins",
  fartcoin: "fartcoin",
  msol: "msol",
  jitosol: "jito-staked-sol",
  bsol: "blazestake-staked-sol",
  orca: "orca",
  drift: "drift-protocol",
  mew: "cat-in-a-dogs-world",
  kmno: "kamino",
  hnt: "helium",
};

const dynamicIdAliases = new Map<string, string>();

export function normalizeCoinId(input: string): string {
  const clean = input.trim().toLowerCase();
  return TICKER_TO_ID[clean] || dynamicIdAliases.get(clean) || clean;
}

export async function resolveCoinGeckoToken(query: string): Promise<{
  id: string;
  symbol: string;
  name: string;
  mint?: string;
} | null> {
  const q = query.trim();
  if (!q) return null;

  const known = TICKER_TO_ID[q.toLowerCase()] || dynamicIdAliases.get(q.toLowerCase());
  if (known) {
    try {
      const mkt = await fetchCoinMarketData([known]);
      if (mkt.coins[0]) {
        return {
          id: mkt.coins[0].id,
          symbol: mkt.coins[0].symbol,
          name: mkt.coins[0].name,
        };
      }
    } catch {
      // continue to dynamic lookup
    }
  }

  const isSolanaMint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);
  if (isSolanaMint) {
    try {
      const { data } = await fetchCoinGeckoJson<{
        id?: string;
        symbol?: string;
        name?: string;
      }>(`/coins/solana/contract/${encodeURIComponent(q)}`);
      if (data?.id) {
        dynamicIdAliases.set(q.toLowerCase(), data.id);
        if (data.symbol) {
          dynamicIdAliases.set(data.symbol.toLowerCase(), data.id);
        }
        return {
          id: data.id,
          symbol: (data.symbol || q).toUpperCase(),
          name: data.name || data.symbol || q,
          mint: q,
        };
      }
    } catch {
      // fall through to /search
    }
  }

  try {
    const { data } = await fetchCoinGeckoJson<{
      coins?: Array<{
        id: string;
        symbol: string;
        name: string;
        market_cap_rank?: number | null;
      }>;
    }>(`/search?query=${encodeURIComponent(q)}`);

    const matches = data?.coins ?? [];
    if (matches.length === 0) return null;

    const lower = q.toLowerCase();
    const sorted = [...matches].sort((a, b) => {
      const exactA = a.symbol.toLowerCase() === lower || a.id.toLowerCase() === lower ? 1 : 0;
      const exactB = b.symbol.toLowerCase() === lower || b.id.toLowerCase() === lower ? 1 : 0;
      if (exactA !== exactB) return exactB - exactA;
      const rankA = a.market_cap_rank ?? 999999;
      const rankB = b.market_cap_rank ?? 999999;
      return rankA - rankB;
    });

    const top = sorted[0];
    dynamicIdAliases.set(lower, top.id);
    dynamicIdAliases.set(top.symbol.toLowerCase(), top.id);
    return {
      id: top.id,
      symbol: top.symbol.toUpperCase(),
      name: top.name,
    };
  } catch {
    return null;
  }
}

export async function fetchSolanaTokenPriceByMint(mint: string): Promise<{
  source: string;
  price: number;
  market_cap: number;
  volume_24h: number;
  change_24h: number;
} | null> {
  const clean = mint.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) return null;
  try {
    const { data } = await fetchCoinGeckoJson<
      Record<
        string,
        {
          usd?: number;
          usd_market_cap?: number;
          usd_24h_vol?: number;
          usd_24h_change?: number;
        }
      >
    >(
      `/simple/token_price/solana?contract_addresses=${encodeURIComponent(clean)}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true`
    );
    const entry = data?.[clean] ?? Object.values(data ?? {})[0];
    if (!entry || typeof entry.usd !== "number") return null;
    return {
      source: "Data by CoinGecko API",
      price: entry.usd,
      market_cap: entry.usd_market_cap ?? 0,
      volume_24h: entry.usd_24h_vol ?? 0,
      change_24h: entry.usd_24h_change ?? 0,
    };
  } catch {
    return null;
  }
}

export async function fetchSolanaTokensBatchPrices(mints: string[]): Promise<{
  source: string;
  fetched_at: string;
  pricesByMint: Record<
    string,
    {
      priceUsd: number;
      marketCapUsd: number;
      volume24hUsd: number;
      change24hPct: number;
    }
  >;
}> {
  const validMints = Array.from(
    new Set(
      mints
        .map((m) => m.trim())
        .filter((m) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m))
    )
  ).slice(0, 25);

  if (validMints.length === 0) {
    return {
      source: "Data by CoinGecko API",
      fetched_at: new Date().toISOString(),
      pricesByMint: {},
    };
  }

  try {
    const { data, fetchedAt } = await fetchCoinGeckoJson<
      Record<
        string,
        {
          usd?: number;
          usd_market_cap?: number;
          usd_24h_vol?: number;
          usd_24h_change?: number;
        }
      >
    >(
      `/simple/token_price/solana?contract_addresses=${encodeURIComponent(validMints.join(","))}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true`
    );

    const pricesByMint: Record<
      string,
      {
        priceUsd: number;
        marketCapUsd: number;
        volume24hUsd: number;
        change24hPct: number;
      }
    > = {};

    const lowerLookup = new Map<string, string>();
    for (const m of validMints) lowerLookup.set(m.toLowerCase(), m);

    for (const [k, v] of Object.entries(data ?? {})) {
      if (!v || typeof v.usd !== "number") continue;
      const canonical = lowerLookup.get(k.toLowerCase()) || k;
      pricesByMint[canonical] = {
        priceUsd: v.usd,
        marketCapUsd: v.usd_market_cap ?? 0,
        volume24hUsd: v.usd_24h_vol ?? 0,
        change24hPct: v.usd_24h_change ?? 0,
      };
    }

    return {
      source: "Data by CoinGecko API",
      fetched_at: new Date(fetchedAt).toISOString(),
      pricesByMint,
    };
  } catch {
    return {
      source: "Data by CoinGecko API",
      fetched_at: new Date().toISOString(),
      pricesByMint: {},
    };
  }
}

export async function fetchSolanaRadarData(): Promise<{
  source: string;
  fetched_at: string;
  items: SolanaRadarItem[];
}> {
  const CORE_SOLANA_IDS = [
    "solana",
    "jupiter-exchange-solana",
    "bonk",
    "dogwifcoin",
    "popcat",
    "pudgy-penguins",
    "fartcoin",
    "raydium",
    "pyth-network",
    "jito-governance-token",
    "orca",
    "drift-protocol",
  ];
  const MEME_IDS = new Set([
    "bonk",
    "dogwifcoin",
    "popcat",
    "pudgy-penguins",
    "fartcoin",
    "cat-in-a-dogs-world",
  ]);

  interface RawCgMarket {
    id: string;
    symbol: string;
    name: string;
    current_price: number;
    market_cap: number;
    market_cap_rank?: number | null;
    total_volume: number;
    price_change_percentage_24h: number | null;
  }

  const [trendingRes, solCategoryRes, coreRes] = await Promise.all([
    fetchTrendingCoins().catch(() => null),
    fetchCoinGeckoJson<RawCgMarket[]>(
      `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=15&page=1&price_change_percentage=24h`
    ).catch(() => null),
    fetchCoinMarketData(CORE_SOLANA_IDS).catch(() => null),
  ]);

  const byId = new Map<string, SolanaRadarItem>();

  for (const row of solCategoryRes?.data ?? []) {
    if (!row?.id || typeof row.current_price !== "number") continue;
    byId.set(row.id, {
      id: row.id,
      symbol: row.symbol.toUpperCase(),
      name: row.name,
      priceUsd: row.current_price,
      change24hPct: row.price_change_percentage_24h ?? 0,
      volume24hUsd: row.total_volume ?? 0,
      marketCapUsd: row.market_cap ?? 0,
      marketCapRank: row.market_cap_rank ?? null,
      category: MEME_IDS.has(row.id) ? "meme" : "solana_ecosystem",
    });
  }

  for (const row of coreRes?.coins ?? []) {
    if (!byId.has(row.id)) {
      byId.set(row.id, {
        id: row.id,
        symbol: row.symbol.toUpperCase(),
        name: row.name,
        priceUsd: row.price,
        change24hPct: row.change_24h ?? 0,
        volume24hUsd: row.volume_24h ?? 0,
        marketCapUsd: row.market_cap ?? 0,
        marketCapRank: null,
        category: MEME_IDS.has(row.id) ? "meme" : "solana_ecosystem",
      });
    }
  }

  const trendingCoins = trendingRes?.coins ?? [];
  const missingTrendingIds = trendingCoins
    .map((c) => c.id)
    .filter((id) => !byId.has(id))
    .slice(0, 7);

  if (missingTrendingIds.length > 0) {
    const trendingMkt = await fetchCoinMarketData(missingTrendingIds).catch(
      () => null
    );
    for (const c of trendingMkt?.coins ?? []) {
      const tMeta = trendingCoins.find((t) => t.id === c.id);
      byId.set(c.id, {
        id: c.id,
        symbol: c.symbol.toUpperCase(),
        name: c.name,
        priceUsd: c.price,
        change24hPct: c.change_24h ?? 0,
        volume24hUsd: c.volume_24h ?? 0,
        marketCapUsd: c.market_cap ?? 0,
        marketCapRank: tMeta?.market_cap_rank ?? null,
        category: "trending",
        isTrending: true,
      });
    }
  }

  for (const t of trendingCoins) {
    const existing = byId.get(t.id);
    if (existing) {
      existing.isTrending = true;
      if (!existing.marketCapRank && t.market_cap_rank) {
        existing.marketCapRank = t.market_cap_rank;
      }
    }
  }

  const items = Array.from(byId.values()).sort((a, b) => {
    const trendScore = (b.isTrending ? 1 : 0) - (a.isTrending ? 1 : 0);
    if (trendScore !== 0) return trendScore;
    return b.volume24hUsd - a.volume24hUsd;
  });

  return {
    source: "Data by CoinGecko API",
    fetched_at: new Date().toISOString(),
    items,
  };
}

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<{ data: unknown; fetchedAt: number; isStale: boolean }>>();

function readPersistentEndpointCache<T>(endpoint: string): CacheEntry<T> | null {
  try {
    const raw = localStorage.getItem(ENDPOINT_CACHE_KEY);
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, CacheEntry<T>>;
    return all[endpoint] ?? null;
  } catch {
    return null;
  }
}

function writePersistentEndpointCache<T>(endpoint: string, entry: CacheEntry<T>) {
  try {
    const raw = localStorage.getItem(ENDPOINT_CACHE_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, CacheEntry<unknown>>) : {};
    all[endpoint] = entry;
    localStorage.setItem(ENDPOINT_CACHE_KEY, JSON.stringify(all));
  } catch {
    // ignore quota errors
  }
}

function getApiKey(): string | null {
  const key = import.meta.env.VITE_COINGECKO_KEY;
  if (
    typeof key === "string" &&
    key.trim().length > 0 &&
    !key.trim().startsWith("MY_")
  ) {
    return key.trim();
  }
  return null;
}

export function getCachedPriceMap(): { prices: Record<string, number>; fetchedAt: string | null } {
  try {
    const raw = localStorage.getItem(PRICE_CACHE_KEY);
    if (!raw) return { prices: {}, fetchedAt: null };
    return JSON.parse(raw);
  } catch {
    return { prices: {}, fetchedAt: null };
  }
}

function updateCachedPrices(items: CoinMarketItem[], fetchedAtIso: string) {
  try {
    const current = getCachedPriceMap();
    const updated = { ...current.prices };
    for (const item of items) {
      if (typeof item.price === "number" && Number.isFinite(item.price)) {
        updated[item.id] = item.price;
      }
    }
    localStorage.setItem(
      PRICE_CACHE_KEY,
      JSON.stringify({ prices: updated, fetchedAt: fetchedAtIso })
    );
  } catch {
    // ignore storage quota errors
  }
}

async function fetchCoinGeckoJson<T>(endpoint: string): Promise<{ data: T; fetchedAt: number; isStale: boolean }> {
  const now = Date.now();
  const cached =
    (memoryCache.get(endpoint) as CacheEntry<T> | undefined) ??
    readPersistentEndpointCache<T>(endpoint) ??
    undefined;

  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    memoryCache.set(endpoint, cached);
    return {
      data: cached.data,
      fetchedAt: cached.fetchedAt,
      isStale: now - cached.fetchedAt > STALE_THRESHOLD_MS,
    };
  }

  const existingInFlight = inFlightRequests.get(endpoint);
  if (existingInFlight) {
    return existingInFlight as Promise<{ data: T; fetchedAt: number; isStale: boolean }>;
  }

  const task = (async (): Promise<{ data: T; fetchedAt: number; isStale: boolean }> => {
    try {
      const proxyRes = await fetch(
        `/api/coingecko?path=${encodeURIComponent(endpoint)}`
      ).catch(() => null);

      if (proxyRes && proxyRes.ok) {
        const proxyPayload = (await proxyRes.json()) as {
          data: T;
          fetchedAt: number;
        };
        const entry = {
          data: proxyPayload.data,
          fetchedAt: proxyPayload.fetchedAt || Date.now(),
        };
        memoryCache.set(endpoint, entry);
        writePersistentEndpointCache(endpoint, entry);
        return {
          data: entry.data,
          fetchedAt: entry.fetchedAt,
          isStale: Date.now() - entry.fetchedAt > STALE_THRESHOLD_MS,
        };
      }

      const apiKey = getApiKey();
      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      if (apiKey) {
        headers["x-cg-demo-api-key"] = apiKey;
      }

      let res = await fetch(`${COINGECKO_BASE}${endpoint}`, { headers });

      // If configured key was rejected with 400/401/403, fall back to public endpoint
      if ((res.status === 400 || res.status === 401 || res.status === 403) && apiKey) {
        res = await fetch(`${COINGECKO_BASE}${endpoint}`, {
          headers: { Accept: "application/json" },
        });
      }

      if (!res.ok) {
        throw new Error(`CoinGecko API returned HTTP ${res.status}`);
      }

      const data = (await res.json()) as T;
      const fetchedAt = Date.now();
      const entry = { data, fetchedAt };
      memoryCache.set(endpoint, entry);
      writePersistentEndpointCache(endpoint, entry);
      return { data, fetchedAt, isStale: false };
    } catch (err) {
      if (cached) {
        const age = Date.now() - cached.fetchedAt;
        return {
          data: cached.data,
          fetchedAt: cached.fetchedAt,
          isStale: age > STALE_THRESHOLD_MS,
        };
      }
      throw err;
    } finally {
      inFlightRequests.delete(endpoint);
    }
  })();

  inFlightRequests.set(endpoint, task);
  return task;
}

export async function fetchCoinMarketData(rawIds: string[]): Promise<{
  source: string;
  fetched_at: string;
  is_stale: boolean;
  coins: CoinMarketItem[];
}> {
  const normalized = Array.from(
    new Set(rawIds.map(normalizeCoinId).filter(Boolean))
  );
  if (normalized.length === 0) {
    return {
      source: "Data by CoinGecko API",
      fetched_at: new Date().toISOString(),
      is_stale: false,
      coins: [],
    };
  }

  const idsParam = encodeURIComponent(normalized.join(","));
  const endpoint = `/coins/markets?vs_currency=usd&ids=${idsParam}&price_change_percentage=24h`;

  interface RawCgMarket {
    id: string;
    symbol: string;
    name: string;
    current_price: number;
    market_cap: number;
    total_volume: number;
    price_change_percentage_24h: number | null;
  }

  const { data, fetchedAt, isStale } = await fetchCoinGeckoJson<RawCgMarket[]>(endpoint);
  const fetchedAtIso = new Date(fetchedAt).toISOString();

  const coins: CoinMarketItem[] = data.map((row) => ({
    id: row.id,
    symbol: row.symbol.toUpperCase(),
    name: row.name,
    price: row.current_price ?? 0,
    market_cap: row.market_cap ?? 0,
    volume_24h: row.total_volume ?? 0,
    change_24h: row.price_change_percentage_24h ?? 0,
  }));

  // Resolve long-tail queries / Solana mints that aren't in TICKER_TO_ID
  const foundIds = new Set(coins.map((c) => c.id.toLowerCase()));
  const unresolved = normalized.filter((id) => !foundIds.has(id.toLowerCase()));
  if (unresolved.length > 0 && unresolved.length <= 3) {
    const resolvedIds: string[] = [];
    for (const raw of unresolved) {
      const hit = await resolveCoinGeckoToken(raw).catch(() => null);
      if (hit?.id && !foundIds.has(hit.id.toLowerCase())) {
        resolvedIds.push(hit.id);
      }
    }
    if (resolvedIds.length > 0) {
      const extraRes = await fetchCoinGeckoJson<RawCgMarket[]>(
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(resolvedIds.join(","))}&price_change_percentage=24h`
      ).catch(() => null);
      if (extraRes?.data) {
        for (const row of extraRes.data) {
          coins.push({
            id: row.id,
            symbol: row.symbol.toUpperCase(),
            name: row.name,
            price: row.current_price ?? 0,
            market_cap: row.market_cap ?? 0,
            volume_24h: row.total_volume ?? 0,
            change_24h: row.price_change_percentage_24h ?? 0,
          });
        }
      }
    }
  }

  updateCachedPrices(coins, fetchedAtIso);

  return {
    source: "Data by CoinGecko API",
    fetched_at: fetchedAtIso,
    is_stale: isStale,
    coins,
  };
}

export async function fetchHistoricalPrices(
  rawCoinId: string,
  days: number
): Promise<{
  source: string;
  fetched_at: string;
  is_stale: boolean;
  coin_id: string;
  days: number;
  prices: Array<[number, number]>;
  volumes: Array<[number, number]>;
}> {
  const coinId = normalizeCoinId(rawCoinId);
  const requestedDays = Math.max(1, Math.round(days || 30));
  const cgDaysParam: string | number =
    requestedDays > 365 ? "max" : requestedDays;
  const endpoint = `/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${cgDaysParam}`;

  interface RawChart {
    prices: Array<[number, number]>;
    total_volumes: Array<[number, number]>;
  }

  const { data, fetchedAt, isStale } = await fetchCoinGeckoJson<RawChart>(endpoint);

  let prices = data.prices ?? [];
  let volumes = data.total_volumes ?? [];
  if (requestedDays > 365 && requestedDays <= 1825 && prices.length > 0) {
    const cutoff = Date.now() - requestedDays * 86_400_000;
    const slicedPrices = prices.filter(([ts]) => ts >= cutoff);
    if (slicedPrices.length >= 30) {
      prices = slicedPrices;
      volumes = volumes.filter(([ts]) => ts >= cutoff);
    }
  }

  return {
    source: "Data by CoinGecko API",
    fetched_at: new Date(fetchedAt).toISOString(),
    is_stale: isStale,
    coin_id: coinId,
    days: requestedDays,
    prices,
    volumes,
  };
}

export interface OhlcCandle {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

const lastGoodOhlcCache = new Map<
  string,
  {
    source: string;
    fetched_at: string;
    is_stale: boolean;
    coin_id: string;
    candles: OhlcCandle[];
    hasMore?: boolean;
  }
>();

export async function fetchEarlierOhlcPage(params: {
  coinId: string;
  days: number;
  beforeTs: number;
  symbol?: string;
  mint?: string;
}): Promise<{
  source: string;
  candles: OhlcCandle[];
  hasMore: boolean;
}> {
  const coinId = normalizeCoinId(params.coinId);
  const qs = new URLSearchParams({
    coinId,
    days: String(Math.max(1, Math.round(params.days || 7))),
    before: String(Math.floor(params.beforeTs)),
  });
  if (params.symbol) qs.set("symbol", params.symbol);
  if (params.mint) qs.set("mint", params.mint);

  try {
    const res = await fetch(`/api/klines?${qs.toString()}`);
    if (!res.ok) {
      return { source: "klines", candles: [], hasMore: false };
    }
    const payload = (await res.json()) as {
      source?: string;
      candles?: OhlcCandle[];
      hasMore?: boolean;
    };
    const older = Array.isArray(payload.candles)
      ? payload.candles.filter((c) => c.ts < params.beforeTs)
      : [];
    return {
      source: payload.source || "Live OHLCV Feed",
      candles: older,
      hasMore: Boolean(payload.hasMore && older.length > 0),
    };
  } catch {
    return { source: "klines", candles: [], hasMore: false };
  }
}

export async function fetchHistoricalOhlc(
  rawCoinId: string,
  days: number,
  options?: { symbol?: string; mint?: string }
): Promise<{
  source: string;
  fetched_at: string;
  is_stale: boolean;
  coin_id: string;
  candles: OhlcCandle[];
  hasMore?: boolean;
}> {
  const coinId = normalizeCoinId(rawCoinId);
  const allowed = [1, 7, 14, 30, 90, 180, 365, 1825, 9999];
  const targetDays =
    allowed.find((d) => d >= days) ?? allowed[allowed.length - 1];
  const cacheKey = `${coinId}:${targetDays}:${options?.mint || ""}`;

  // 1. Try high-resolution exchange / Solana DEX OHLCV candles via /api/klines
  try {
    const qs = new URLSearchParams({
      coinId,
      days: String(targetDays),
    });
    if (options?.symbol) qs.set("symbol", options.symbol);
    if (options?.mint) qs.set("mint", options.mint);
    const kRes = await fetch(`/api/klines?${qs.toString()}`).catch(() => null);
    if (kRes && kRes.ok) {
      const kData = (await kRes.json()) as {
        source?: string;
        fetched_at?: string;
        candles?: OhlcCandle[];
        hasMore?: boolean;
      };
      if (Array.isArray(kData.candles) && kData.candles.length >= 10) {
        const payload = {
          source: kData.source || "Live OHLCV Feed",
          fetched_at: kData.fetched_at || new Date().toISOString(),
          is_stale: false,
          coin_id: coinId,
          candles: kData.candles,
          hasMore: kData.hasMore ?? false,
        };
        lastGoodOhlcCache.set(cacheKey, payload);
        return payload;
      }
    }
  } catch {
    // fall through to CoinGecko
  }

  try {
    const cgOhlcDaysParam = targetDays > 365 ? "max" : targetDays;
    const [chartRes, ohlcRes] = await Promise.all([
      fetchHistoricalPrices(coinId, targetDays),
      fetchCoinGeckoJson<Array<[number, number, number, number, number]>>(
        `/coins/${encodeURIComponent(coinId)}/ohlc?vs_currency=usd&days=${cgOhlcDaysParam}`
      ).catch(() => null),
    ]);

    const volumes = chartRes.volumes;
    const findNearestVol = (tsMs: number): number => {
      if (volumes.length === 0) return 0;
      let best = volumes[0][1];
      let bestDiff = Math.abs(volumes[0][0] - tsMs);
      for (let i = 1; i < volumes.length; i++) {
        const diff = Math.abs(volumes[i][0] - tsMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = volumes[i][1];
        }
      }
      return best;
    };

    const ensureUniqueAscending = (raw: OhlcCandle[]): OhlcCandle[] => {
      const sorted = [...raw].sort((a, b) => a.ts - b.ts);
      const out: OhlcCandle[] = [];
      for (const c of sorted) {
        const prev = out[out.length - 1];
        if (prev && Math.floor(prev.ts / 1000) >= Math.floor(c.ts / 1000)) {
          prev.high = Math.max(prev.high, c.high);
          prev.low = Math.min(prev.low, c.low);
          prev.close = c.close;
          prev.volume = Math.max(prev.volume ?? 0, c.volume ?? 0);
        } else {
          out.push({ ...c });
        }
      }
      return out;
    };

    const pts = chartRes.prices;
    let resultCandles: OhlcCandle[] = [];
    let sourceStr = chartRes.source;
    let fetchedAtStr = chartRes.fetched_at;
    let isStale = chartRes.is_stale;
    const maxBuckets = targetDays > 365 ? 320 : 180;

    if (pts.length >= 90 && (!ohlcRes || ohlcRes.data.length < 100)) {
      const targetBars = Math.min(maxBuckets, Math.max(84, Math.floor(pts.length / 2)));
      const chunkSize = Math.max(1, Math.floor(pts.length / targetBars));
      const candles: OhlcCandle[] = [];
      for (let i = 0; i < pts.length; i += chunkSize) {
        const slice = pts.slice(i, i + chunkSize);
        if (slice.length === 0) continue;
        const vals = slice.map((s) => s[1]);
        const prevClose =
          candles.length > 0 ? candles[candles.length - 1].close : vals[0];
        candles.push({
          ts: slice[slice.length - 1][0],
          open: prevClose,
          high: Math.max(prevClose, ...vals),
          low: Math.min(prevClose, ...vals),
          close: vals[vals.length - 1],
          volume: findNearestVol(slice[slice.length - 1][0]),
        });
      }
      resultCandles = ensureUniqueAscending(candles);
    } else if (ohlcRes && Array.isArray(ohlcRes.data) && ohlcRes.data.length >= 4) {
      const cutoff =
        targetDays > 365 && targetDays <= 1825
          ? Date.now() - targetDays * 86_400_000
          : 0;
      const filteredOhlc = cutoff
        ? ohlcRes.data.filter(([ts]) => ts >= cutoff)
        : ohlcRes.data;
      const rawList = filteredOhlc.length >= 12 ? filteredOhlc : ohlcRes.data;
      const candles: OhlcCandle[] = rawList.map(([ts, o, h, l, c]) => ({
        ts,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: findNearestVol(ts),
      }));
      resultCandles = ensureUniqueAscending(candles);
      sourceStr = "Data by CoinGecko API";
      fetchedAtStr = new Date(ohlcRes.fetchedAt).toISOString();
      isStale = ohlcRes.isStale;
    } else {
      const bucketCount = Math.min(maxBuckets, Math.max(24, Math.floor(pts.length / 2)));
      const chunkSize = Math.max(1, Math.floor(pts.length / bucketCount));
      const candles: OhlcCandle[] = [];
      for (let i = 0; i < pts.length; i += chunkSize) {
        const slice = pts.slice(i, i + chunkSize);
        if (slice.length === 0) continue;
        const vals = slice.map((s) => s[1]);
        const prevClose =
          candles.length > 0 ? candles[candles.length - 1].close : vals[0];
        candles.push({
          ts: slice[slice.length - 1][0],
          open: prevClose,
          high: Math.max(prevClose, ...vals),
          low: Math.min(prevClose, ...vals),
          close: vals[vals.length - 1],
          volume: findNearestVol(slice[slice.length - 1][0]),
        });
      }
      resultCandles = ensureUniqueAscending(candles);
    }

    if (resultCandles.length >= 2) {
      const payload = {
        source: sourceStr,
        fetched_at: fetchedAtStr,
        is_stale: isStale,
        coin_id: coinId,
        candles: resultCandles,
        hasMore: false,
      };
      lastGoodOhlcCache.set(cacheKey, payload);
      return payload;
    }

    const cached = lastGoodOhlcCache.get(cacheKey);
    if (cached) {
      return { ...cached, is_stale: true };
    }

    return {
      source: sourceStr,
      fetched_at: fetchedAtStr,
      is_stale: isStale,
      coin_id: coinId,
      candles: resultCandles,
      hasMore: false,
    };
  } catch (err) {
    const cached = lastGoodOhlcCache.get(cacheKey);
    if (cached) {
      return { ...cached, is_stale: true };
    }
    throw err;
  }
}

export async function fetchTrendingCoins(): Promise<{
  source: string;
  fetched_at: string;
  is_stale: boolean;
  coins: Array<{
    id: string;
    symbol: string;
    name: string;
    market_cap_rank: number | null;
    change_24h: number | null;
  }>;
}> {
  interface RawTrending {
    coins: Array<{
      item: {
        id: string;
        symbol: string;
        name: string;
        market_cap_rank: number | null;
        data?: {
          price_change_percentage_24h?: {
            usd?: number;
          };
        };
      };
    }>;
  }

  const { data, fetchedAt, isStale } = await fetchCoinGeckoJson<RawTrending>("/search/trending");

  return {
    source: "Data by CoinGecko API",
    fetched_at: new Date(fetchedAt).toISOString(),
    is_stale: isStale,
    coins: (data.coins ?? []).slice(0, 7).map((entry) => ({
      id: entry.item.id,
      symbol: entry.item.symbol.toUpperCase(),
      name: entry.item.name,
      market_cap_rank: entry.item.market_cap_rank ?? null,
      change_24h: entry.item.data?.price_change_percentage_24h?.usd ?? null,
    })),
  };
}

export async function fetchGlobalMarket(): Promise<{
  source: string;
  fetched_at: string;
  is_stale: boolean;
  total_market_cap_usd: number;
  total_volume_24h_usd: number;
  btc_dominance_pct: number;
  eth_dominance_pct: number;
  market_cap_change_24h_pct: number;
}> {
  interface RawGlobal {
    data: {
      total_market_cap: { usd: number };
      total_volume: { usd: number };
      market_cap_percentage: { btc: number; eth: number };
      market_cap_change_percentage_24h_usd: number;
    };
  }

  const { data, fetchedAt, isStale } = await fetchCoinGeckoJson<RawGlobal>("/global");

  return {
    source: "Data by CoinGecko API",
    fetched_at: new Date(fetchedAt).toISOString(),
    is_stale: isStale,
    total_market_cap_usd: data.data?.total_market_cap?.usd ?? 0,
    total_volume_24h_usd: data.data?.total_volume?.usd ?? 0,
    btc_dominance_pct: data.data?.market_cap_percentage?.btc ?? 0,
    eth_dominance_pct: data.data?.market_cap_percentage?.eth ?? 0,
    market_cap_change_24h_pct: data.data?.market_cap_change_percentage_24h_usd ?? 0,
  };
}
