import type { JupiterQuoteSummary } from "../types/henzy";

export interface SolanaTokenSpec {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  coinGeckoId?: string;
}

export const SOLANA_MEME_AND_CORE_TOKENS: SolanaTokenSpec[] = [
  {
    symbol: "USDC",
    name: "USD Coin",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    coinGeckoId: "usd-coin",
  },
  {
    symbol: "SOL",
    name: "Wrapped SOL",
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9,
    coinGeckoId: "solana",
  },
  {
    symbol: "JUP",
    name: "Jupiter",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    decimals: 6,
    coinGeckoId: "jupiter-exchange-solana",
  },
  {
    symbol: "BONK",
    name: "Bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    decimals: 5,
    coinGeckoId: "bonk",
  },
  {
    symbol: "WIF",
    name: "dogwifhat",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    decimals: 6,
    coinGeckoId: "dogwifcoin",
  },
  {
    symbol: "POPCAT",
    name: "Popcat",
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    decimals: 9,
    coinGeckoId: "popcat",
  },
  {
    symbol: "PENGU",
    name: "Pudgy Penguins",
    mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    decimals: 6,
    coinGeckoId: "pudgy-penguins",
  },
  {
    symbol: "RAY",
    name: "Raydium",
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    decimals: 6,
    coinGeckoId: "raydium",
  },
  {
    symbol: "FARTCOIN",
    name: "Fartcoin",
    mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    decimals: 6,
    coinGeckoId: "fartcoin",
  },
];

export function resolveSolanaToken(query: string): SolanaTokenSpec | null {
  const clean = query.trim();
  const upper = clean.toUpperCase();
  return (
    SOLANA_MEME_AND_CORE_TOKENS.find(
      (t) => t.symbol === upper || t.mint === clean
    ) ?? null
  );
}

export async function fetchJupiterSwapQuote(params: {
  inputToken: SolanaTokenSpec;
  outputToken: SolanaTokenSpec;
  inAmountUi: number;
  slippageBps?: number;
}): Promise<JupiterQuoteSummary> {
  const { inputToken, outputToken, inAmountUi, slippageBps = 100 } = params;
  const atomicIn = Math.max(
    1,
    Math.round(inAmountUi * Math.pow(10, inputToken.decimals))
  );

  const url = `/api/jupiter/quote?inputMint=${encodeURIComponent(inputToken.mint)}&outputMint=${encodeURIComponent(outputToken.mint)}&amount=${atomicIn}&slippageBps=${slippageBps}`;
  const res = await fetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error || `Jupiter quote failed (${res.status})`
    );
  }

  const { data, quotedAt } = (await res.json()) as {
    data: {
      outAmount: string;
      priceImpactPct?: string | number;
      routePlan?: Array<{ swapInfo?: { label?: string } }>;
    };
    quotedAt: string;
  };

  const outAmountUi =
    Number(data.outAmount || 0) / Math.pow(10, outputToken.decimals);
  const priceImpactPct = Number(data.priceImpactPct || 0) * 100;
  const routeLabels = Array.from(
    new Set(
      (data.routePlan ?? [])
        .map((r) => r.swapInfo?.label)
        .filter((l): l is string => Boolean(l))
    )
  );

  // If input is USDC, effective price per output unit is inAmountUi / outAmountUi
  const effectivePriceUsd =
    inputToken.symbol === "USDC" && outAmountUi > 0
      ? inAmountUi / outAmountUi
      : outputToken.symbol === "USDC" && inAmountUi > 0
        ? outAmountUi / inAmountUi
        : 0;

  return {
    inputSymbol: inputToken.symbol,
    outputSymbol: outputToken.symbol,
    inputMint: inputToken.mint,
    outputMint: outputToken.mint,
    inAmountUi,
    outAmountUi,
    priceImpactPct: Number(priceImpactPct.toFixed(4)),
    effectivePriceUsd,
    routeLabels,
    slippageBps,
    quotedAt,
  };
}
