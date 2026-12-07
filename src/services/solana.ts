import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import type { WalletContextData, WalletTokenBalance } from "../types/henzy";
import {
  fetchCoinMarketData,
  fetchSolanaTokensBatchPrices,
} from "./coingecko";
import { loadMandate, loadOnboarding } from "./storage";

const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
);

const KNOWN_MINTS: Record<string, { symbol: string; coinId?: string; name?: string }> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", coinId: "usd-coin", name: "USD Coin" },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", coinId: "tether", name: "Tether" },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: "JUP", coinId: "jupiter-exchange-solana", name: "Jupiter" },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: "BONK", coinId: "bonk", name: "Bonk" },
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: { symbol: "WIF", coinId: "dogwifcoin", name: "dogwifhat" },
  "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr": { symbol: "POPCAT", coinId: "popcat", name: "Popcat" },
  "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv": { symbol: "PENGU", coinId: "pudgy-penguins", name: "Pudgy Penguins" },
  "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump": { symbol: "FARTCOIN", coinId: "fartcoin", name: "Fartcoin" },
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: "mSOL", coinId: "msol", name: "Marinade staked SOL" },
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { symbol: "jitoSOL", coinId: "jito-staked-sol", name: "Jito Staked SOL" },
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: { symbol: "bSOL", coinId: "blazestake-staked-sol", name: "BlazeStake Staked SOL" },
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": { symbol: "RAY", coinId: "raydium", name: "Raydium" },
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: { symbol: "PYTH", coinId: "pyth-network", name: "Pyth Network" },
  jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: { symbol: "JTO", coinId: "jito-governance-token", name: "Jito" },
  rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof: { symbol: "RENDER", coinId: "render-token", name: "Render" },
  orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE: { symbol: "ORCA", coinId: "orca", name: "Orca" },
  DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7: { symbol: "DRIFT", coinId: "drift-protocol", name: "Drift Protocol" },
  MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5: { symbol: "MEW", coinId: "cat-in-a-dogs-world", name: "cat in a dogs world" },
  KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS: { symbol: "KMNO", coinId: "kamino", name: "Kamino" },
  So11111111111111111111111111111111111111112: { symbol: "WSOL", coinId: "solana", name: "Wrapped SOL" },
};

const RPC_ENDPOINTS = [
  import.meta.env.VITE_SOLANA_RPC_URL || "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];

let latestWalletState: WalletContextData = {
  connected: false,
  address: null,
  sol: 0,
  tokens: [],
  read_only: true,
  fetched_at: new Date().toISOString(),
  note: "No Solana wallet linked.",
};

let activePublicKey: PublicKey | null = null;

export function setActiveSolanaPublicKey(pk: PublicKey | null) {
  activePublicKey = pk;
  if (!pk) {
    latestWalletState = {
      connected: false,
      address: null,
      sol: 0,
      tokens: [],
      read_only: true,
      fetched_at: new Date().toISOString(),
      note: "No Solana wallet linked.",
    };
  }
}

export function getEffectiveSolanaPublicKey(): PublicKey | null {
  if (activePublicKey) return activePublicKey;
  const savedAddr = loadOnboarding().walletAddress?.trim();
  if (savedAddr && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(savedAddr)) {
    try {
      return new PublicKey(savedAddr);
    } catch {
      return null;
    }
  }
  return null;
}

export function getLatestWalletContextSnapshot(): WalletContextData {
  return latestWalletState;
}

export async function enrichSolanaWalletAudit(
  rawWallet: WalletContextData
): Promise<WalletContextData> {
  if (!rawWallet.connected || !rawWallet.address) {
    return rawWallet;
  }

  const mandate = loadMandate();
  const tokens = rawWallet.tokens.map((t) => {
    const known = KNOWN_MINTS[t.mint];
    return {
      ...t,
      symbol: known?.symbol || t.symbol,
      coinId: t.coinId || known?.coinId,
      name: t.name || known?.name,
    };
  });

  const mints = tokens.map((t) => t.mint);
  const [solMarketRes, batchTokenRes] = await Promise.all([
    fetchCoinMarketData(["solana"]).catch(() => null),
    fetchSolanaTokensBatchPrices(mints).catch(() => null),
  ]);

  const solMarket = solMarketRes?.coins?.[0];
  const solPriceUsd = solMarket?.price ?? 0;
  const solChange24hPct = solMarket?.change_24h ?? 0;
  const solUsdValue = Number((rawWallet.sol * solPriceUsd).toFixed(2));
  const pricesByMint = batchTokenRes?.pricesByMint ?? {};

  // For up to 3 SPL tokens missing CoinGecko pricing OR non-stable tokens, check DexScreener liquidity quickly
  const dexChecks = new Map<
    string,
    { priceUsd: number; liquidityUsd: number; fdvUsd: number; symbol?: string; name?: string }
  >();
  const candidateMintsForDex = tokens
    .filter((t) => t.symbol !== "USDC" && t.symbol !== "USDT")
    .slice(0, 3);

  await Promise.all(
    candidateMintsForDex.map(async (tok) => {
      try {
        const res = await fetch(
          `/api/memes/research?q=${encodeURIComponent(tok.mint)}`
        );
        if (!res.ok) return;
        const payload = (await res.json()) as {
          found?: boolean;
          pair?: {
            baseToken?: { symbol?: string; name?: string };
            priceUsd?: string;
            liquidity?: { usd?: number };
            fdv?: number;
          };
        };
        if (payload.found && payload.pair) {
          dexChecks.set(tok.mint, {
            priceUsd: Number(payload.pair.priceUsd || 0),
            liquidityUsd: Number(payload.pair.liquidity?.usd || 0),
            fdvUsd: Number(payload.pair.fdv || 0),
            symbol: payload.pair.baseToken?.symbol,
            name: payload.pair.baseToken?.name,
          });
        }
      } catch {
        // best-effort enrichment
      }
    })
  );

  const enrichedTokens: WalletTokenBalance[] = tokens.map((tok) => {
    const cg = pricesByMint[tok.mint];
    const dex = dexChecks.get(tok.mint);
    const isStable =
      tok.mint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" ||
      tok.mint === "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
    const priceUsd =
      cg?.priceUsd ?? dex?.priceUsd ?? (isStable ? 1 : 0);
    const usdValue = priceUsd > 0 ? Number((tok.amount * priceUsd).toFixed(2)) : 0;
    const liquidityUsd = dex?.liquidityUsd;
    const fdvUsd = dex?.fdvUsd;

    let riskLevel: WalletTokenBalance["riskLevel"] = "verified";
    let riskNote = "Indexed on CoinGecko";

    if (isStable || KNOWN_MINTS[tok.mint]) {
      riskLevel = "verified";
      riskNote = isStable ? "Canonical Solana stablecoin" : "Verified Solana asset on CoinGecko";
    } else if (!cg && !dex) {
      riskLevel = "high_risk";
      riskNote = "Unindexed on CoinGecko & no active DEX pool found";
    } else if (liquidityUsd !== undefined && liquidityUsd < 40_000) {
      riskLevel = "high_risk";
      riskNote = `Thin DEX liquidity ($${Math.round(liquidityUsd).toLocaleString()})`;
    } else if (!cg || (liquidityUsd !== undefined && liquidityUsd < 200_000)) {
      riskLevel = "caution";
      riskNote = !cg
        ? "Not indexed in CoinGecko Solana spot feed"
        : `Moderate DEX liquidity ($${Math.round(liquidityUsd ?? 0).toLocaleString()})`;
    }

    return {
      ...tok,
      symbol:
        KNOWN_MINTS[tok.mint]?.symbol ||
        dex?.symbol?.toUpperCase() ||
        tok.symbol,
      name: tok.name || dex?.name,
      priceUsd,
      usdValue,
      change24hPct: cg?.change24hPct,
      liquidityUsd,
      fdvUsd,
      riskLevel,
      riskNote,
    };
  });

  const tokenTotalUsd = enrichedTokens.reduce(
    (sum, t) => sum + (t.usdValue ?? 0),
    0
  );
  const totalUsdValue = Number((solUsdValue + tokenTotalUsd).toFixed(2));
  const solPortfolioPct =
    totalUsdValue > 0 ? Number(((solUsdValue / totalUsdValue) * 100).toFixed(1)) : 0;

  const riskFlags: string[] = [];
  if (solPortfolioPct > mandate.max_single_asset_pct && totalUsdValue > 25) {
    riskFlags.push(
      `SOL is ${solPortfolioPct}% of linked wallet (above ${mandate.max_single_asset_pct}% single-asset mandate cap).`
    );
  }

  for (const tok of enrichedTokens) {
    const pct =
      totalUsdValue > 0 && tok.usdValue
        ? Number(((tok.usdValue / totalUsdValue) * 100).toFixed(1))
        : 0;
    tok.portfolioPct = pct;

    if (tok.riskLevel === "high_risk") {
      riskFlags.push(`${tok.symbol}: ${tok.riskNote || "High risk / unverified pool."}`);
    } else if (
      tok.symbol !== "USDC" &&
      tok.symbol !== "USDT" &&
      pct > mandate.max_single_asset_pct &&
      totalUsdValue > 25
    ) {
      if (tok.riskLevel === "verified") tok.riskLevel = "caution";
      tok.riskNote = `High wallet concentration (${pct}% vs ${mandate.max_single_asset_pct}% mandate cap)`;
      riskFlags.push(`${tok.symbol} is ${pct}% of wallet (above ${mandate.max_single_asset_pct}% cap).`);
    }
  }

  enrichedTokens.sort((a, b) => (b.usdValue ?? 0) - (a.usdValue ?? 0) || b.amount - a.amount);

  const highRiskCount = enrichedTokens.filter((t) => t.riskLevel === "high_risk").length;
  const auditSummary =
    totalUsdValue > 0
      ? `$${totalUsdValue.toLocaleString(undefined, { maximumFractionDigits: 2 })} across SOL + ${enrichedTokens.length} SPL tokens (${highRiskCount} high-risk flags).`
      : `${rawWallet.sol} SOL + ${enrichedTokens.length} SPL tokens (${highRiskCount} high-risk flags).`;

  const enriched: WalletContextData = {
    ...rawWallet,
    solPriceUsd,
    solUsdValue,
    solChange24hPct,
    solPortfolioPct,
    totalUsdValue,
    tokens: enrichedTokens,
    riskFlags,
    auditSummary,
    sourceAttribution: "Data by CoinGecko API + Solana Mainnet RPC",
  };

  latestWalletState = enriched;
  return enriched;
}

export async function fetchSolanaWalletContext(
  overridePublicKey?: PublicKey | null
): Promise<WalletContextData> {
  const pk =
    overridePublicKey !== undefined
      ? overridePublicKey
      : getEffectiveSolanaPublicKey();
  if (!pk) {
    latestWalletState = {
      connected: false,
      address: null,
      sol: 0,
      tokens: [],
      read_only: true,
      fetched_at: new Date().toISOString(),
      note: "No Solana wallet linked. Connect Phantom/Solflare or paste a Solana address for live coaching.",
    };
    return latestWalletState;
  }

  const address = pk.toBase58();
  let lastErr: unknown = null;

  try {
    const serverRes = await fetch(
      `/api/solana/wallet?address=${encodeURIComponent(address)}`
    );
    if (serverRes.ok) {
      const payload = (await serverRes.json()) as {
        sol?: number;
        tokens?: WalletTokenBalance[];
        fetchedAt?: string;
      };
      const baseWallet: WalletContextData = {
        connected: true,
        address,
        sol: Number(payload.sol ?? 0),
        tokens: Array.isArray(payload.tokens) ? payload.tokens : [],
        read_only: true,
        fetched_at: payload.fetchedAt || new Date().toISOString(),
      };
      return await enrichSolanaWalletAudit(baseWallet);
    }
  } catch (err) {
    lastErr = err;
  }

  for (const rpcUrl of RPC_ENDPOINTS) {
    try {
      const connection = new Connection(rpcUrl, "confirmed");
      const lamports = await connection.getBalance(pk);
      const sol = Number(lamports) / LAMPORTS_PER_SOL;

      type ParsedAccountsResult = Awaited<
        ReturnType<Connection["getParsedTokenAccountsByOwner"]>
      >;
      const [splResp, spl2022Resp] = await Promise.allSettled<
        [Promise<ParsedAccountsResult>, Promise<ParsedAccountsResult>]
      >([
        connection.getParsedTokenAccountsByOwner(pk, {
          programId: TOKEN_PROGRAM_ID,
        }),
        connection.getParsedTokenAccountsByOwner(pk, {
          programId: TOKEN_2022_PROGRAM_ID,
        }),
      ]);

      const tokens: WalletTokenBalance[] = [];
      const allAccounts: ParsedAccountsResult["value"] = [
        ...(splResp.status === "fulfilled" ? splResp.value.value : []),
        ...(spl2022Resp.status === "fulfilled" ? spl2022Resp.value.value : []),
      ];

      for (const acct of allAccounts) {
        const parsedData = acct.account.data as {
          parsed?: {
            info?: {
              mint?: string;
              tokenAmount?: { uiAmount?: number | null; decimals?: number };
            };
          };
        };
        const info = parsedData?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = info?.tokenAmount?.uiAmount ?? 0;
        const decimals = info?.tokenAmount?.decimals ?? 0;
        if (mint && uiAmount && uiAmount > 0) {
          tokens.push({
            mint,
            symbol: KNOWN_MINTS[mint]?.symbol || `${mint.slice(0, 4)}..${mint.slice(-4)}`,
            coinId: KNOWN_MINTS[mint]?.coinId,
            name: KNOWN_MINTS[mint]?.name,
            amount: uiAmount,
            decimals,
          });
        }
      }

      tokens.sort((a, b) => b.amount - a.amount);

      const baseWallet: WalletContextData = {
        connected: true,
        address,
        sol: Number(sol.toFixed(4)),
        tokens: tokens.slice(0, 12),
        read_only: true,
        fetched_at: new Date().toISOString(),
      };
      return await enrichSolanaWalletAudit(baseWallet);
    } catch (err) {
      lastErr = err;
    }
  }

  latestWalletState = {
    connected: true,
    address,
    sol: 0,
    tokens: [],
    read_only: true,
    fetched_at: new Date().toISOString(),
    note: `Wallet linked (${address}), but public Solana RPC failed (${lastErr instanceof Error ? lastErr.message : "network error"}).`,
  };
  return latestWalletState;
}
