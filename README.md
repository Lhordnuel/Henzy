# Henzy

**Solana DEX anti-rug analyzer, new-launch scanner, mandate wallet auditor, and risk-scaled paper swap terminal.**

Henzy is designed to protect Solana DEX traders before they ape into thin pools or bundled launches. Paste any Solana token mint address (CA) or launch token to combine live **Solana RPC on-chain checks** (mint/freeze authorities, SPL vs Token-2022 program, top-20 holders, DEX pool tagging, deployer best-effort, recent large transfers) with **CoinGecko**, **DexScreener**, and **Jupiter** telemetry — then let Gemini (`gemini-4-hydrogen` / `gemini-3.1-flash-lite`) reason skeptically about *why* risk exists and scale paper position sizing against your personal risk mandate.

---

## Core Capabilities

### 1. AI Solana Token Rug & Risk Analyzer (`POST /api/solana/rug-analyze`)
- **On-Chain Authority & Distribution Checks (Solana RPC)**:
  - Inspects `mintAuthority` and `freezeAuthority` revocation status, supply, decimals, and token program (`spl-token` vs `token-2022`).
  - Pulls top-20 largest token accounts via `getTokenLargestAccounts` and resolves actual owners via `getMultipleAccounts`, tagging DEX pools/program vaults vs concentrated wallet clusters (`top1Pct`, `top5Pct`, `top10Pct`, `top20Pct`, `nonPoolTop10Pct`).
  - Resolves best-effort deployer and recent large token transfers (`getSignaturesForAddress` + `getTransaction`).
- **Market, Pool & Slippage Telemetry**:
  - Fetches CoinGecko contract metadata (`/coins/solana/contract/{mint}`): price, 24h volume, market cap, FDV, 1h / 24h / 7d changes, and first-listed/genesis date.
  - Gracefully falls back to DexScreener pool telemetry + Jupiter `$500` swap price impact when a newly launched token is not yet indexed on CoinGecko, explicitly penalizing unindexed/fresh-pair risk.
- **Skeptical AI Risk Verdict (`0–100`) & Dynamic Mandate Sizing**:
  - Weighs all signals together to return `riskScore` (`0–100`), `riskLevel` (`Low` | `Medium` | `High` | `Extreme`), plain-English `explanation`, bulleted `redFlags`, `positiveSignals`, and a direct `recommendation`.
  - Dynamically scales paper entry size against your Mandate (`0–24` = 100%, `25–49` = 55%, `50–74` = 20% capped at 2.5% portfolio, `75–100` or missing liquidity = `$0 Do Not Enter`), capped at 5% of pool liquidity.

### 2. Live Solana Launches & Boosted Runners (`GET /api/solana/launches`)
- Aggregates DexScreener newest Solana token profiles alongside latest and top boosted tokens, batch-enriched with Solana DEX pool liquidity, FDV, 1h % move, 24h volume, pair age, and 1h buy/sell transaction flow.
- Filter by **All Launches**, **New Pairs (<48h)**, or **Boosted**, set minimum liquidity thresholds, load any token onto the interactive multi-year/live chart, or launch a 1-click **Rug Scan**.

### 3. Mandate Wallet Audit & Paper Swaps
- **Read-Only Solana Wallet Audit**: Connect Phantom/Solflare or paste any Base58 public address to inspect live SOL & SPL balances, USD valuations, concentration flags, and 1-click **Scan** triggers per SPL holding.
- **Jupiter Paper Swap Simulator**: Stages buys/sells through real Jupiter Swap quotes (`lite-api.jup.ag/swap/v1/quote`) and mandate guardrails — paper trading only, never touching private keys or live funds.

### 4. Built-in Gemini + Cloudflare Pages Diagnostics (`GET /api/health?probe=gemini`)
- Unified Web-standard backend logic (`src/server/solanaRugCore.ts`) runs identically in Node.js (`server.ts`) and Cloudflare Pages Functions (`functions/api/[[route]].ts`), with clean fallback from `gemini-4-hydrogen` to `gemini-3.1-flash-lite` and explicit `401/403` key error diagnostics.
- Test live AI connectivity anytime via `/api/health?probe=gemini` or inside the **Settings → Test Gemini** button.

---

## Project Structure

```text
.
├── server.ts                         # Local Express dev/prod server + Vite middleware
├── functions/
│   └── api/[[route]].ts              # Cloudflare Pages Functions API handler (full parity)
├── src/
│   ├── server/
│   │   └── solanaRugCore.ts          # Modular Solana RPC + CoinGecko/DexScreener + Gemini Rug Core
│   ├── components/
│   │   ├── RugAnalyzerPanel.tsx      # CA Rug Scanner UI, Mandate Sizing, Holders & Raw JSON
│   │   ├── NewLaunchesFeed.tsx       # Live DexScreener Solana New Pairs & Boosted Runners UI
│   │   ├── TradeDeskPanel.tsx        # Solana Desk (Rug Scan, Launches, Jupiter Paper Swap, Radar)
│   │   ├── FullTradeChatView.tsx     # Full Chart Canvas + Drawing Tools + Rug/Swap Dock + Chat
│   │   ├── SidebarPanel.tsx          # Portfolio, Mandate rules, Wallet SPL Audit + 1-click Scan
│   │   ├── ChatPanel.tsx             # Skeptical Solana anti-rug AI mentor & proactive setups
│   │   └── ...                       # LandingView, OnboardingChat, StudioPanel, WalletAuthGate
│   ├── services/
│   │   ├── rugAnalyzer.ts            # Rug Analyzer API client, sizing math, Launches & Health client
│   │   ├── solana.ts                 # Read-only Solana wallet context & balance risk auditor
│   │   ├── coingecko.ts              # CoinGecko historical OHLC, contract lookup & pagination
│   │   ├── jupiter.ts                # Jupiter quote simulator & Solana token registry
│   │   ├── memeResearch.ts           # DexScreener pool flow & pre-swap liquidity depth check
│   │   ├── portfolio.ts              # Mandate check engine & paper portfolio accounting
│   │   └── henzyTools.ts             # Gemini function-calling tools (Rug Scan, Launches, Swap)
│   └── types/henzy.ts                # Shared TypeScript interfaces
├── firestore.rules                   # Per-user Firestore security rules
└── .env.example                      # Environment variable template
```

---

## Setup & API Keys

### Local Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure `.env` (copy from `.env.example`):
   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   APP_URL="http://localhost:3000"

   # Optional: CoinGecko Demo or Pro API key
   COINGECKO_API_KEY=""
   VITE_COINGECKO_KEY=""

   # Optional: Custom Solana mainnet RPC endpoint (defaults to publicnode)
   VITE_SOLANA_RPC_URL="https://solana-rpc.publicnode.com"
   ```
3. Start the server on port `3000`:
   ```bash
   npm run dev
   ```
4. Typecheck, lint, and production build:
   ```bash
   npm run lint
   npm run build
   ```

### Cloudflare Pages Deployment Checklist
1. Build command: `npm run build` · Build output directory: `dist`
2. Add **Environment Variables / Secrets** in **Cloudflare Pages → Settings → Variables and Secrets** (for both Production & Preview):
   - `GEMINI_API_KEY` (required — set as **Secret**)
   - `COINGECKO_API_KEY` (optional)
   - `SOLANA_RPC_URL` or `VITE_SOLANA_RPC_URL` (optional dedicated RPC like Helius/QuickNode for higher rate limits)
3. Verify live deployment health & Gemini upstream connectivity:
   ```bash
   curl "https://your-site.pages.dev/api/health?probe=gemini"
   ```

---

## CLI (`curl`) Usage & Example Output

### 1. Check Server & Gemini API Health
```bash
curl -s "http://127.0.0.1:3000/api/health?probe=gemini" | jq .
```

### 2. Fetch Live Solana New Launches & Boosted Runners
```bash
curl -s "http://127.0.0.1:3000/api/solana/launches" | jq '.items[:3]'
```

### 3. Run AI Rug / Risk Analysis on a Solana Token CA
Input example (BONK mint):
```bash
curl -s -X POST "http://127.0.0.1:3000/api/solana/rug-analyze" \
  -H "Content-Type: application/json" \
  -d '{"mint":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"}' | jq .
```

Example JSON output:
```json
{
  "mint": "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  "verdict": {
    "riskScore": 18,
    "riskLevel": "Low",
    "summary": "Established Solana token with revoked mint/freeze authorities, deep DEX liquidity, and CoinGecko verification.",
    "explanation": "Both mint and freeze authorities are revoked, preventing arbitrary supply inflation or wallet blacklisting. Pool liquidity is deep enough that $500 swaps incur negligible slippage, though memecoins remain subject to broad sentiment drawdowns.",
    "redFlags": [
      "Token age and social volatility still create sharp 20-40% beta swings during Solana drawdowns"
    ],
    "positiveSignals": [
      "Mint and freeze authorities are both permanently revoked",
      "Indexed on CoinGecko with multi-year market history and deep DEX liquidity",
      "Top non-pool holder concentration stays below extreme whale-dump thresholds"
    ],
    "recommendation": "Standard mandate-capped paper sizing is permissible; avoid chasing vertical 1h green candles.",
    "dataQualityNotes": []
  },
  "onChain": {
    "exists": true,
    "program": "spl-token",
    "mintAuthorityRevoked": true,
    "freezeAuthorityRevoked": true,
    "top1Pct": 4.2,
    "nonPoolTop10Pct": 16.8,
    "lpStatus": {
      "status": "verified_deep_pool",
      "summary": "Deep active DEX liquidity ($12.4M across 14 pools on raydium)."
    }
  },
  "market": {
    "coingeckoIndexed": true,
    "symbol": "BONK",
    "priceUsd": 0.0000184,
    "liquidityUsd": 12400000,
    "volume24hUsd": 98500000,
    "jupiterImpact500Pct": 0.01
  },
  "sources": {
    "coingecko": "CoinGecko API",
    "solanaRpc": "https://solana-rpc.publicnode.com",
    "aiModel": "gemini-4-hydrogen"
  }
}
```

---

## AI System Prompt Used for Rug Analysis

Verbatim prompt (`SOLANA_RUG_ANALYST_SYSTEM_PROMPT` in `src/server/solanaRugCore.ts`):

```text
You are an experienced, skeptical Solana degen risk analyst and rug-prevention specialist.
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
5. Output ONLY valid JSON matching the requested schema.
```

---

## Security & Disclaimers

- **Paper Trading Only**: Henzy does not custody private keys or submit real on-chain swap transactions.
- **Market Data Attribution**: Spot metrics, contract lookups, and multi-year historical charts are powered by CoinGecko (`Data by CoinGecko API`), alongside DexScreener, Jupiter Quote API, and Solana mainnet RPC.
