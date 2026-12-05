export interface AlpacaDeskStatus {
  mode: "alpaca_live_paper" | "alpaca_simulated";
  connected: boolean;
  status?: string;
  buyingPower?: number;
  cash?: number;
  equity?: number;
  note: string;
}

export interface AlpacaOrderResponse {
  mode: "alpaca_live_paper" | "alpaca_simulated";
  accepted: boolean;
  orderId: string;
  status?: string;
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
}

export const ALPACA_CRYPTO_PAIRS: Array<{
  pair: string;
  coinId: string;
  symbol: string;
}> = [
  { pair: "BTC/USD", coinId: "bitcoin", symbol: "BTC" },
  { pair: "ETH/USD", coinId: "ethereum", symbol: "ETH" },
  { pair: "SOL/USD", coinId: "solana", symbol: "SOL" },
  { pair: "DOGE/USD", coinId: "dogecoin", symbol: "DOGE" },
  { pair: "AVAX/USD", coinId: "avalanche-2", symbol: "AVAX" },
  { pair: "LINK/USD", coinId: "chainlink", symbol: "LINK" },
];

export async function fetchAlpacaStatus(): Promise<AlpacaDeskStatus> {
  const res = await fetch("/api/alpaca/status");
  if (!res.ok) {
    return {
      mode: "alpaca_simulated",
      connected: false,
      note: "Simulated Alpaca Paper Spot Desk active.",
    };
  }
  return (await res.json()) as AlpacaDeskStatus;
}

export async function submitAlpacaPaperOrder(params: {
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
}): Promise<AlpacaOrderResponse> {
  const pairSymbol = params.symbol.includes("/")
    ? params.symbol.toUpperCase()
    : `${params.symbol.toUpperCase()}/USD`;

  const res = await fetch("/api/alpaca/order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      symbol: pairSymbol,
      side: params.side,
      notionalUsd: params.notionalUsd,
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (payload as { error?: string }).error ||
        `Alpaca paper order failed (${res.status})`
    );
  }
  return payload as AlpacaOrderResponse;
}
