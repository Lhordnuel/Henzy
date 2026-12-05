import type { CoinMarketItem } from "../types/henzy";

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
};

export function normalizeCoinId(input: string): string {
  const clean = input.trim().toLowerCase();
  return TICKER_TO_ID[clean] || clean;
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

      // If direct browser fetch failed with 400/429/403, try server-side CoinGecko cache proxy
      if (!res.ok) {
        const proxyRes = await fetch(
          `/api/coingecko?path=${encodeURIComponent(endpoint)}`
        ).catch(() => null);

        if (proxyRes && proxyRes.ok) {
          const proxyPayload = (await proxyRes.json()) as {
            data: T;
            fetchedAt: number;
          };
          const entry = { data: proxyPayload.data, fetchedAt: proxyPayload.fetchedAt };
          memoryCache.set(endpoint, entry);
          writePersistentEndpointCache(endpoint, entry);
          return {
            data: entry.data,
            fetchedAt: entry.fetchedAt,
            isStale: Date.now() - entry.fetchedAt > STALE_THRESHOLD_MS,
          };
        }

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
  const clampedDays = Math.max(1, Math.min(365, Math.round(days || 30)));
  const endpoint = `/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${clampedDays}`;

  interface RawChart {
    prices: Array<[number, number]>;
    total_volumes: Array<[number, number]>;
  }

  const { data, fetchedAt, isStale } = await fetchCoinGeckoJson<RawChart>(endpoint);

  return {
    source: "Data by CoinGecko API",
    fetched_at: new Date(fetchedAt).toISOString(),
    is_stale: isStale,
    coin_id: coinId,
    days: clampedDays,
    prices: data.prices ?? [],
    volumes: data.total_volumes ?? [],
  };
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
