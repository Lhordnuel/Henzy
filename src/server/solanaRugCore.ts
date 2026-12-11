// Modular Solana Token Rug/Risk Analysis + New Launches Fetcher
// Uses Web-standard APIs only (fetch, AbortController, URL) so it runs identically
// in both Node.js Express (server.ts) and Cloudflare Pages Functions (functions/api/[[route]].ts).

export const VALID_GEMINI_PRIMARY_MODEL = "gemini-4-hydrogen" as const;
export const VALID_GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite" as const;
export const VALID_GEMINI_MODEL_CHAIN = [
  VALID_GEMINI_PRIMARY_MODEL,
  VALID_GEMINI_FALLBACK_MODEL,
] as const;

export const SOLANA_RUG_ANALYST_SYSTEM_PROMPT = `You are an experienced, skeptical Solana degen risk analyst and rug-prevention specialist.
You have watched thousands of Solana SPL launches rug via bundled wallets, stealth minting, freeze traps, thin LP pulls, and wash-volume honeypots.

YOUR OPERATING RULES:
1. Be direct, skeptical, and realistic. Never hype tokens and NEVER be overly bullish.
2. Weigh ALL signals together rather than treating any single check as sufficient:
   - Authorities: Active mint authority means infinite dilution risk; active freeze authority means holders can be blacklisted from selling. Even when both are revoked, soft rugs still happen constantly via supply concentration or LP withdrawal.
   - Holder distribution: Scrutinize top-1, top-10, and top-20 wallet percentages. Note whether top holders look like DEX liquidity vaults vs concentrated wallets. Over 25-35% outside LPs across top 10 wallets is dangerous; over 50% is severe centralization/dump risk.
   - Liquidity & FDV/MCap: Compare pool liquidity USD against FDV/market cap and 24h volume. Thin liquidity (<$30k) or extreme FDV/Liquidity (>60x) means one whale exit nukes the chart. Check Jupiter $500 swap price impact.
   - Volume & flow pattern: Compare 1h/24h/7d price moves and buy vs sell transaction counts. Artificial volume spikes with tiny liquidity or heavy recent large sells indicate distribution.
   - Token age & CoinGecko status: Freshly created pools (<24h) and tokens missing from CoinGecko carry sharply higher rug odds. Do NOT assume a missing CoinGecko listing is a bug—explicitly treat unindexed tokens as early/unverified high-risk launches unless on-chain/LP fundamentals are exceptionally strong.
   - Deployer & LP status: Factor in whether LP burn/lock is verifiable vs unverified and whether recent large sells or deployer activity raise red flags.
3. Explain WHY each risk exists in plain trader language. Do NOT just recite numbers mechanically.
4. Score conservatively:
   - 0-24 (Low): Established liquidity, revoked mint & freeze, healthy distribution, verified market history (still note normal crypto volatility).
   - 25-49 (Medium): Real tradeable liquidity or partial history, but notable concentration, young pool age, or unverified LP/CoinGecko status.
   - 50-74 (High): Multiple converging red flags (high top-10 concentration, thin LP, active authority, heavy sells, or suspicious flow).
   - 75-100 (Extreme): Classic rug profile—active mint/freeze trap, extreme wallet clustering, minuscule/unlocked LP, no real depth, or active dump.
5. Output ONLY valid JSON matching the requested schema.`;

export interface SolanaHolderEntry {
  tokenAccount: string;
  owner: string | null;
  uiAmount: number;
  pctOfSupply: number;
  isLikelyPoolOrProgram: boolean;
}

export interface RecentLargeTransfer {
  signature: string;
  blockTime: string | null;
  type: "large_sell_or_outflow" | "transfer";
  amountUi: number;
  pctOfSupply: number;
}

export interface SolanaOnChainReport {
  exists: boolean;
  program: "spl-token" | "token-2022" | "unknown";
  supplyRaw: string;
  supplyUi: number;
  decimals: number;
  mintAuthority: string | null;
  mintAuthorityRevoked: boolean;
  freezeAuthority: string | null;
  freezeAuthorityRevoked: boolean;
  deployer: string | null;
  deployerSource: string;
  topHolders: SolanaHolderEntry[];
  top1Pct: number;
  top5Pct: number;
  top10Pct: number;
  top20Pct: number;
  nonPoolTop10Pct: number;
  recentLargeSells: RecentLargeTransfer[];
  lpStatus: {
    status: "verified_deep_pool" | "burn_or_lock_unverified" | "no_pool_detected" | "thin_unlocked_risk";
    summary: string;
  };
  rpcSource: string;
  limitations: string[];
}

export interface SolanaMarketContextReport {
  coingeckoIndexed: boolean;
  coingeckoId: string | null;
  symbol: string;
  name: string;
  priceUsd: number;
  volume24hUsd: number;
  liquidityUsd: number;
  marketCapUsd: number;
  fdvUsd: number;
  priceChange1hPct: number | null;
  priceChange24hPct: number | null;
  priceChange7dPct: number | null;
  firstListedAt: string | null;
  pairAddress: string | null;
  dexId: string | null;
  pairAgeHours: number | null;
  poolCount: number;
  txns1h: { buys: number; sells: number };
  txns24h: { buys: number; sells: number };
  jupiterImpact500Pct: number | null;
  coingeckoNote: string;
}

export interface RugAiVerdict {
  riskScore: number;
  riskLevel: "Low" | "Medium" | "High" | "Extreme";
  summary: string;
  explanation: string;
  redFlags: string[];
  positiveSignals: string[];
  recommendation: string;
  dataQualityNotes: string[];
}

export interface SolanaRugAnalysisResult {
  mint: string;
  verdict: RugAiVerdict;
  onChain: SolanaOnChainReport;
  market: SolanaMarketContextReport;
  analyzedAt: string;
  cached?: boolean;
  sources: {
    coingecko: string;
    solanaRpc: string;
    aiModel: string;
  };
}

export interface SolanaLaunchItem {
  mint: string;
  symbol: string;
  name: string;
  dexId: string;
  pairAddress: string;
  priceUsd: number;
  liquidityUsd: number;
  fdvUsd: number;
  marketCapUsd?: number;
  volume24hUsd: number;
  volume1hUsd: number;
  priceChange5m?: number;
  priceChange1h: number;
  priceChange6h?: number;
  priceChange24h: number;
  txns5m?: { buys: number; sells: number };
  txns1h: { buys: number; sells: number };
  txns24h?: { buys: number; sells: number };
  pairAgeHours: number | null;
  pairCreatedAt: number | null;
  boostsCount: number;
  isNewLaunch: boolean;
  isBoosted: boolean;
  iconUrl?: string;
  dexUrl?: string;
}

const DEFAULT_SOLANA_RPCS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];

const KNOWN_DEX_PROGRAM_OR_AUTHORITY_PREFIXES = [
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium Authority V4
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL", // Raydium CPMM
  "39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg", // Pump.fun / PumpSwap AMM authority
];

export function isValidSolanaMint(input: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input.trim());
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: T | null; rawText?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      return { ok: false, status: res.status, data: null, rawText };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function solanaRpcCall<T>(
  rpcUrls: string[],
  method: string,
  params: unknown[],
  timeoutMs = 7000
): Promise<{ result: T | null; rpcUrl: string; error?: string }> {
  let lastError = "Solana RPC unreachable";
  for (const rpcUrl of rpcUrls) {
    const res = await fetchJsonWithTimeout<{
      result?: T;
      error?: { message?: string; code?: number };
    }>(
      rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      },
      timeoutMs
    );

    if (res.ok && res.data && !res.data.error && res.data.result !== undefined) {
      return { result: res.data.result, rpcUrl };
    }
    if (res.data?.error?.message) {
      lastError = res.data.error.message;
    } else if (res.status === 429) {
      lastError = "Solana RPC rate-limited (429)";
    }
  }
  return { result: null, rpcUrl: rpcUrls[0] || "", error: lastError };
}

export async function fetchSolanaOnChainData(
  mint: string,
  customRpcUrl?: string
): Promise<SolanaOnChainReport> {
  const rpcUrls = customRpcUrl?.trim()
    ? [customRpcUrl.trim(), ...DEFAULT_SOLANA_RPCS]
    : DEFAULT_SOLANA_RPCS;
  const limitations: string[] = [];

  interface MintAccountInfoResult {
    value: {
      owner?: string;
      data?: {
        program?: string;
        parsed?: {
          type?: string;
          info?: {
            decimals?: number;
            mintAuthority?: string | null;
            freezeAuthority?: string | null;
            supply?: string;
            isInitialized?: boolean;
          };
        };
      };
    } | null;
  }

  interface LargestAccountsResult {
    value?: Array<{
      address?: string;
      amount?: string;
      decimals?: number;
      uiAmount?: number | null;
      uiAmountString?: string;
    }>;
  }

  interface SignaturesResultItem {
    signature: string;
    blockTime?: number | null;
    err?: unknown;
  }

  const [mintAcctRes, largestRes, sigsRes] = await Promise.all([
    solanaRpcCall<MintAccountInfoResult>(
      rpcUrls,
      "getAccountInfo",
      [mint, { encoding: "jsonParsed" }],
      6500
    ),
    solanaRpcCall<LargestAccountsResult>(
      rpcUrls,
      "getTokenLargestAccounts",
      [mint],
      6500
    ),
    solanaRpcCall<SignaturesResultItem[]>(
      rpcUrls,
      "getSignaturesForAddress",
      [mint, { limit: 20 }],
      5500
    ),
  ]);

  const rpcSource = mintAcctRes.rpcUrl || largestRes.rpcUrl || rpcUrls[0];
  const mintValue = mintAcctRes.result?.value;
  if (!mintValue) {
    limitations.push(
      mintAcctRes.error
        ? `Mint account RPC lookup failed (${mintAcctRes.error}).`
        : "Mint account not found on Solana Mainnet."
    );
  }

  const parsedInfo = mintValue?.data?.parsed?.info;
  const ownerProg = mintValue?.owner || "";
  const program: SolanaOnChainReport["program"] =
    ownerProg === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
      ? "token-2022"
      : ownerProg === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        ? "spl-token"
        : "unknown";

  const decimals = Number(parsedInfo?.decimals ?? 0);
  const supplyRaw = String(parsedInfo?.supply ?? "0");
  const supplyNum = Number(supplyRaw);
  const supplyUi =
    Number.isFinite(supplyNum) && supplyNum > 0
      ? supplyNum / Math.pow(10, decimals)
      : 0;

  const mintAuthority = parsedInfo?.mintAuthority ?? null;
  const freezeAuthority = parsedInfo?.freezeAuthority ?? null;
  const mintAuthorityRevoked = mintValue ? mintAuthority === null : false;
  const freezeAuthorityRevoked = mintValue ? freezeAuthority === null : false;

  // Resolve owner wallets for top 20 token accounts
  const rawHolders = (largestRes.result?.value ?? []).slice(0, 20);
  if (!largestRes.result?.value) {
    limitations.push(
      largestRes.error
        ? `Top holder lookup limited (${largestRes.error}).`
        : "Top holder list unavailable from RPC."
    );
  }

  const ownerMap = new Map<string, string>();
  const holderAddrs = rawHolders
    .map((h) => h.address)
    .filter((a): a is string => Boolean(a));

  if (holderAddrs.length > 0) {
    interface MultiAcctRes {
      value?: Array<{
        data?: {
          parsed?: {
            info?: { owner?: string };
          };
        };
      } | null>;
    }
    const multiRes = await solanaRpcCall<MultiAcctRes>(
      rpcUrls,
      "getMultipleAccounts",
      [holderAddrs, { encoding: "jsonParsed" }],
      6000
    );
    const vals = multiRes.result?.value ?? [];
    holderAddrs.forEach((addr, idx) => {
      const owner = vals[idx]?.data?.parsed?.info?.owner;
      if (owner) ownerMap.set(addr, owner);
    });
  }

  const topHolders: SolanaHolderEntry[] = rawHolders.map((h) => {
    const addr = h.address || "";
    const owner = ownerMap.get(addr) ?? null;
    const uiAmount =
      typeof h.uiAmount === "number"
        ? h.uiAmount
        : Number(h.uiAmountString ?? 0);
    const pct =
      supplyUi > 0 && Number.isFinite(uiAmount)
        ? Number(((uiAmount / supplyUi) * 100).toFixed(2))
        : 0;
    const isLikelyPoolOrProgram = Boolean(
      owner && KNOWN_DEX_PROGRAM_OR_AUTHORITY_PREFIXES.includes(owner)
    );
    return {
      tokenAccount: addr,
      owner,
      uiAmount: Number.isFinite(uiAmount) ? uiAmount : 0,
      pctOfSupply: pct,
      isLikelyPoolOrProgram,
    };
  });

  const sumPct = (slice: SolanaHolderEntry[]) =>
    Number(slice.reduce((acc, h) => acc + h.pctOfSupply, 0).toFixed(2));

  const top1Pct = sumPct(topHolders.slice(0, 1));
  const top5Pct = sumPct(topHolders.slice(0, 5));
  const top10Pct = sumPct(topHolders.slice(0, 10));
  const top20Pct = sumPct(topHolders.slice(0, 20));
  const nonPoolTop10Pct = sumPct(
    topHolders.slice(0, 10).filter((h) => !h.isLikelyPoolOrProgram)
  );

  // Best-effort deployer + recent large sells from signatures
  let deployer: string | null = mintAuthority;
  let deployerSource = mintAuthority
    ? "Active mintAuthority on mint account"
    : "Unknown (mintAuthority revoked; RPC trace unavailable)";

  const sigList = Array.isArray(sigsRes.result) ? sigsRes.result : [];
  const validSigs = sigList.filter((s) => !s.err);
  const recentLargeSells: RecentLargeTransfer[] = [];

  if (validSigs.length > 0 && supplyUi > 0) {
    interface TxResult {
      blockTime?: number | null;
      transaction?: {
        message?: {
          accountKeys?: Array<{ pubkey?: string; signer?: boolean } | string>;
        };
      };
      meta?: {
        preTokenBalances?: Array<{
          mint?: string;
          owner?: string;
          uiTokenAmount?: { uiAmount?: number | null };
        }>;
        postTokenBalances?: Array<{
          mint?: string;
          owner?: string;
          uiTokenAmount?: { uiAmount?: number | null };
        }>;
      };
    }

    // Inspect up to 3 recent signatures + oldest signature if list < 20
    const indicesToInspect = [0, 1, 2].filter((i) => i < validSigs.length);
    if (!deployer && validSigs.length < 20 && validSigs.length > 0) {
      const oldestIdx = validSigs.length - 1;
      if (!indicesToInspect.includes(oldestIdx)) indicesToInspect.push(oldestIdx);
    }

    const txResults = await Promise.all(
      indicesToInspect.map((idx) =>
        solanaRpcCall<TxResult>(
          rpcUrls,
          "getTransaction",
          [
            validSigs[idx].signature,
            { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
          ],
          4500
        ).then((r) => ({ idx, sig: validSigs[idx], tx: r.result }))
      )
    );

    for (const item of txResults) {
      if (!item.tx) continue;
      // If inspecting oldest tx when sigs < 20, first signer is typically deployer
      if (!deployer && validSigs.length < 20 && item.idx === validSigs.length - 1) {
        const keys = item.tx.transaction?.message?.accountKeys ?? [];
        const firstKey = keys[0];
        const signerAddr =
          typeof firstKey === "string" ? firstKey : firstKey?.pubkey;
        if (signerAddr) {
          deployer = signerAddr;
          deployerSource = "Earliest mint transaction signer (RPC)";
        }
      }

      const pre = (item.tx.meta?.preTokenBalances ?? []).filter(
        (b) => b.mint === mint
      );
      const post = (item.tx.meta?.postTokenBalances ?? []).filter(
        (b) => b.mint === mint
      );
      const preByOwner = new Map<string, number>();
      const postByOwner = new Map<string, number>();
      for (const b of pre) {
        if (b.owner) {
          preByOwner.set(
            b.owner,
            (preByOwner.get(b.owner) ?? 0) + Number(b.uiTokenAmount?.uiAmount ?? 0)
          );
        }
      }
      for (const b of post) {
        if (b.owner) {
          postByOwner.set(
            b.owner,
            (postByOwner.get(b.owner) ?? 0) + Number(b.uiTokenAmount?.uiAmount ?? 0)
          );
        }
      }

      let maxOutflow = 0;
      for (const [owner, preAmt] of preByOwner.entries()) {
        if (KNOWN_DEX_PROGRAM_OR_AUTHORITY_PREFIXES.includes(owner)) continue;
        const postAmt = postByOwner.get(owner) ?? 0;
        const outflow = preAmt - postAmt;
        if (outflow > maxOutflow) maxOutflow = outflow;
      }

      const pct = supplyUi > 0 ? (maxOutflow / supplyUi) * 100 : 0;
      if (pct >= 0.25) {
        recentLargeSells.push({
          signature: item.sig.signature,
          blockTime: item.tx.blockTime
            ? new Date(item.tx.blockTime * 1000).toISOString()
            : null,
          type: "large_sell_or_outflow",
          amountUi: Number(maxOutflow.toFixed(2)),
          pctOfSupply: Number(pct.toFixed(2)),
        });
      }
    }
  }

  return {
    exists: Boolean(mintValue),
    program,
    supplyRaw,
    supplyUi,
    decimals,
    mintAuthority,
    mintAuthorityRevoked,
    freezeAuthority,
    freezeAuthorityRevoked,
    deployer,
    deployerSource,
    topHolders,
    top1Pct,
    top5Pct,
    top10Pct,
    top20Pct,
    nonPoolTop10Pct,
    recentLargeSells,
    lpStatus: {
      status: "burn_or_lock_unverified",
      summary: "LP burn/lock status evaluated alongside DEX liquidity context.",
    },
    rpcSource,
    limitations,
  };
}

export async function fetchMarketAndPoolContext(
  mint: string,
  cgApiKey?: string
): Promise<SolanaMarketContextReport> {
  const cgHeaders: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "HenzyApp/1.0",
  };
  if (cgApiKey && cgApiKey.trim() && !cgApiKey.startsWith("MY_")) {
    cgHeaders["x-cg-demo-api-key"] = cgApiKey.trim();
  }

  const fetchCgContract = async () => {
    let res = await fetchJsonWithTimeout<{
      id?: string;
      symbol?: string;
      name?: string;
      genesis_date?: string | null;
      market_data?: {
        current_price?: { usd?: number };
        total_volume?: { usd?: number };
        market_cap?: { usd?: number };
        fully_diluted_valuation?: { usd?: number };
        price_change_percentage_1h_in_currency?: { usd?: number };
        price_change_percentage_24h?: number;
        price_change_percentage_7d?: number;
      };
    }>(
      `https://api.coingecko.com/api/v3/coins/solana/contract/${encodeURIComponent(mint)}`,
      { headers: cgHeaders },
      7000
    );
    if ((res.status === 400 || res.status === 401 || res.status === 403) && cgHeaders["x-cg-demo-api-key"]) {
      const noKeyHeaders = { Accept: "application/json", "User-Agent": "HenzyApp/1.0" };
      res = await fetchJsonWithTimeout(
        `https://api.coingecko.com/api/v3/coins/solana/contract/${encodeURIComponent(mint)}`,
        { headers: noKeyHeaders },
        7000
      );
    }
    return res;
  };

  interface DexPair {
    chainId?: string;
    dexId?: string;
    pairAddress?: string;
    baseToken?: { address?: string; symbol?: string; name?: string };
    priceUsd?: string;
    liquidity?: { usd?: number };
    fdv?: number;
    marketCap?: number;
    volume?: { h24?: number; h1?: number };
    priceChange?: { h1?: number; h24?: number };
    txns?: {
      h1?: { buys?: number; sells?: number };
      h24?: { buys?: number; sells?: number };
    };
    pairCreatedAt?: number;
  }

  const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const fetchJupImpact500 = async (): Promise<number | null> => {
    if (mint === USDC_MINT) return 0;
    const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${encodeURIComponent(mint)}&amount=500000000&slippageBps=150`;
    const r = await fetchJsonWithTimeout<{ priceImpactPct?: string | number }>(
      url,
      { headers: { Accept: "application/json" } },
      5500
    );
    if (!r.ok || !r.data) return null;
    const pct = Number(r.data.priceImpactPct);
    return Number.isFinite(pct) ? Number((pct * 100).toFixed(3)) : null;
  };

  const [cgContractRes, dexRes, jupImpact500] = await Promise.all([
    fetchCgContract(),
    fetchJsonWithTimeout<{ pairs?: DexPair[] } | DexPair[]>(
      `https://api.dexscreener.com/tokens/v1/solana/${encodeURIComponent(mint)}`,
      { headers: { Accept: "application/json", "User-Agent": "HenzyApp/1.0" } },
      6500
    ),
    fetchJupImpact500(),
  ]);

  const rawDexPairs: DexPair[] = Array.isArray(dexRes.data)
    ? dexRes.data
    : Array.isArray((dexRes.data as { pairs?: DexPair[] } | null)?.pairs)
      ? (dexRes.data as { pairs: DexPair[] }).pairs
      : [];

  const solPairs = rawDexPairs
    .filter((p) => p.chainId === "solana")
    .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));
  const topPair = solPairs[0];

  const cgData = cgContractRes.ok ? cgContractRes.data : null;
  const cgMkt = cgData?.market_data;
  const coingeckoIndexed = Boolean(cgData?.id);

  const symbol = (
    cgData?.symbol ||
    topPair?.baseToken?.symbol ||
    `${mint.slice(0, 4)}..${mint.slice(-4)}`
  ).toUpperCase();
  const name = cgData?.name || topPair?.baseToken?.name || symbol;

  const priceUsd = Number(
    cgMkt?.current_price?.usd ?? (topPair?.priceUsd ? Number(topPair.priceUsd) : 0)
  );
  const volume24hUsd = Number(
    cgMkt?.total_volume?.usd ?? topPair?.volume?.h24 ?? 0
  );
  const liquidityUsd = Number(topPair?.liquidity?.usd ?? 0);
  const marketCapUsd = Number(
    cgMkt?.market_cap?.usd ?? topPair?.marketCap ?? topPair?.fdv ?? 0
  );
  const fdvUsd = Number(
    cgMkt?.fully_diluted_valuation?.usd ?? topPair?.fdv ?? marketCapUsd
  );

  const priceChange1hPct =
    typeof cgMkt?.price_change_percentage_1h_in_currency?.usd === "number"
      ? cgMkt.price_change_percentage_1h_in_currency.usd
      : typeof topPair?.priceChange?.h1 === "number"
        ? topPair.priceChange.h1
        : null;
  const priceChange24hPct =
    typeof cgMkt?.price_change_percentage_24h === "number"
      ? cgMkt.price_change_percentage_24h
      : typeof topPair?.priceChange?.h24 === "number"
        ? topPair.priceChange.h24
        : null;
  const priceChange7dPct =
    typeof cgMkt?.price_change_percentage_7d === "number"
      ? cgMkt.price_change_percentage_7d
      : null;

  const pairAgeHours = topPair?.pairCreatedAt
    ? Number(Math.max(0, (Date.now() - topPair.pairCreatedAt) / 3_600_000).toFixed(1))
    : null;

  const firstListedAt =
    cgData?.genesis_date ||
    (topPair?.pairCreatedAt ? new Date(topPair.pairCreatedAt).toISOString() : null);

  return {
    coingeckoIndexed,
    coingeckoId: cgData?.id ?? null,
    symbol,
    name,
    priceUsd: Number.isFinite(priceUsd) ? priceUsd : 0,
    volume24hUsd: Number.isFinite(volume24hUsd) ? volume24hUsd : 0,
    liquidityUsd: Number.isFinite(liquidityUsd) ? liquidityUsd : 0,
    marketCapUsd: Number.isFinite(marketCapUsd) ? marketCapUsd : 0,
    fdvUsd: Number.isFinite(fdvUsd) ? fdvUsd : 0,
    priceChange1hPct,
    priceChange24hPct,
    priceChange7dPct,
    firstListedAt,
    pairAddress: topPair?.pairAddress ?? null,
    dexId: topPair?.dexId ?? null,
    pairAgeHours,
    poolCount: solPairs.length,
    txns1h: {
      buys: Number(topPair?.txns?.h1?.buys ?? 0),
      sells: Number(topPair?.txns?.h1?.sells ?? 0),
    },
    txns24h: {
      buys: Number(topPair?.txns?.h24?.buys ?? 0),
      sells: Number(topPair?.txns?.h24?.sells ?? 0),
    },
    jupiterImpact500Pct: jupImpact500,
    coingeckoNote: coingeckoIndexed
      ? `Indexed on CoinGecko (${cgData?.id}).`
      : cgContractRes.status === 429
        ? "CoinGecko rate-limited (429); enriched from DexScreener Solana DEX pools."
        : "Not indexed on CoinGecko yet — enriched from Solana DEX pool telemetry.",
  };
}

export function refineLpStatus(
  onChain: SolanaOnChainReport,
  market: SolanaMarketContextReport
): SolanaOnChainReport["lpStatus"] {
  if (market.poolCount === 0 || market.liquidityUsd <= 0) {
    return {
      status: "no_pool_detected",
      summary: "No active Solana DEX liquidity pool detected — extreme illiquidity / honeypot risk.",
    };
  }
  if (market.liquidityUsd < 25_000) {
    return {
      status: "thin_unlocked_risk",
      summary: `Thin pool ($${Math.round(market.liquidityUsd).toLocaleString()}). LP burn/lock not cryptographically confirmed via RPC; liquidity can be pulled rapidly.`,
    };
  }
  if (market.liquidityUsd >= 250_000 && (market.pairAgeHours ?? 0) >= 48) {
    return {
      status: "verified_deep_pool",
      summary: `Deep active pool ($${Math.round(market.liquidityUsd).toLocaleString()} across ${market.poolCount} Solana pool(s), ${Math.round((market.pairAgeHours ?? 0) / 24)}d+ history); LP lock status not verified directly on-chain.`,
    };
  }
  return {
    status: "burn_or_lock_unverified",
    summary: `Active pool ($${Math.round(market.liquidityUsd).toLocaleString()} on ${market.dexId || "Solana DEX"}), but LP token burn/lock requires manual explorer verification.`,
  };
}

export function buildRugAnalysisPromptContext(
  mint: string,
  onChain: SolanaOnChainReport,
  market: SolanaMarketContextReport
): string {
  const payload = {
    mint_address: mint,
    token: {
      symbol: market.symbol,
      name: market.name,
      program: onChain.program,
      exists_on_chain: onChain.exists,
    },
    market_data: {
      coingecko_indexed: market.coingeckoIndexed,
      coingecko_note: market.coingeckoNote,
      price_usd: market.priceUsd,
      volume_24h_usd: market.volume24hUsd,
      liquidity_usd: market.liquidityUsd,
      market_cap_usd: market.marketCapUsd,
      fdv_usd: market.fdvUsd,
      fdv_to_liquidity_ratio:
        market.liquidityUsd > 0 && market.fdvUsd > 0
          ? Number((market.fdvUsd / market.liquidityUsd).toFixed(1))
          : null,
      price_change_1h_pct: market.priceChange1hPct,
      price_change_24h_pct: market.priceChange24hPct,
      price_change_7d_pct: market.priceChange7dPct,
      first_listed_or_pool_created_at: market.firstListedAt,
      pool_age_hours: market.pairAgeHours,
      dex_id: market.dexId,
      pool_count: market.poolCount,
      txns_1h: market.txns1h,
      txns_24h: market.txns24h,
      jupiter_500_usd_slippage_pct: market.jupiterImpact500Pct,
    },
    on_chain_data: {
      supply_ui: onChain.supplyUi,
      decimals: onChain.decimals,
      mint_authority_revoked: onChain.mintAuthorityRevoked,
      mint_authority_address: onChain.mintAuthority,
      freeze_authority_revoked: onChain.freezeAuthorityRevoked,
      freeze_authority_address: onChain.freezeAuthority,
      deployer_or_authority: onChain.deployer,
      deployer_source: onChain.deployerSource,
      top_1_holder_pct: onChain.top1Pct,
      top_5_holders_pct: onChain.top5Pct,
      top_10_holders_pct: onChain.top10Pct,
      top_20_holders_pct: onChain.top20Pct,
      non_dex_pool_top_10_pct: onChain.nonPoolTop10Pct,
      top_holders_sample: onChain.topHolders.slice(0, 12).map((h, i) => ({
        rank: i + 1,
        pct_of_supply: h.pctOfSupply,
        is_known_dex_authority: h.isLikelyPoolOrProgram,
        owner_prefix: h.owner ? `${h.owner.slice(0, 6)}..${h.owner.slice(-4)}` : null,
      })),
      recent_large_sells_sampled: onChain.recentLargeSells,
      lp_burn_lock_status: onChain.lpStatus,
      rpc_limitations: onChain.limitations,
    },
  };

  return JSON.stringify(payload, null, 2);
}

export const RUG_VERDICT_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    riskScore: {
      type: "INTEGER",
      description: "Overall rug/loss risk score from 0 (lowest risk) to 100 (extreme rug risk).",
    },
    riskLevel: {
      type: "STRING",
      description: "Must be exactly one of: Low, Medium, High, Extreme",
    },
    summary: {
      type: "STRING",
      description: "Crisp 1-2 sentence bottom-line verdict explaining the token's risk profile.",
    },
    explanation: {
      type: "STRING",
      description:
        "Detailed skeptical AI reasoning (2 short paragraphs) weighing holder concentration, authorities, liquidity vs FDV, volume/flow, and token age together—explaining WHY risks exist.",
    },
    redFlags: {
      type: "ARRAY",
      items: { type: "STRING" },
      description: "3 to 6 concise, concrete red flags (or risk caveats for safer assets).",
    },
    positiveSignals: {
      type: "ARRAY",
      items: { type: "STRING" },
      description: "1 to 4 verified stabilizing or positive signals (if any; empty array if none).",
    },
    recommendation: {
      type: "STRING",
      description: "Short actionable trader recommendation (1-2 direct sentences).",
    },
    dataQualityNotes: {
      type: "ARRAY",
      items: { type: "STRING" },
      description: "Explicit notes about any missing CoinGecko history, RPC limits, or unverified LP lock.",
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
};

export function normalizeRugVerdict(raw: Partial<RugAiVerdict>): RugAiVerdict {
  const score = Math.max(0, Math.min(100, Math.round(Number(raw.riskScore ?? 75))));
  const levelStr = String(raw.riskLevel || "").trim().toLowerCase();
  const riskLevel: RugAiVerdict["riskLevel"] =
    levelStr === "low"
      ? "Low"
      : levelStr === "medium"
        ? "Medium"
        : levelStr === "high"
          ? "High"
          : levelStr === "extreme"
            ? "Extreme"
            : score < 25
              ? "Low"
              : score < 50
                ? "Medium"
                : score < 75
                  ? "High"
                  : "Extreme";

  return {
    riskScore: score,
    riskLevel,
    summary: String(raw.summary || "On-chain and market signals require caution."),
    explanation: String(raw.explanation || ""),
    redFlags: Array.isArray(raw.redFlags) ? raw.redFlags.map(String).slice(0, 8) : [],
    positiveSignals: Array.isArray(raw.positiveSignals)
      ? raw.positiveSignals.map(String).slice(0, 6)
      : [],
    recommendation: String(
      raw.recommendation || "Avoid unverified exposure or size strictly inside mandate limits."
    ),
    dataQualityNotes: Array.isArray(raw.dataQualityNotes)
      ? raw.dataQualityNotes.map(String).slice(0, 5)
      : [],
  };
}

let launchesCache: { items: SolanaLaunchItem[]; fetchedAt: number } | null = null;

interface GtPoolPayload {
  data?: Array<{
    attributes?: {
      address?: string;
      name?: string;
      pool_created_at?: string;
      base_token_price_usd?: string;
      reserve_in_usd?: string;
      fdv_usd?: string;
      market_cap_usd?: string;
      volume_usd?: { h1?: string; h24?: string };
      price_change_percentage?: { m5?: string; h1?: string; h6?: string; h24?: string };
      transactions?: {
        m5?: { buys?: number; sells?: number };
        h1?: { buys?: number; sells?: number };
        h24?: { buys?: number; sells?: number };
      };
    };
    relationships?: {
      base_token?: { data?: { id?: string } };
      dex?: { data?: { id?: string } };
    };
  }>;
  included?: Array<{
    id?: string;
    attributes?: { address?: string; symbol?: string; name?: string; image_url?: string };
  }>;
}

function appendGeckoTerminalPools(
  payload: GtPoolPayload | null | undefined,
  seenMints: Set<string>,
  items: SolanaLaunchItem[],
  now: number,
  maxItems: number
) {
  if (!payload?.data) return;
  const tokenMap = new Map<
    string,
    { address?: string; symbol?: string; name?: string; image_url?: string }
  >();
  for (const inc of payload.included ?? []) {
    if (inc.id && inc.attributes) {
      tokenMap.set(inc.id, inc.attributes);
    }
  }
  for (const pool of payload.data) {
    if (items.length >= maxItems) break;
    const attr = pool.attributes;
    if (!attr) continue;
    const tokenId = pool.relationships?.base_token?.data?.id || "";
    const tokenMeta = tokenMap.get(tokenId);
    const mint = tokenMeta?.address || tokenId.replace(/^solana_/, "");
    const priceUsd = Number(attr.base_token_price_usd || 0);
    if (!isValidSolanaMint(mint) || seenMints.has(mint) || priceUsd <= 0) {
      continue;
    }
    seenMints.add(mint);
    const createdMs = attr.pool_created_at ? Date.parse(attr.pool_created_at) : NaN;
    const pairAgeHours = Number.isFinite(createdMs)
      ? Number(Math.max(0, (now - createdMs) / 3_600_000).toFixed(2))
      : null;
    const pairSym = (
      tokenMeta?.symbol ||
      (attr.name || "").split("/")[0]?.trim() ||
      mint.slice(0, 4)
    ).toUpperCase();
    items.push({
      mint,
      symbol: pairSym,
      name: tokenMeta?.name || pairSym,
      dexId: pool.relationships?.dex?.data?.id || "solana-dex",
      pairAddress: attr.address || "",
      priceUsd,
      liquidityUsd: Number(attr.reserve_in_usd || 0),
      fdvUsd: Number(attr.fdv_usd || 0),
      marketCapUsd: Number(attr.market_cap_usd || attr.fdv_usd || 0),
      volume24hUsd: Number(attr.volume_usd?.h24 || 0),
      volume1hUsd: Number(attr.volume_usd?.h1 || 0),
      priceChange5m: Number(attr.price_change_percentage?.m5 || 0),
      priceChange1h: Number(attr.price_change_percentage?.h1 || 0),
      priceChange6h: Number(attr.price_change_percentage?.h6 || 0),
      priceChange24h: Number(attr.price_change_percentage?.h24 || 0),
      txns5m: {
        buys: Number(attr.transactions?.m5?.buys ?? 0),
        sells: Number(attr.transactions?.m5?.sells ?? 0),
      },
      txns1h: {
        buys: Number(attr.transactions?.h1?.buys ?? 0),
        sells: Number(attr.transactions?.h1?.sells ?? 0),
      },
      txns24h: {
        buys: Number(attr.transactions?.h24?.buys ?? 0),
        sells: Number(attr.transactions?.h24?.sells ?? 0),
      },
      pairAgeHours,
      pairCreatedAt: Number.isFinite(createdMs) ? createdMs : null,
      boostsCount: 0,
      isNewLaunch: pairAgeHours !== null ? pairAgeHours <= 48 : true,
      isBoosted: false,
      iconUrl: tokenMeta?.image_url,
    });
  }
}

export async function fetchSolanaNewLaunches(options?: {
  forceFresh?: boolean;
}): Promise<{
  items: SolanaLaunchItem[];
  fetchedAt: string;
  cached: boolean;
}> {
  const now = Date.now();
  if (!options?.forceFresh && launchesCache && now - launchesCache.fetchedAt < 10_000) {
    return {
      items: launchesCache.items,
      fetchedAt: new Date(launchesCache.fetchedAt).toISOString(),
      cached: true,
    };
  }

  interface DexProfileOrBoost {
    chainId?: string;
    tokenAddress?: string;
    icon?: string;
    url?: string;
    totalAmount?: number;
    amount?: number;
  }

  const headers = { Accept: "application/json", "User-Agent": "HenzyApp/1.0" };
  const [profilesRes, boostsLatestRes, boostsTopRes, gtNewRes] = await Promise.all([
    fetchJsonWithTimeout<DexProfileOrBoost[]>(
      "https://api.dexscreener.com/token-profiles/latest/v1",
      { headers },
      6000
    ),
    fetchJsonWithTimeout<DexProfileOrBoost[]>(
      "https://api.dexscreener.com/token-boosts/latest/v1",
      { headers },
      6000
    ),
    fetchJsonWithTimeout<DexProfileOrBoost[]>(
      "https://api.dexscreener.com/token-boosts/top/v1",
      { headers },
      6000
    ),
    fetchJsonWithTimeout<GtPoolPayload>(
      "https://api.geckoterminal.com/api/v2/networks/solana/new_pools?include=base_token",
      { headers },
      6000
    ),
  ]);

  const metaByMint = new Map<
    string,
    { boostsCount: number; isBoosted: boolean; isProfile: boolean; icon?: string; url?: string }
  >();

  const registerList = (
    list: DexProfileOrBoost[] | null,
    kind: "profile" | "boost"
  ) => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (entry.chainId !== "solana" || !entry.tokenAddress) continue;
      if (!isValidSolanaMint(entry.tokenAddress)) continue;
      const existing = metaByMint.get(entry.tokenAddress) ?? {
        boostsCount: 0,
        isBoosted: false,
        isProfile: false,
      };
      if (kind === "profile") existing.isProfile = true;
      if (kind === "boost") {
        existing.isBoosted = true;
        existing.boostsCount = Math.max(
          existing.boostsCount,
          Number(entry.totalAmount ?? entry.amount ?? 1)
        );
      }
      if (!existing.icon && entry.icon) existing.icon = entry.icon;
      if (!existing.url && entry.url) existing.url = entry.url;
      metaByMint.set(entry.tokenAddress, existing);
    }
  };

  registerList(profilesRes.data, "profile");
  registerList(boostsLatestRes.data, "boost");
  registerList(boostsTopRes.data, "boost");

  const mints = Array.from(metaByMint.keys()).slice(0, 28);

  interface DexPair {
    chainId?: string;
    dexId?: string;
    pairAddress?: string;
    url?: string;
    baseToken?: { address?: string; symbol?: string; name?: string };
    priceUsd?: string;
    liquidity?: { usd?: number };
    fdv?: number;
    marketCap?: number;
    volume?: { h24?: number; h1?: number };
    priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
    txns?: {
      m5?: { buys?: number; sells?: number };
      h1?: { buys?: number; sells?: number };
      h24?: { buys?: number; sells?: number };
    };
    pairCreatedAt?: number;
    info?: { imageUrl?: string };
  }

  const items: SolanaLaunchItem[] = [];
  const seenMints = new Set<string>();

  if (mints.length > 0) {
    const batchRes = await fetchJsonWithTimeout<DexPair[] | { pairs?: DexPair[] }>(
      `https://api.dexscreener.com/tokens/v1/solana/${mints.join(",")}`,
      { headers },
      6500
    );

    const pairs = Array.isArray(batchRes.data)
      ? batchRes.data
      : Array.isArray((batchRes.data as { pairs?: DexPair[] } | null)?.pairs)
        ? (batchRes.data as { pairs: DexPair[] }).pairs
        : [];

    const bestPairByMint = new Map<string, DexPair>();
    for (const p of pairs) {
      if (p.chainId !== "solana" || !p.baseToken?.address) continue;
      const mint = p.baseToken.address;
      const prev = bestPairByMint.get(mint);
      const liq = Number(p.liquidity?.usd ?? 0);
      const prevLiq = Number(prev?.liquidity?.usd ?? -1);
      if (!prev || liq > prevLiq) {
        bestPairByMint.set(mint, p);
      }
    }

    for (const mint of mints) {
      const pair = bestPairByMint.get(mint);
      const meta = metaByMint.get(mint)!;
      if (!pair || Number(pair.priceUsd || 0) <= 0) continue;
      seenMints.add(mint);
      const pairAgeHours = pair.pairCreatedAt
        ? Number(Math.max(0, (now - pair.pairCreatedAt) / 3_600_000).toFixed(2))
        : null;
      items.push({
        mint,
        symbol: (pair.baseToken?.symbol || mint.slice(0, 4)).toUpperCase(),
        name: pair.baseToken?.name || pair.baseToken?.symbol || mint.slice(0, 6),
        dexId: pair.dexId || "solana-dex",
        pairAddress: pair.pairAddress || "",
        priceUsd: Number(pair.priceUsd || 0),
        liquidityUsd: Number(pair.liquidity?.usd ?? 0),
        fdvUsd: Number(pair.fdv ?? 0),
        marketCapUsd: Number(pair.marketCap ?? pair.fdv ?? 0),
        volume24hUsd: Number(pair.volume?.h24 ?? 0),
        volume1hUsd: Number(pair.volume?.h1 ?? 0),
        priceChange5m: Number(pair.priceChange?.m5 ?? 0),
        priceChange1h: Number(pair.priceChange?.h1 ?? 0),
        priceChange6h: Number(pair.priceChange?.h6 ?? 0),
        priceChange24h: Number(pair.priceChange?.h24 ?? 0),
        txns5m: {
          buys: Number(pair.txns?.m5?.buys ?? 0),
          sells: Number(pair.txns?.m5?.sells ?? 0),
        },
        txns1h: {
          buys: Number(pair.txns?.h1?.buys ?? 0),
          sells: Number(pair.txns?.h1?.sells ?? 0),
        },
        txns24h: {
          buys: Number(pair.txns?.h24?.buys ?? 0),
          sells: Number(pair.txns?.h24?.sells ?? 0),
        },
        pairAgeHours,
        pairCreatedAt: pair.pairCreatedAt ?? null,
        boostsCount: meta.boostsCount,
        isNewLaunch: pairAgeHours !== null ? pairAgeHours <= 48 : meta.isProfile,
        isBoosted: meta.isBoosted,
        iconUrl: pair.info?.imageUrl || meta.icon,
        dexUrl: pair.url || meta.url,
      });
    }
  }

  // Always merge newly deployed on-chain Solana pools from GeckoTerminal so steady launches stream in
  appendGeckoTerminalPools(gtNewRes.data, seenMints, items, now, 40);

  // Fallback 1: DexScreener search if both DexScreener profiles/boosts and GeckoTerminal new_pools returned empty
  if (items.length === 0) {
    const searchRes = await fetchJsonWithTimeout<{ pairs?: DexPair[] }>(
      "https://api.dexscreener.com/latest/dex/search?q=pump",
      { headers },
      6500
    );
    for (const pair of searchRes.data?.pairs ?? []) {
      const mint = pair.baseToken?.address;
      if (
        pair.chainId !== "solana" ||
        !mint ||
        !isValidSolanaMint(mint) ||
        seenMints.has(mint) ||
        Number(pair.priceUsd || 0) <= 0
      ) {
        continue;
      }
      seenMints.add(mint);
      const pairAgeHours = pair.pairCreatedAt
        ? Number(Math.max(0, (now - pair.pairCreatedAt) / 3_600_000).toFixed(2))
        : null;
      items.push({
        mint,
        symbol: (pair.baseToken?.symbol || mint.slice(0, 4)).toUpperCase(),
        name: pair.baseToken?.name || pair.baseToken?.symbol || mint.slice(0, 6),
        dexId: pair.dexId || "solana-dex",
        pairAddress: pair.pairAddress || "",
        priceUsd: Number(pair.priceUsd || 0),
        liquidityUsd: Number(pair.liquidity?.usd ?? 0),
        fdvUsd: Number(pair.fdv ?? 0),
        marketCapUsd: Number(pair.marketCap ?? pair.fdv ?? 0),
        volume24hUsd: Number(pair.volume?.h24 ?? 0),
        volume1hUsd: Number(pair.volume?.h1 ?? 0),
        priceChange5m: Number(pair.priceChange?.m5 ?? 0),
        priceChange1h: Number(pair.priceChange?.h1 ?? 0),
        priceChange6h: Number(pair.priceChange?.h6 ?? 0),
        priceChange24h: Number(pair.priceChange?.h24 ?? 0),
        txns5m: {
          buys: Number(pair.txns?.m5?.buys ?? 0),
          sells: Number(pair.txns?.m5?.sells ?? 0),
        },
        txns1h: {
          buys: Number(pair.txns?.h1?.buys ?? 0),
          sells: Number(pair.txns?.h1?.sells ?? 0),
        },
        txns24h: {
          buys: Number(pair.txns?.h24?.buys ?? 0),
          sells: Number(pair.txns?.h24?.sells ?? 0),
        },
        pairAgeHours,
        pairCreatedAt: pair.pairCreatedAt ?? null,
        boostsCount: 0,
        isNewLaunch: pairAgeHours !== null ? pairAgeHours <= 48 : true,
        isBoosted: false,
        iconUrl: pair.info?.imageUrl,
        dexUrl: pair.url,
      });
      if (items.length >= 30) break;
    }
  }

  // Fallback 2: GeckoTerminal trending pools if still empty
  if (items.length === 0) {
    const gtTrending = await fetchJsonWithTimeout<GtPoolPayload>(
      "https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?include=base_token",
      { headers },
      6500
    );
    appendGeckoTerminalPools(gtTrending.data, seenMints, items, now, 35);
  }

  items.sort((a, b) => {
    const ageA = a.pairAgeHours ?? 9999;
    const ageB = b.pairAgeHours ?? 9999;
    if (ageA <= 24 && ageB > 24) return -1;
    if (ageB <= 24 && ageA > 24) return 1;
    return b.volume24hUsd - a.volume24hUsd || b.boostsCount - a.boostsCount;
  });

  if (items.length > 0) {
    launchesCache = { items, fetchedAt: now };
    return {
      items,
      fetchedAt: new Date(now).toISOString(),
      cached: false,
    };
  }

  if (launchesCache && launchesCache.items.length > 0) {
    return {
      items: launchesCache.items,
      fetchedAt: new Date(launchesCache.fetchedAt).toISOString(),
      cached: true,
    };
  }

  return {
    items: [],
    fetchedAt: new Date(now).toISOString(),
    cached: false,
  };
}

export interface SolanaLivePriceTick {
  mint: string;
  pairAddress: string;
  priceUsd: number;
  liquidityUsd: number;
  fdvUsd: number;
  marketCapUsd: number;
  volume24hUsd: number;
  volume1hUsd: number;
  priceChange5m: number;
  priceChange1h: number;
  priceChange6h: number;
  priceChange24h: number;
  txns5m: { buys: number; sells: number };
  txns1h: { buys: number; sells: number };
  txns24h: { buys: number; sells: number };
  pairAgeHours: number | null;
}

const livePricesCache = new Map<
  string,
  { prices: Record<string, SolanaLivePriceTick>; fetchedAt: number }
>();

export async function fetchSolanaLivePrices(
  rawMints: string[],
  options?: { forceFresh?: boolean }
): Promise<{
  prices: Record<string, SolanaLivePriceTick>;
  fetchedAt: string;
  cached: boolean;
}> {
  const cleanMints = Array.from(
    new Set(
      rawMints
        .map((m) => m.trim())
        .filter((m) => isValidSolanaMint(m))
    )
  ).slice(0, 30);

  const now = Date.now();
  if (cleanMints.length === 0) {
    return { prices: {}, fetchedAt: new Date(now).toISOString(), cached: false };
  }

  const cacheKey = [...cleanMints].sort().join(",");
  const cached = livePricesCache.get(cacheKey);
  if (!options?.forceFresh && cached && now - cached.fetchedAt < 3_500) {
    return {
      prices: cached.prices,
      fetchedAt: new Date(cached.fetchedAt).toISOString(),
      cached: true,
    };
  }

  interface DexPairTick {
    chainId?: string;
    pairAddress?: string;
    baseToken?: { address?: string };
    priceUsd?: string;
    liquidity?: { usd?: number };
    fdv?: number;
    marketCap?: number;
    volume?: { h24?: number; h1?: number };
    priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
    txns?: {
      m5?: { buys?: number; sells?: number };
      h1?: { buys?: number; sells?: number };
      h24?: { buys?: number; sells?: number };
    };
    pairCreatedAt?: number;
  }

  const headers = { Accept: "application/json", "User-Agent": "HenzyApp/1.0" };
  const batchRes = await fetchJsonWithTimeout<DexPairTick[] | { pairs?: DexPairTick[] }>(
    `https://api.dexscreener.com/tokens/v1/solana/${cleanMints.join(",")}`,
    { headers },
    5000
  );

  const pairs = Array.isArray(batchRes.data)
    ? batchRes.data
    : Array.isArray((batchRes.data as { pairs?: DexPairTick[] } | null)?.pairs)
      ? (batchRes.data as { pairs: DexPairTick[] }).pairs
      : [];

  const bestByMint = new Map<string, DexPairTick>();
  for (const p of pairs) {
    if (p.chainId !== "solana" || !p.baseToken?.address) continue;
    const mint = p.baseToken.address;
    const prev = bestByMint.get(mint);
    const liq = Number(p.liquidity?.usd ?? 0);
    const prevLiq = Number(prev?.liquidity?.usd ?? -1);
    if (!prev || liq > prevLiq) {
      bestByMint.set(mint, p);
    }
  }

  const prices: Record<string, SolanaLivePriceTick> = {};
  for (const [mint, pair] of bestByMint.entries()) {
    const px = Number(pair.priceUsd || 0);
    if (px <= 0) continue;
    const pairAgeHours = pair.pairCreatedAt
      ? Number(Math.max(0, (now - pair.pairCreatedAt) / 3_600_000).toFixed(2))
      : null;
    prices[mint] = {
      mint,
      pairAddress: pair.pairAddress || "",
      priceUsd: px,
      liquidityUsd: Number(pair.liquidity?.usd ?? 0),
      fdvUsd: Number(pair.fdv ?? 0),
      marketCapUsd: Number(pair.marketCap ?? pair.fdv ?? 0),
      volume24hUsd: Number(pair.volume?.h24 ?? 0),
      volume1hUsd: Number(pair.volume?.h1 ?? 0),
      priceChange5m: Number(pair.priceChange?.m5 ?? 0),
      priceChange1h: Number(pair.priceChange?.h1 ?? 0),
      priceChange6h: Number(pair.priceChange?.h6 ?? 0),
      priceChange24h: Number(pair.priceChange?.h24 ?? 0),
      txns5m: {
        buys: Number(pair.txns?.m5?.buys ?? 0),
        sells: Number(pair.txns?.m5?.sells ?? 0),
      },
      txns1h: {
        buys: Number(pair.txns?.h1?.buys ?? 0),
        sells: Number(pair.txns?.h1?.sells ?? 0),
      },
      txns24h: {
        buys: Number(pair.txns?.h24?.buys ?? 0),
        sells: Number(pair.txns?.h24?.sells ?? 0),
      },
      pairAgeHours,
    };
  }

  // Fallback for any mints missing from DexScreener via GeckoTerminal multi-token endpoint
  const missing = cleanMints.filter((m) => !prices[m]);
  if (missing.length > 0) {
    interface GtMultiPayload {
      data?: Array<{
        attributes?: {
          address?: string;
          price_usd?: string;
          fdv_usd?: string;
          market_cap_usd?: string;
          volume_usd?: { h24?: string };
          total_reserve_in_usd?: string;
        };
      }>;
    }
    const gtMulti = await fetchJsonWithTimeout<GtMultiPayload>(
      `https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/${missing.slice(0, 30).join(",")}`,
      { headers },
      4500
    );
    for (const tok of gtMulti.data?.data ?? []) {
      const mint = tok.attributes?.address;
      const px = Number(tok.attributes?.price_usd || 0);
      if (!mint || px <= 0 || prices[mint]) continue;
      prices[mint] = {
        mint,
        pairAddress: "",
        priceUsd: px,
        liquidityUsd: Number(tok.attributes?.total_reserve_in_usd || 0),
        fdvUsd: Number(tok.attributes?.fdv_usd || 0),
        marketCapUsd: Number(tok.attributes?.market_cap_usd || tok.attributes?.fdv_usd || 0),
        volume24hUsd: Number(tok.attributes?.volume_usd?.h24 || 0),
        volume1hUsd: 0,
        priceChange5m: 0,
        priceChange1h: 0,
        priceChange6h: 0,
        priceChange24h: 0,
        txns5m: { buys: 0, sells: 0 },
        txns1h: { buys: 0, sells: 0 },
        txns24h: { buys: 0, sells: 0 },
        pairAgeHours: null,
      };
    }
  }

  if (Object.keys(prices).length > 0) {
    livePricesCache.set(cacheKey, { prices, fetchedAt: now });
    if (livePricesCache.size > 40) {
      const oldest = livePricesCache.keys().next().value;
      if (oldest) livePricesCache.delete(oldest);
    }
  }

  return {
    prices,
    fetchedAt: new Date(now).toISOString(),
    cached: false,
  };
}

