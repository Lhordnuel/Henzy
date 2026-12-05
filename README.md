# Henzy

**Trading coach with a spine. Paper trading only.**

Henzy is a mobile-first crypto trading coach and voice-matched content engine. It combines live market telemetry, read-only Solana wallet context, user-defined risk mandates, and simulated spot/DEX execution to enforce calmer trading decisions — and turns that real journey into posts written in your own voice.

---

## Core Capabilities

### 1. Discovery Onboarding & Wallet Auth
- **Minimal Landing & 20-Message Discovery**: New users introduce themselves and share their trading and content goals in a rate-limited 20-message onboarding chat before unlocking the full desk.
- **Read-Only Solana Wallet Verification**: Connects Phantom or Solflare (never signs fund transfers or touches private keys) and verifies ownership via single-use server-side Ed25519 challenge signatures (`/api/auth/wallet-nonce`, `/api/auth/wallet-verify`), with a read-only address fallback.
- **Private Workspace Persistence**: Google Sign-In + Firebase Firestore (`firestore.rules`) isolates each user's profile, portfolio, mandate rules, trades, content drafts, and audit logs.

### 2. Mandate-Bound Coaching & Paper Trading
- **Hard Risk Mandate Guardrails**: Configurable max single-asset %, minimum stablecoin/cash reserve %, drawdown alert threshold, daily trade cap, and asset whitelist.
- **Code-Enforced Pre-Trade Checks**: Every paper trade (whether via chat or the Trade Desk) must pass `check_mandate` before execution is permitted, modeling a 0.1% fee and realistic slippage.
- **Deterministic Strategy Backtest**: Evaluates a 7-day momentum + 30-day volume confirmation rule on historical CoinGecko series.

### 3. Trade Desk: Meme Research, Jupiter Sim & Alpaca Paper
- **Solana Meme Research**: Queries DexScreener Solana liquidity pools and Jupiter swap impact ($500 and $2,500 depth) to assess pool age, 1h buy/sell order flow, FDV-to-liquidity ratio, and mandate fit — recommending whether to stage a small starter, wait for a pullback, or pass.
- **Jupiter Solana DEX Simulator**: Fetches live Jupiter swap quotes (`lite-api.jup.ag/swap/v1/quote`) with route breakdown and price impact before simulating paper execution.
- **Alpaca Crypto Paper Desk**: Supports major spot pairs (`BTC/USD`, `ETH/USD`, `SOL/USD`, `DOGE/USD`, `AVAX/USD`, `LINK/USD`) via Alpaca Paper API credentials when configured, or a simulated spot book backed by live CoinGecko prices.

### 4. Studio & Content Engine
- **Morning Brief**: Market snapshot, trending tokens, portfolio-vs-mandate status, and a daily decision prompt.
- **After Report**: Evaluates executed paper trades against live spot prices with structured takeaways.
- **Voice-Matched Drafting**: Analyzes your pasted past social posts (sentence length, cadence, vocabulary, emoji/hashtag habits) and drafts new posts from verified trades and briefs in your voice.
- **Audit Log**: Timestamped trail of every tool invocation, data source, and mandate check outcome.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Motion
- **Backend**: Express + TypeScript (`server.ts`)
- **AI Reasoning**: Gemini API (`@google/genai`) with streaming function calling & structured JSON voice analysis
- **Auth & Database**: Firebase Auth + Cloud Firestore
- **Wallet & Chain**: `@solana/web3.js`, `@solana/wallet-adapter-react`, Phantom & Solflare adapters (read-only)
- **Market & DEX Data**: CoinGecko API, DexScreener API, Jupiter Quote API, Alpaca Paper API (optional)

---

## Project Structure

```text
.
├── server.ts                  # Express server, API proxies, Ed25519 wallet auth & Vite middleware
├── firestore.rules            # Hardened per-user Firestore security rules
├── firebase-blueprint.json    # Firestore data schema blueprint
├── .env.example               # Environment variable template
└── src/
    ├── App.tsx                # Landing, onboarding, auth shell, and 3-column / mobile 4-tab workspace
    ├── lib/firebase.ts        # Firebase initialization & connection check
    ├── components/            # LandingView, OnboardingChat, WalletAuthGate, ChatPanel, SidebarPanel, StudioPanel, TradeDeskPanel
    ├── services/              # CoinGecko, Solana RPC, Jupiter, Alpaca, Meme Research, Portfolio, Firestore sync, Gemini tools
    └── types/henzy.ts         # Shared TypeScript interfaces
```

---

## Local Development

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your credentials:

```env
GEMINI_API_KEY="your_gemini_api_key"
APP_URL="http://localhost:3000"

# Optional: CoinGecko Demo API key (falls back to public endpoints if omitted)
VITE_COINGECKO_KEY=""

# Optional: Alpaca Paper Trading API credentials (runs simulated spot book if omitted)
ALPACA_API_KEY=""
ALPACA_SECRET_KEY=""
```

Ensure `firebase-applet-config.json` is configured with your Firebase Web App and Firestore database settings.

### 3. Run the App
```bash
npm run dev
```
The server starts on `http://localhost:3000`.

### 4. Build & Typecheck
```bash
npm run lint
npm run build
```

---

## Security & Disclaimers

- **Paper Trading Only**: Henzy does not connect to live exchange accounts, custody private keys, or execute real on-chain transactions.
- **Not Financial Advice**: All coaching prompts and meme research outputs reflect user-configured mandate rules and public market metrics without return guarantees.
- **Market Data Attribution**: Spot market metrics and historical charts are powered by CoinGecko (`Data by CoinGecko API`), alongside DexScreener and Jupiter Quote APIs for Solana DEX telemetry.
