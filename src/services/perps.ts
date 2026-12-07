import type { PerpMarketItem } from "../types/henzy";

export interface PerpContractSpec {
  baseSymbol: string;
  perpSymbol: string;
  name: string;
  coinId: string;
  defaultLeverage: number;
}

export const PERP_CONTRACTS: PerpContractSpec[] = [
  { baseSymbol: "SOL", perpSymbol: "SOL-PERP", name: "Solana Perp", coinId: "solana", defaultLeverage: 5 },
  { baseSymbol: "JUP", perpSymbol: "JUP-PERP", name: "Jupiter Perp", coinId: "jupiter-exchange-solana", defaultLeverage: 3 },
  { baseSymbol: "WIF", perpSymbol: "WIF-PERP", name: "dogwifhat Perp", coinId: "dogwifcoin", defaultLeverage: 3 },
  { baseSymbol: "BONK", perpSymbol: "BONK-PERP", name: "Bonk Perp", coinId: "bonk", defaultLeverage: 3 },
  { baseSymbol: "PYTH", perpSymbol: "PYTH-PERP", name: "Pyth Perp", coinId: "pyth-network", defaultLeverage: 3 },
  { baseSymbol: "BTC", perpSymbol: "BTC-PERP", name: "Bitcoin Perp", coinId: "bitcoin", defaultLeverage: 5 },
  { baseSymbol: "ETH", perpSymbol: "ETH-PERP", name: "Ethereum Perp", coinId: "ethereum", defaultLeverage: 5 },
  { baseSymbol: "SUI", perpSymbol: "SUI-PERP", name: "Sui Perp", coinId: "sui", defaultLeverage: 3 },
];

let perpCache: { markets: PerpMarketItem[]; fetchedAt: number } | null = null;

export async function fetchPerpMarkets(force = false): Promise<{
  markets: PerpMarketItem[];
  fetchedAt: string;
  source: string;
}> {
  const now = Date.now();
  if (!force && perpCache && now - perpCache.fetchedAt < 20_000) {
    return {
      markets: perpCache.markets,
      fetchedAt: new Date(perpCache.fetchedAt).toISOString(),
      source: "Jupiter Perps Paper · Live Mark & Funding",
    };
  }

  const res = await fetch("/api/perps/markets");
  if (!res.ok) {
    if (perpCache) {
      return {
        markets: perpCache.markets,
        fetchedAt: new Date(perpCache.fetchedAt).toISOString(),
        source: "Jupiter Perps Paper · Live Mark & Funding",
      };
    }
    throw new Error(`Perp telemetry unavailable (${res.status})`);
  }

  const data = (await res.json()) as {
    markets?: PerpMarketItem[];
    fetchedAt?: string;
    source?: string;
  };
  const markets = Array.isArray(data.markets) ? data.markets : [];
  perpCache = { markets, fetchedAt: now };

  return {
    markets,
    fetchedAt: data.fetchedAt || new Date(now).toISOString(),
    source: data.source || "Jupiter Perps Paper · Live Mark & Funding",
  };
}
