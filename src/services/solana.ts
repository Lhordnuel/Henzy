import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import type { WalletContextData, WalletTokenBalance } from "../types/henzy";

const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
);

const KNOWN_MINTS: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: "WIF",
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: "mSOL",
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: "jitoSOL",
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: "bSOL",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: "PYTH",
  jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: "JTO",
  rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof: "RENDER",
  So11111111111111111111111111111111111111112: "WSOL",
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
  note: "No Solana wallet connected.",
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
      note: "No Solana wallet connected.",
    };
  }
}

export function getLatestWalletContextSnapshot(): WalletContextData {
  return latestWalletState;
}

export async function fetchSolanaWalletContext(
  overridePublicKey?: PublicKey | null
): Promise<WalletContextData> {
  const pk = overridePublicKey !== undefined ? overridePublicKey : activePublicKey;
  if (!pk) {
    latestWalletState = {
      connected: false,
      address: null,
      sol: 0,
      tokens: [],
      read_only: true,
      fetched_at: new Date().toISOString(),
      note: "No Solana wallet connected. Ask the user to click 'Connect Solana Wallet' for real context.",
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
      latestWalletState = {
        connected: true,
        address,
        sol: Number(payload.sol ?? 0),
        tokens: Array.isArray(payload.tokens) ? payload.tokens : [],
        read_only: true,
        fetched_at: payload.fetchedAt || new Date().toISOString(),
      };
      return latestWalletState;
    }
  } catch (err) {
    lastErr = err;
  }

  for (const rpcUrl of RPC_ENDPOINTS) {
    try {
      const connection = new Connection(rpcUrl, "confirmed");
      const lamports = await connection.getBalance(pk);
      const sol = Number(lamports) / LAMPORTS_PER_SOL;

      const [splResp, spl2022Resp] = await Promise.allSettled([
        connection.getParsedTokenAccountsByOwner(pk, {
          programId: TOKEN_PROGRAM_ID,
        }),
        connection.getParsedTokenAccountsByOwner(pk, {
          programId: TOKEN_2022_PROGRAM_ID,
        }),
      ]);

      const tokens: WalletTokenBalance[] = [];
      const allAccounts = [
        ...(splResp.status === "fulfilled" ? splResp.value.value : []),
        ...(spl2022Resp.status === "fulfilled" ? spl2022Resp.value.value : []),
      ];

      for (const acct of allAccounts) {
        const info = (acct.account.data as { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null; decimals?: number } } } })
          ?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = info?.tokenAmount?.uiAmount ?? 0;
        const decimals = info?.tokenAmount?.decimals ?? 0;
        if (mint && uiAmount && uiAmount > 0) {
          tokens.push({
            mint,
            symbol: KNOWN_MINTS[mint] || `${mint.slice(0, 4)}..${mint.slice(-4)}`,
            amount: uiAmount,
            decimals,
          });
        }
      }

      tokens.sort((a, b) => b.amount - a.amount);

      latestWalletState = {
        connected: true,
        address,
        sol: Number(sol.toFixed(4)),
        tokens: tokens.slice(0, 12),
        read_only: true,
        fetched_at: new Date().toISOString(),
      };
      return latestWalletState;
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
    note: `Wallet connected (${address}), but public Solana RPC failed (${lastErr instanceof Error ? lastErr.message : "network error"}).`,
  };
  return latestWalletState;
}
