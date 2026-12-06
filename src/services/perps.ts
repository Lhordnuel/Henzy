import type { PerpMarketItem } from "../types/henzy";

export interface PerpContractSpec {
  baseSymbol: string;
  perpSymbol: string;
  name: string;
  coinId: string;
  defaultLeverage: number;
}

export const PERP_CONTRACTS: PerpContractSpec[] = [
  { baseSymbol: "BTC", perpSymbol: "BTC-PERP", name: "Bitcoin Perp", coinId: "bitcoin", defaultLeverage: 5 },
  { baseSymbol: "SOL", perpSymbol: "SOL-PERP", name: "Solana Perp", coinId: "solana", defaultLeverage: 5 },
  { baseSymbol: "ETH", perpSymbol: "ETH-PERP", name: "Ethereum Perp", coinId: "ethereum", defaultLeverage: 5 },
  { baseSymbol: "SUI", perpSymbol: "SUI-PERP", name: "Sui Perp", coinId: "sui", defaultLeverage: 3 },
  { baseSymbol: "JUP", perpSymbol: "JUP-PERP", name: "Jupiter Perp", coinId: "jupiter-exchange-solana", defaultLeverage: 3 },
  { baseSymbol: "WIF", perpSymbol: "WIF-PERP", name: "dogwifhat Perp", coinId: "dogwifcoin", defaultLeverage: 3 },
  { baseSymbol: "DOGE", perpSymbol: "DOGE-PERP", name: "Dogecoin Perp", coinId: "dogecoin", defaultLeverage: 3 },
  { baseSymbol: "AVAX", perpSymbol: "AVAX-PERP", name: "Avalanche Perp", coinId: "avalanche-2", defaultLeverage: 3 },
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
      source: "Hyperliquid Live Perp Telemetry",
    };
  }

  const res = await fetch("/api/perps/markets");
  if (!res.ok) {
    if (perpCache) {
      return {
        markets: perpCache.markets,
        fetchedAt: new Date(perpCache.fetchedAt).toISOString(),
        source: "Hyperliquid Live Perp Telemetry",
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
    source: data.source || "Hyperliquid Live Perp Telemetry",
  };
}
