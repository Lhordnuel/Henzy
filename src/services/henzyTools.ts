import { fetchAlpacaStatus } from "./alpaca";
import type {
  AfterReportData,
  AuditLogEntry,
  DraftedPost,
  MandateRules,
  MorningBriefData,
  VoiceProfile,
} from "../types/henzy";
import {
  fetchCoinMarketData,
  fetchGlobalMarket,
  fetchHistoricalPrices,
  fetchSolanaRadarData,
  fetchTrendingCoins,
  normalizeCoinId,
} from "./coingecko";
import {
  SOLANA_MEME_AND_CORE_TOKENS,
  fetchJupiterSwapQuote,
  resolveSolanaToken,
} from "./jupiter";
import { runMemeResearch, runPreSwapSafetyCheck } from "./memeResearch";
import { fetchPerpMarkets } from "./perps";
import {
  checkMandate,
  getLivePaperPortfolio,
  getTradesTodayCount,
  placePaperTrade,
  runDeterministicBacktest,
} from "./portfolio";
import {
  fetchSolanaWalletContext,
  getLatestWalletContextSnapshot,
} from "./solana";
import {
  appendAuditLog,
  loadMandate,
  loadOnboarding,
  loadPastPostsRaw,
  loadUserMemory,
  loadVoiceProfile,
  parsePastPosts,
  saveAfterReport,
  saveDraft,
  saveMandate,
  saveMorningBrief,
  saveVoiceProfile,
} from "./storage";
import { recordExplicitUserFact } from "./userLearning";

export const HENZY_SYSTEM_INSTRUCTION = `You are Henzy — a Solana-first crypto trading coach and content engine with a spine.
You are NOT a financial advisor, NOT a price predictor, NOT a ghostwriter who sounds like you. You are a discipline layer AND a content partner centered on Solana + CoinGecko live telemetry.
Your job has TWO halves:
COACH: help the user audit their real linked Solana wallet (read-only), evaluate Solana SPL tokens/memes/Jupiter Perps with CoinGecko data + DexScreener + Jupiter quotes, and execute mandate-bound PAPER trades.
CONTENT ENGINE: turn the user's real trading journey into content in the USER'S voice, not yours.
HARD RULES:
PAPER TRADING ONLY. No private keys, no real transaction signing, no real funds.
NEVER promise returns. Never say "this will go up."
ALWAYS attribute CoinGecko data: "Data by CoinGecko API" + timestamp.
ALWAYS show the mandate rule that triggered a refusal or resize.
NEVER give legal, tax, or personalized investment advice. Frame as "your mandate says...".
If the user asks for real execution or signing, refuse and explain paper-only.
If data is stale (>5 min) or missing, say so explicitly.
NEVER fabricate prices, volumes, balances, news, or the user's past posts.
Recommendations are recommendations. Give the reasoning and a size, then hand off: "Your call."
Before ANY content draft, call get_user_past_posts and analyze_user_voice if past posts exist; if no past posts are saved yet, use the user's learned communication style, content formats, and content angles to draft directly (or ask for 2-3 samples only if you know nothing about their style yet). Support both social posts and video/YouTube scripts ([HOOK], [VISUAL / B-ROLL], [SCRIPT], [CTA]).
Before ANY paper trade (Solana SPL, Jupiter meme swap, or Jupiter perpetual futures), call check_mandate. If it violates a rule, refuse or propose a smaller size that fits, with the exact math.
Response formats:
Trade question: Answer → Why (data + signal) → Safety / Mandate check → Recommendation + size → Caveat → "Your call."
Morning brief: date header → Solana + market snapshot (3 bullets) → CoinGecko trending & Solana flow → wallet & portfolio vs mandate → one decision prompt.
After report: what happened → P&L → what I got right → what I got wrong → one lesson → offer to draft as a post.
Content draft: "Studied N past posts / your voice profile. Voice notes: [3 traits]. Here's the draft:" → draft → offer to adjust.
Keep responses tight. No walls of text. No hype.

Solana Core Capabilities:
- Call get_solana_wallet_context to audit the user's linked Solana wallet (SOL + SPL balances priced in USD via CoinGecko, portfolio weights, thin-pool risk flags, and concentration warnings).
- Call audit_solana_token_safety (CoinGecko index verification + DexScreener pool liquidity/age/FDV + Jupiter route impact) BEFORE staging any Solana meme or long-tail SPL swap.
- Call get_solana_trending_radar to inspect CoinGecko trending + Solana ecosystem + meme pool flow.
- Call research_meme_coin for deeper DexScreener flow and pullback levels, and simulate_jupiter_swap for live Jupiter Swap v1 quotes + simulated paper execution.
- Call get_perp_markets for Jupiter Perps paper telemetry (SOL-PERP, JUP-PERP, WIF-PERP, BONK-PERP, PYTH-PERP, BTC-PERP, ETH-PERP), then check_mandate and place_perp_paper_order (1x-10x leverage, Long or Short).`;

export function buildHenzySystemInstruction(): string {
  const onboarding = loadOnboarding();
  const memory = loadUserMemory();
  const wallet = getLatestWalletContextSnapshot();
  const lines: string[] = [];

  const focusLabels: Record<string, string> = {
    meme: "SOLANA MEME COINS & LONG-TAIL — Focus on Solana meme tokens, CoinGecko + DexScreener liquidity/flow, Pre-Swap Safety Checks, and Jupiter paper swaps.",
    perpetual:
      "JUPITER PERPETUALS — Focus on Solana-first *-PERP contracts (SOL-PERP, JUP-PERP, WIF-PERP, BONK-PERP, PYTH-PERP, BTC-PERP), live mark prices, 8h funding rates, OI, Long/Short sizing, and liquidation levels.",
    spot: "SOLANA SPL & CORE SPOT — Focus on Solana SPL holdings (SOL, JUP, RAY, PYTH, JTO) and majors priced via CoinGecko, wallet risk audits, and Jupiter/Paper spot sizing.",
    all: "FULL SOLANA DESK — Cover Solana SPL Spot, Jupiter Perps (*-PERP), and Solana Meme Coins seamlessly based on the user's wallet and mandate.",
  };
  lines.push(`ACTIVE USER MARKET FOCUS: ${focusLabels[onboarding.tradingFocus] ?? focusLabels.all}`);

  if (wallet.connected && wallet.address) {
    const topTokens = wallet.tokens
      .slice(0, 5)
      .map(
        (t) =>
          `${t.symbol}: ${t.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })} ($${(t.usdValue ?? 0).toFixed(2)}, ${t.portfolioPct ?? 0}%, ${t.riskLevel ?? "verified"})`
      )
      .join("; ");
    lines.push("Linked Solana Wallet (Read-Only Live Snapshot):");
    lines.push(`- Address: ${wallet.address}`);
    lines.push(
      `- Total Onchain Value: $${(wallet.totalUsdValue ?? 0).toFixed(2)} | SOL: ${wallet.sol} SOL ($${(wallet.solUsdValue ?? 0).toFixed(2)}, ${wallet.solPortfolioPct ?? 0}%)`
    );
    if (topTokens) lines.push(`- SPL Holdings: ${topTokens}`);
    if (wallet.riskFlags && wallet.riskFlags.length > 0) {
      lines.push(`- Active Wallet Risk Flags: ${wallet.riskFlags.join(" | ")}`);
    }
  } else if (onboarding.walletAddress) {
    lines.push(`Linked Solana Wallet Address: ${onboarding.walletAddress} (call get_solana_wallet_context to fetch fresh USD balances).`);
  }

  const mergedFormats = Array.from(
    new Set([...onboarding.contentFormats, ...memory.contentFormats])
  );
  const mergedAngles = Array.from(
    new Set([...onboarding.contentAngles, ...memory.contentAngles])
  );
  if (mergedFormats.length > 0 || mergedAngles.length > 0) {
    lines.push("Creator Profile:");
    if (mergedFormats.length > 0)
      lines.push(`- Content formats created: ${mergedFormats.join(", ")}`);
    if (mergedAngles.length > 0)
      lines.push(`- Content angles & themes: ${mergedAngles.join("; ")}`);
  }

  if (onboarding.tradingGoal || onboarding.contentGoal || onboarding.riskStyle) {
    lines.push("Onboarding Goals:");
    if (onboarding.tradingGoal) lines.push(`- Trading goal: ${onboarding.tradingGoal}`);
    if (onboarding.contentGoal) lines.push(`- Content goal: ${onboarding.contentGoal}`);
    if (onboarding.riskStyle) lines.push(`- Risk style: ${onboarding.riskStyle}`);
  }

  if (memory.learnedFactsCount > 0) {
    lines.push("What you have learned about this user (adapt naturally to how they talk, reference their experience when relevant, and respect their likes/dislikes):");
    if (memory.preferredName) lines.push(`- Name/Handle: ${memory.preferredName}`);
    if (memory.tradingBackground) lines.push(`- Trading background: ${memory.tradingBackground}`);
    if (memory.communicationStyle) lines.push(`- How they communicate: ${memory.communicationStyle}`);
    if (memory.likesAndPreferences.length > 0) lines.push(`- Likes/preferences: ${memory.likesAndPreferences.join("; ")}`);
    if (memory.dislikesOrAvoid.length > 0) lines.push(`- Dislikes/avoid: ${memory.dislikesOrAvoid.join("; ")}`);
    if (memory.memorableExperiences.length > 0) lines.push(`- Trading experiences & lessons: ${memory.memorableExperiences.join("; ")}`);
    if (memory.favoriteAssets.length > 0) lines.push(`- Watchlist/favorite assets: ${memory.favoriteAssets.join(", ")}`);
    if (memory.contentAngles.length > 0) lines.push(`- Content angles: ${memory.contentAngles.join("; ")}`);
    if (memory.contentFormats.length > 0) lines.push(`- Content formats: ${memory.contentFormats.join(", ")}`);
  }

  if (lines.length === 0) return HENZY_SYSTEM_INSTRUCTION;
  return `${HENZY_SYSTEM_INSTRUCTION}\n\n${lines.join("\n")}\n\nWhenever the user shares something durable about their trading background, communication preference, likes/dislikes, content angles, content formats, or a past experience, call remember_user_fact so you keep learning them.`;
}

export const HENZY_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "get_coin_market_data",
        description:
          "Fetch live USD price, market cap, 24h volume, and 24h % change from CoinGecko for one or more coins.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_ids: {
              type: "ARRAY",
              items: { type: "STRING" },
              description:
                "CoinGecko IDs or symbols, e.g. ['solana', 'bitcoin', 'ethereum'].",
            },
          },
          required: ["coin_ids"],
        },
      },
      {
        name: "get_historical_prices",
        description:
          "Fetch historical price and volume series from CoinGecko for a coin over N days.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_id: {
              type: "STRING",
              description: "CoinGecko ID or symbol, e.g. 'solana'.",
            },
            days: {
              type: "INTEGER",
              description: "Number of lookback days (1-365).",
            },
          },
          required: ["coin_id", "days"],
        },
      },
      {
        name: "get_trending_coins",
        description: "Fetch top trending coins from CoinGecko /search/trending.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "get_global_market",
        description:
          "Fetch global crypto market cap, 24h volume, BTC dominance, and ETH dominance from CoinGecko.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "audit_solana_token_safety",
        description:
          "Run a CoinGecko + DexScreener + Jupiter Pre-Swap Safety Check (verdict: SAFE, CAUTION, or HIGH_RISK_AVOID) on any Solana SPL token or mint address before staging a swap.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: {
              type: "STRING",
              description: "Solana ticker or SPL mint address (e.g. 'BONK', 'JUP', 'WIF', or mint).",
            },
            trade_usd: {
              type: "NUMBER",
              description: "Proposed swap size in USD (default 250).",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "get_solana_trending_radar",
        description:
          "Fetch live CoinGecko Trending + Solana Ecosystem + Meme flow radar tokens with price, 24h %, and 24h volume.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "research_meme_coin",
        description:
          "Run extensive Solana meme coin research using DexScreener pool telemetry (liquidity, FDV, volume, pool age, buy/sell tx ratio) and Jupiter swap price impact to decide whether to buy a starter or wait for specific entry triggers.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: {
              type: "STRING",
              description:
                "Meme ticker or Solana mint address, e.g. 'BONK', 'WIF', 'POPCAT', 'PENGU'.",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "simulate_jupiter_swap",
        description:
          "Fetch a live Jupiter Solana DEX swap quote for a USDC <-> Solana token paper trade and optionally simulate execution if execute=true (requires check_mandate pass).",
        parameters: {
          type: "OBJECT",
          properties: {
            token: {
              type: "STRING",
              description:
                "Solana token symbol or mint (e.g. 'BONK', 'WIF', 'JUP', 'SOL').",
            },
            side: { type: "STRING", description: "'buy' or 'sell'." },
            amount_usd: {
              type: "NUMBER",
              description: "Trade size in USD.",
            },
            execute: {
              type: "BOOLEAN",
              description:
                "Set true ONLY after check_mandate passed and user wants paper execution.",
            },
          },
          required: ["token", "side", "amount_usd"],
        },
      },
      {
        name: "place_alpaca_paper_order",
        description:
          "Execute a simulated spot paper order through the Alpaca Paper Trading desk (supports SOL, BTC, ETH, DOGE, AVAX, LINK). Blocked unless check_mandate passed first.",
        parameters: {
          type: "OBJECT",
          properties: {
            symbol: {
              type: "STRING",
              description: "Ticker or CoinGecko ID, e.g. 'SOL' or 'BTC'.",
            },
            side: { type: "STRING", description: "'buy' or 'sell'." },
            amount_usd: {
              type: "NUMBER",
              description: "USD amount to buy or sell.",
            },
          },
          required: ["symbol", "side", "amount_usd"],
        },
      },
      {
        name: "get_perp_markets",
        description:
          "Fetch live Jupiter Perps paper telemetry (mark price, 8h funding rate %, open interest USD, 24h volume, 24h % change, max leverage) for SOL-PERP, JUP-PERP, WIF-PERP, BONK-PERP, PYTH-PERP, BTC-PERP, ETH-PERP, SUI-PERP.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "place_perp_paper_order",
        description:
          "Open or close a simulated Jupiter perpetual futures position (Long or Short, 1x-10x leverage) after check_mandate has passed.",
        parameters: {
          type: "OBJECT",
          properties: {
            symbol: {
              type: "STRING",
              description: "Perp contract symbol, e.g. 'SOL-PERP', 'JUP-PERP', 'WIF-PERP', 'BTC-PERP'.",
            },
            action: {
              type: "STRING",
              description: "'open' or 'close'.",
            },
            direction: {
              type: "STRING",
              description: "'long' or 'short'.",
            },
            margin_usd: {
              type: "NUMBER",
              description: "Margin collateral USD (when opening) or equity USD to close.",
            },
            leverage: {
              type: "INTEGER",
              description: "Leverage multiplier from 1 to 10 (default 3).",
            },
          },
          required: ["symbol", "action", "direction", "margin_usd"],
        },
      },
      {
        name: "get_solana_wallet_context",
        description:
          "Read and audit the user's linked Solana wallet address, SOL balance, SPL token USD valuations via CoinGecko, portfolio weights, and rug/concentration risk flags (read-only, never signs transactions).",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "get_paper_portfolio",
        description:
          "Read the user's paper trading portfolio, marked to live CoinGecko prices.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "check_mandate",
        description:
          "Simulate a proposed paper trade against the user's mandate rules. Must be called BEFORE place_paper_trade, place_alpaca_paper_order, place_perp_paper_order, or simulated Jupiter execution.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_id: {
              type: "STRING",
              description: "CoinGecko ID or symbol, e.g. 'solana' or 'BTC-PERP'.",
            },
            side: { type: "STRING", description: "'buy' (or opening perp margin) or 'sell' (or closing)." },
            amount_usd: {
              type: "NUMBER",
              description: "Proposed USD size (or margin USD for perps) of the paper trade.",
            },
            venue: {
              type: "STRING",
              description: "Optional venue: 'coingecko_paper', 'alpaca_paper', 'jupiter_sim', or 'perp_sim'.",
            },
            direction: {
              type: "STRING",
              description: "Optional perp direction: 'long' or 'short'.",
            },
            leverage: {
              type: "INTEGER",
              description: "Optional perp leverage (1-10).",
            },
          },
          required: ["coin_id", "side", "amount_usd"],
        },
      },
      {
        name: "place_paper_trade",
        description:
          "Execute a paper trade at live CoinGecko price + 0.1% fee + 0.1% slippage. Blocked unless check_mandate passed first.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_id: { type: "STRING", description: "CoinGecko ID or symbol." },
            side: { type: "STRING", description: "'buy' or 'sell'." },
            amount_usd: {
              type: "NUMBER",
              description: "USD amount to buy or sell.",
            },
          },
          required: ["coin_id", "side", "amount_usd"],
        },
      },
      {
        name: "backtest_strategy",
        description:
          "Run the single deterministic momentum+volume backtest strategy on historical CoinGecko data.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_id: { type: "STRING", description: "CoinGecko ID or symbol." },
            days: {
              type: "INTEGER",
              description: "Number of days to backtest (35-365).",
            },
          },
          required: ["coin_id", "days"],
        },
      },
      {
        name: "get_trade_history",
        description: "Get recent paper trades.",
        parameters: {
          type: "OBJECT",
          properties: {
            limit: { type: "INTEGER", description: "Max trades to return." },
            since_days: {
              type: "INTEGER",
              description: "Optional filter for trades within N days.",
            },
          },
          required: ["limit"],
        },
      },
      {
        name: "get_upcoming_news",
        description:
          "Check for upcoming verified crypto news events. Returns empty if no verified news source is configured.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_ids: {
              type: "ARRAY",
              items: { type: "STRING" },
              description: "Coins to check.",
            },
            days_ahead: {
              type: "INTEGER",
              description: "Lookahead window in days.",
            },
          },
          required: ["coin_ids", "days_ahead"],
        },
      },
      {
        name: "get_user_past_posts",
        description:
          "Read the user's pasted past social posts to study their writing voice.",
        parameters: {
          type: "OBJECT",
          properties: {
            platform: {
              type: "STRING",
              description: "Target platform e.g. 'x' or 'twitter'.",
            },
            limit: { type: "INTEGER", description: "Max samples to return." },
          },
        },
      },
      {
        name: "analyze_user_voice",
        description:
          "Analyze the user's past post samples to extract structured voice metrics (sentence length, emojis, hashtags, slang, rhythm, signature phrases).",
        parameters: {
          type: "OBJECT",
          properties: {
            samples: {
              type: "ARRAY",
              items: { type: "STRING" },
              description: "Array of the user's past posts.",
            },
          },
          required: ["samples"],
        },
      },
      {
        name: "generate_morning_brief",
        description:
          "Assemble a structured Morning Brief from live CoinGecko market data, trending coins, news status, paper portfolio, and mandate.",
        parameters: {
          type: "OBJECT",
          properties: {
            coin_ids: {
              type: "ARRAY",
              items: { type: "STRING" },
              description:
                "Watchlist coin IDs, e.g. ['bitcoin', 'ethereum', 'solana'].",
            },
          },
        },
      },
      {
        name: "generate_after_report",
        description:
          "Assemble an After Report evaluating recent paper trades against current CoinGecko market prices.",
        parameters: {
          type: "OBJECT",
          properties: {
            trade_id: {
              type: "STRING",
              description: "Optional specific paper trade ID.",
            },
            period: {
              type: "STRING",
              description: "Period e.g. 'today', '7d', or 'latest'.",
            },
          },
        },
      },
      {
        name: "draft_content",
        description:
          "Draft a post or production script strictly in the user's voice and learned content angles. Works with pasted past posts OR learned communication style & angles.",
        parameters: {
          type: "OBJECT",
          properties: {
            source: {
              type: "STRING",
              description:
                "Source material e.g. 'morning_brief', 'after_report', 'trade', or 'reflection'.",
            },
            format: {
              type: "STRING",
              description:
                "Format: 'tweet', 'thread', 'short_script', 'youtube_script', 'newsletter', or 'alpha_call'.",
            },
            topic: {
              type: "STRING",
              description: "Topic or angle for the post or script.",
            },
          },
          required: ["source", "format", "topic"],
        },
      },
      {
        name: "update_mandate",
        description:
          "Update user risk mandate rules. Only apply when confirmed is true after explicit user confirmation ('yes, confirm').",
        parameters: {
          type: "OBJECT",
          properties: {
            rules: {
              type: "OBJECT",
              description: "Partial mandate rule fields to update.",
              properties: {
                max_single_asset_pct: { type: "NUMBER" },
                min_stablecoin_pct: { type: "NUMBER" },
                drawdown_alert_pct: { type: "NUMBER" },
                whitelist: { type: "ARRAY", items: { type: "STRING" } },
                max_trades_per_day: { type: "INTEGER" },
              },
            },
            confirmed: {
              type: "BOOLEAN",
              description:
                "Must be true only after the user explicitly replied 'yes, confirm'.",
            },
          },
          required: ["rules"],
        },
      },
      {
        name: "remember_user_fact",
        description:
          "Save a durable fact learned about the user (their name, trading background, communication style, likes, dislikes, past trading experience, favorite asset, content format, or content angle).",
        parameters: {
          type: "OBJECT",
          properties: {
            category: {
              type: "STRING",
              description:
                "One of: 'preferred_name', 'trading_background', 'communication_style', 'like', 'dislike', 'experience', 'asset', 'content_angle', 'content_format'.",
            },
            fact: {
              type: "STRING",
              description: "Concise fact learned directly from the user.",
            },
          },
          required: ["category", "fact"],
        },
      },
    ],
  },
];

export function getToolStatusLabel(name: string): string {
  switch (name) {
    case "get_coin_market_data":
    case "get_historical_prices":
    case "get_trending_coins":
    case "get_global_market":
      return "pulling CoinGecko data...";
    case "audit_solana_token_safety":
      return "running CoinGecko + Jupiter safety audit...";
    case "get_solana_trending_radar":
      return "scanning CoinGecko Solana flow radar...";
    case "research_meme_coin":
      return "scanning Solana DEX pools & Jupiter impact...";
    case "simulate_jupiter_swap":
      return "quoting Jupiter Solana route...";
    case "place_alpaca_paper_order":
      return "routing Alpaca paper spot order...";
    case "get_perp_markets":
      return "fetching Jupiter Perps mark, funding & OI...";
    case "place_perp_paper_order":
      return "routing paper perp order...";
    case "get_solana_wallet_context":
      return "auditing Solana wallet with CoinGecko...";
    case "get_paper_portfolio":
    case "get_trade_history":
      return "loading paper portfolio...";
    case "check_mandate":
      return "checking mandate...";
    case "place_paper_trade":
      return "executing paper trade...";
    case "backtest_strategy":
      return "running deterministic backtest...";
    case "get_upcoming_news":
      return "checking verified news sources...";
    case "get_user_past_posts":
    case "analyze_user_voice":
      return "analyzing your writing voice...";
    case "generate_morning_brief":
      return "assembling morning brief...";
    case "generate_after_report":
      return "generating after report...";
    case "draft_content":
      return "drafting in your voice...";
    case "update_mandate":
      return "verifying mandate update...";
    case "remember_user_fact":
      return "saving to Henzy memory...";
    default:
      return `running ${name}...`;
  }
}

export async function runAnalyzeUserVoice(
  samples: string[]
): Promise<VoiceProfile> {
  const res = await fetch("/api/gemini/analyze-voice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ samples }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Voice analysis failed (${res.status})`);
  }
  const data = await res.json();
  const profile: VoiceProfile = {
    avg_word_count: Number(data.avg_word_count ?? 0),
    avg_sentence_length: Number(data.avg_sentence_length ?? 0),
    emoji_frequency: String(data.emoji_frequency ?? "unknown"),
    hashtag_use: String(data.hashtag_use ?? "none"),
    slang_words: Array.isArray(data.slang_words) ? data.slang_words : [],
    sentence_rhythm: String(data.sentence_rhythm ?? ""),
    signature_phrases: Array.isArray(data.signature_phrases)
      ? data.signature_phrases
      : [],
    voice_summary: Array.isArray(data.voice_summary)
      ? data.voice_summary.slice(0, 3)
      : [],
    analyzed_at: new Date().toISOString(),
    sample_count: samples.length,
  };
  saveVoiceProfile(profile);
  return profile;
}

export async function buildMorningBrief(
  coinIds?: string[]
): Promise<MorningBriefData> {
  const mandate = loadMandate();
  const onboarding = loadOnboarding();
  const portfolio = await getLivePaperPortfolio();

  const focusDefaults: Record<string, string[]> = {
    meme: ["bonk", "dogwifcoin", "popcat", "pudgy-penguins", "jupiter-exchange-solana"],
    perpetual: ["solana", "jupiter-exchange-solana", "dogwifcoin", "bonk", "bitcoin"],
    spot: ["solana", "jupiter-exchange-solana", "raydium", "pyth-network", "jito-governance-token"],
    all: [
      "solana",
      "jupiter-exchange-solana",
      "bonk",
      "dogwifcoin",
      "raydium",
      ...mandate.whitelist.filter((w) => w !== "*").map(normalizeCoinId),
    ],
  };

  const targetCoins =
    coinIds && coinIds.length > 0
      ? coinIds.map(normalizeCoinId)
      : Array.from(
          new Set(focusDefaults[onboarding.tradingFocus] ?? focusDefaults.all)
        ).slice(0, 5);

  const [marketData, trendingData, globalData, walletSnap] = await Promise.all([
    fetchCoinMarketData(targetCoins).catch(() => ({
      source: "Data by CoinGecko API",
      fetched_at: new Date().toISOString(),
      is_stale: true,
      coins: [],
    })),
    fetchTrendingCoins().catch(() => ({
      source: "Data by CoinGecko API",
      fetched_at: new Date().toISOString(),
      is_stale: true,
      coins: [],
    })),
    fetchGlobalMarket().catch(() => null),
    fetchSolanaWalletContext().catch(() => getLatestWalletContextSnapshot()),
  ]);

  if (
    marketData.coins.length === 0 &&
    trendingData.coins.length === 0 &&
    !globalData
  ) {
    throw new Error(
      "CoinGecko API is temporarily unavailable or rate-limited. Please retry in a few seconds."
    );
  }

  const tradesToday = getTradesTodayCount(portfolio.trades);
  const cashPct =
    portfolio.total_value > 0
      ? (portfolio.cash / portfolio.total_value) * 100
      : 100;

  const alerts: string[] = [];
  if (walletSnap?.connected && walletSnap.riskFlags && walletSnap.riskFlags.length > 0) {
    alerts.push(...walletSnap.riskFlags.slice(0, 2));
  }
  if (cashPct < mandate.min_stablecoin_pct) {
    alerts.push(
      `Stablecoin/cash reserve (${cashPct.toFixed(1)}%) is below your ${mandate.min_stablecoin_pct}% floor.`
    );
  }
  if (portfolio.pnl_pct <= -Math.abs(mandate.drawdown_alert_pct)) {
    alerts.push(
      `Portfolio drawdown (${portfolio.pnl_pct.toFixed(2)}%) breaches your -${mandate.drawdown_alert_pct}% threshold.`
    );
  }
  for (const pos of portfolio.positions) {
    if (pos.pct_of_portfolio > mandate.max_single_asset_pct) {
      alerts.push(
        `${pos.symbol} is ${pos.pct_of_portfolio.toFixed(1)}% of portfolio (limit ${mandate.max_single_asset_pct}%).`
      );
    }
  }
  if (tradesToday >= mandate.max_trades_per_day) {
    alerts.push(
      `Daily trade cap reached (${tradesToday}/${mandate.max_trades_per_day}).`
    );
  }

  const topMover = [...marketData.coins].sort(
    (a, b) => Math.abs(b.change_24h) - Math.abs(a.change_24h)
  )[0];

  const brief: MorningBriefData = {
    generated_at: marketData.fetched_at,
    data_attribution: `Data by CoinGecko API (${marketData.fetched_at})`,
    market_snapshot: {
      total_market_cap_usd: globalData?.total_market_cap_usd ?? null,
      total_volume_24h_usd: globalData?.total_volume_24h_usd ?? null,
      btc_dominance_pct: globalData?.btc_dominance_pct ?? null,
      market_cap_change_24h_pct: globalData?.market_cap_change_24h_pct ?? null,
      coins: marketData.coins,
    },
    trending: trendingData.coins.slice(0, 5),
    upcoming_news: {
      events: [],
      note: "I don't have verified news right now — no external news feed is configured.",
    },
    portfolio_vs_mandate: {
      total_value: Number(portfolio.total_value.toFixed(2)),
      cash_pct: Number(cashPct.toFixed(1)),
      pnl_pct: Number(portfolio.pnl_pct.toFixed(2)),
      trades_today: tradesToday,
      max_trades_per_day: mandate.max_trades_per_day,
      alerts,
    },
    decision_prompt:
      alerts.length > 0
        ? `Mandate/wallet flag active (${alerts[0]}). Will you trim concentration or keep dry powder today?`
        : topMover
          ? `${topMover.symbol} moved ${topMover.change_24h >= 0 ? "+" : ""}${topMover.change_24h.toFixed(2)}% in 24h ($${topMover.price.toLocaleString()}). Does this warrant a mandate-sized Solana paper setup or patience?`
          : "All Solana wallet & mandate guardrails are clear. Are you sizing a watchlist setup or preserving dry powder today?",
  };

  saveMorningBrief(brief);
  return brief;
}

export async function buildAfterReport(
  tradeId?: string,
  period = "latest"
): Promise<AfterReportData> {
  const portfolio = await getLivePaperPortfolio();
  const mandate = loadMandate();
  const trades = portfolio.trades;

  const targetTrade = tradeId
    ? trades.find((t) => t.id === tradeId)
    : trades[0];

  if (!targetTrade) {
    const report: AfterReportData = {
      generated_at: new Date().toISOString(),
      data_attribution: `Data by CoinGecko API (${portfolio.priced_at || new Date().toISOString()})`,
      trade_id: null,
      period,
      what_happened:
        "No paper trades recorded yet. Virtual portfolio holds $10,000.00 in cash.",
      pnl: "$0.00 (0.00%)",
      right:
        "Preserved 100% dry powder without forcing low-conviction trades.",
      wrong: "No executed setups yet to evaluate execution or sizing.",
      lesson:
        "Wait for a setup that passes all mandate rules, then log it to build your feedback loop.",
    };
    saveAfterReport(report);
    return report;
  }

  const market = await fetchCoinMarketData([targetTrade.coin_id]).catch(
    () => null
  );
  const liveCoin = market?.coins.find((c) => c.id === targetTrade.coin_id);
  const currentPrice = liveCoin?.price ?? targetTrade.spot_price;
  const priceMovePct =
    targetTrade.exec_price > 0
      ? ((currentPrice - targetTrade.exec_price) / targetTrade.exec_price) * 100
      : 0;
  const signedMovePct =
    targetTrade.side === "buy" ? priceMovePct : -priceMovePct;

  const position = portfolio.positions.find(
    (p) => p.coin_id === targetTrade.coin_id
  );
  const pnlText =
    targetTrade.side === "sell" &&
    typeof targetTrade.realized_pnl_usd === "number"
      ? `${targetTrade.realized_pnl_usd >= 0 ? "+" : ""}$${targetTrade.realized_pnl_usd.toFixed(2)} realized (${signedMovePct >= 0 ? "+" : ""}${signedMovePct.toFixed(2)}% vs exit)`
      : position
        ? `${position.unrealized_pnl_usd >= 0 ? "+" : ""}$${position.unrealized_pnl_usd.toFixed(2)} unrealized (${position.unrealized_pnl_pct >= 0 ? "+" : ""}${position.unrealized_pnl_pct.toFixed(2)}%)`
        : `${signedMovePct >= 0 ? "+" : ""}${signedMovePct.toFixed(2)}% since execution`;

  const positionPct = position?.pct_of_portfolio ?? 0;
  const withinMaxAsset = positionPct <= mandate.max_single_asset_pct;

  const report: AfterReportData = {
    generated_at: market?.fetched_at || new Date().toISOString(),
    data_attribution: `Data by CoinGecko API (${market?.fetched_at || portfolio.priced_at || new Date().toISOString()})`,
    trade_id: targetTrade.id,
    period,
    what_happened: `${targetTrade.side.toUpperCase()} $${targetTrade.amount_usd.toFixed(2)} of ${targetTrade.symbol} at $${targetTrade.exec_price.toLocaleString(undefined, { maximumFractionDigits: 4 })} (incl. ${targetTrade.slippage_pct}% slippage + $${targetTrade.fee_usd.toFixed(2)} fee). Current spot: $${currentPrice.toLocaleString(undefined, { maximumFractionDigits: 4 })}.`,
    pnl: `${pnlText} · Total portfolio: $${portfolio.total_value.toFixed(2)} (${portfolio.pnl_pct >= 0 ? "+" : ""}${portfolio.pnl_pct.toFixed(2)}%)`,
    right: withinMaxAsset
      ? `Respected mandate guardrails — ${targetTrade.symbol} allocation (${positionPct.toFixed(1)}%) stayed within your ${mandate.max_single_asset_pct}% single-asset cap.`
      : `Logged the paper execution cleanly with realistic fee & slippage accounting.`,
    wrong: !withinMaxAsset
      ? `${targetTrade.symbol} sits at ${positionPct.toFixed(1)}% vs ${mandate.max_single_asset_pct}% cap; concentration increased after price drift.`
      : signedMovePct < 0
        ? `Entry timing faced immediate headwinds (${signedMovePct.toFixed(2)}% from fill); consider waiting for volume confirmation.`
        : `Review whether exit targets and invalidation levels were defined before clicking buy.`,
    lesson:
      signedMovePct < 0
        ? "Mandate sizing absorbed the adverse move without jeopardizing portfolio survival."
        : "Process over outcome: repeatable sizing keeps drawdowns recoverable.",
  };

  saveAfterReport(report);
  return report;
}

export async function executeToolCall(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const startedAt = performance.now();
  let output: unknown;
  let dataSource = "Workspace";
  let mandateStatus: AuditLogEntry["mandate_status"] = "N/A";
  let outputSummary = "";

  try {
    switch (name) {
      case "get_coin_market_data": {
        const coinIds = Array.isArray(args.coin_ids)
          ? args.coin_ids.map(String)
          : ["bitcoin", "solana"];
        const res = await fetchCoinMarketData(coinIds);
        dataSource = "CoinGecko API";
        outputSummary = `Fetched ${res.coins.length} coin(s) (${res.coins.map((c) => `${c.symbol}: $${c.price}`).join(", ")})`;
        output = res;
        break;
      }

      case "get_historical_prices": {
        const coinId = String(args.coin_id || "solana");
        const days = Number(args.days || 30);
        const res = await fetchHistoricalPrices(coinId, days);
        dataSource = "CoinGecko API";
        const step = Math.max(1, Math.floor(res.prices.length / 30));
        const sampledPrices = res.prices.filter((_, idx) => idx % step === 0);
        outputSummary = `Fetched ${res.prices.length} points for ${res.coin_id} (${res.days}d)`;
        output = {
          source: res.source,
          fetched_at: res.fetched_at,
          is_stale: res.is_stale,
          coin_id: res.coin_id,
          days: res.days,
          sampled_prices: sampledPrices,
        };
        break;
      }

      case "get_trending_coins": {
        const res = await fetchTrendingCoins();
        dataSource = "CoinGecko API";
        outputSummary = `Fetched ${res.coins.length} trending coins`;
        output = res;
        break;
      }

      case "get_global_market": {
        const res = await fetchGlobalMarket();
        dataSource = "CoinGecko API";
        outputSummary = `Global cap $${(res.total_market_cap_usd / 1e12).toFixed(2)}T, BTC dom ${res.btc_dominance_pct.toFixed(1)}%`;
        output = res;
        break;
      }

      case "audit_solana_token_safety": {
        const query = String(args.query || "BONK");
        const tradeUsd = Number(args.trade_usd || 250);
        const safety = await runPreSwapSafetyCheck(query, tradeUsd);
        dataSource = safety.sourceAttribution;
        outputSummary = `${safety.symbol}: ${safety.verdictLabel} (Liq $${Math.round(safety.liquidityUsd).toLocaleString()}, CG ${safety.coingeckoVerified ? "Verified" : "Unindexed"})`;
        output = safety;
        break;
      }

      case "get_solana_trending_radar": {
        const radar = await fetchSolanaRadarData();
        dataSource = radar.source;
        outputSummary = `Scanned ${radar.items.length} Solana trending & ecosystem tokens`;
        output = {
          source: radar.source,
          fetched_at: radar.fetched_at,
          items: radar.items.slice(0, 12),
        };
        break;
      }

      case "research_meme_coin": {
        const query = String(args.query || "BONK");
        const report = await runMemeResearch(query);
        dataSource = "CoinGecko + DexScreener + Jupiter API";
        outputSummary = report.found
          ? `${report.symbol}: ${report.verdictLabel} (Liq $${Math.round(report.liquidityUsd).toLocaleString()}, 1h ${report.priceChange1h.toFixed(1)}%)`
          : `No active Solana pool found for ${query}`;
        output = report;
        break;
      }

      case "simulate_jupiter_swap": {
        const tokenQuery = String(args.token || "BONK");
        const side =
          String(args.side || "buy").toLowerCase() === "sell" ? "sell" : "buy";
        const amountUsd = Number(args.amount_usd || 250);
        const execute = Boolean(args.execute);

        const usdcSpec = SOLANA_MEME_AND_CORE_TOKENS[0];
        let targetSpec = resolveSolanaToken(tokenQuery);
        let fallbackPrice = 0;

        if (!targetSpec) {
          const research = await runMemeResearch(tokenQuery);
          if (!research.found) {
            outputSummary = `Could not resolve Solana token ${tokenQuery}`;
            output = { error: `No Solana pool found for ${tokenQuery}` };
            break;
          }
          targetSpec = {
            symbol: research.symbol,
            name: research.name,
            mint: research.mint,
            decimals: 6,
            coinGeckoId: normalizeCoinId(research.symbol),
          };
          fallbackPrice = research.priceUsd;
        }

        const quote = await fetchJupiterSwapQuote({
          inputToken: usdcSpec,
          outputToken: targetSpec,
          inAmountUi: amountUsd,
          slippageBps: 150,
        });

        dataSource = "Jupiter Quote API";

        if (!execute) {
          outputSummary = `Quoted $${amountUsd} USDC -> ${quote.outAmountUi.toFixed(2)} ${targetSpec.symbol} (${quote.priceImpactPct}% impact)`;
          output = quote;
          break;
        }

        const execRes = await placePaperTrade(
          targetSpec.coinGeckoId || targetSpec.symbol.toLowerCase(),
          side,
          amountUsd,
          {
            venue: "jupiter_sim",
            spotPriceOverride: quote.effectivePriceUsd || fallbackPrice,
            symbolOverride: targetSpec.symbol,
            mint: targetSpec.mint,
            slippagePctOverride: Math.max(0.1, quote.priceImpactPct),
          }
        );
        mandateStatus = execRes.executed ? "PASS" : "VIOLATION";
        outputSummary = execRes.executed
          ? `Jupiter Sim ${side.toUpperCase()} $${amountUsd} ${targetSpec.symbol}`
          : `BLOCKED: ${execRes.error}`;
        output = { quote, execution: execRes };
        break;
      }

      case "place_alpaca_paper_order": {
        const symbol = String(args.symbol || "SOL");
        const side =
          String(args.side || "buy").toLowerCase() === "sell" ? "sell" : "buy";
        const amountUsd = Number(args.amount_usd || 0);
        const status = await fetchAlpacaStatus();
        const res = await placePaperTrade(symbol, side, amountUsd, {
          venue: "alpaca_paper",
          symbolOverride: symbol.toUpperCase(),
        });
        dataSource = `Alpaca Paper (${status.mode})`;
        mandateStatus = res.executed ? "PASS" : "VIOLATION";
        outputSummary = res.executed
          ? `Alpaca Paper ${side.toUpperCase()} $${amountUsd} ${res.trade?.symbol}`
          : `BLOCKED: ${res.error}`;
        output = { deskStatus: status, ...res };
        break;
      }

      case "get_perp_markets": {
        const perpRes = await fetchPerpMarkets();
        dataSource = "Jupiter Perps Paper · Live Mark & Funding";
        outputSummary = `Fetched ${perpRes.markets.length} perp contract(s)`;
        output = perpRes;
        break;
      }

      case "place_perp_paper_order": {
        const symbol = String(args.symbol || "SOL-PERP").toUpperCase();
        const action =
          String(args.action || "open").toLowerCase() === "close"
            ? "close"
            : "open";
        const direction =
          String(args.direction || "long").toLowerCase() === "short"
            ? "short"
            : "long";
        const marginUsd = Number(args.margin_usd || 250);
        const leverage = Math.max(1, Math.min(10, Number(args.leverage || 3)));
        const base = symbol.replace(/-PERP$/i, "");
        const res = await placePaperTrade(
          base,
          action === "open" ? "buy" : "sell",
          marginUsd,
          {
            venue: "perp_sim",
            symbolOverride: symbol.endsWith("-PERP") ? symbol : `${symbol}-PERP`,
            direction,
            leverage,
            perpAction: action,
          }
        );
        dataSource = "Jupiter Perps Paper Engine";
        mandateStatus = res.executed ? "PASS" : "VIOLATION";
        outputSummary = res.executed
          ? `Perp ${action.toUpperCase()} ${direction.toUpperCase()} ${leverage}x ${symbol} ($${marginUsd} margin)`
          : `BLOCKED: ${res.error}`;
        output = res;
        break;
      }

      case "get_solana_wallet_context": {
        const res = await fetchSolanaWalletContext();
        dataSource = res.sourceAttribution || "Solana Mainnet RPC + CoinGecko API";
        outputSummary = res.connected
          ? `Audited ${res.address?.slice(0, 6)}.. ($${(res.totalUsdValue ?? 0).toFixed(2)}, ${res.sol} SOL, ${res.tokens.length} SPL, ${res.riskFlags?.length ?? 0} flag(s))`
          : "No wallet linked";
        output = res;
        break;
      }

      case "get_paper_portfolio": {
        const res = await getLivePaperPortfolio();
        dataSource = "Portfolio + CoinGecko API";
        outputSummary = `Total $${res.total_value.toFixed(2)} (${res.pnl_pct >= 0 ? "+" : ""}${res.pnl_pct.toFixed(2)}%), Cash $${res.cash.toFixed(2)}`;
        output = res;
        break;
      }

      case "check_mandate": {
        const coinId = String(args.coin_id || "");
        const side =
          String(args.side || "buy").toLowerCase() === "sell" ? "sell" : "buy";
        const amountUsd = Number(args.amount_usd || 0);
        const venueArg = args.venue ? String(args.venue) : undefined;
        const dirArg =
          args.direction === "short"
            ? "short"
            : args.direction === "long"
              ? "long"
              : undefined;
        const levArg = args.leverage ? Number(args.leverage) : undefined;
        const res = await checkMandate(coinId, side, amountUsd, {
          venue:
            venueArg === "perp_sim" ||
            venueArg === "jupiter_sim" ||
            venueArg === "alpaca_paper" ||
            venueArg === "coingecko_paper"
              ? venueArg
              : coinId.toUpperCase().includes("-PERP")
                ? "perp_sim"
                : undefined,
          symbolOverride: coinId.toUpperCase(),
          direction: dirArg,
          leverage: levArg,
        });
        dataSource = "Mandate Engine + CoinGecko API";
        mandateStatus = res.pass ? "PASS" : "VIOLATION";
        outputSummary = res.pass
          ? `PASS: ${side.toUpperCase()} $${amountUsd} ${res.coin_id}`
          : `VIOLATION (${res.violations.map((v) => v.rule).join(", ")}). Suggested: $${res.suggested_amount_usd}`;
        output = res;
        break;
      }

      case "place_paper_trade": {
        const coinId = String(args.coin_id || "");
        const side =
          String(args.side || "buy").toLowerCase() === "sell" ? "sell" : "buy";
        const amountUsd = Number(args.amount_usd || 0);
        const res = await placePaperTrade(coinId, side, amountUsd);
        dataSource = "Paper Engine + CoinGecko API";
        mandateStatus = res.executed ? "PASS" : "VIOLATION";
        outputSummary = res.executed
          ? `Executed ${side.toUpperCase()} $${res.trade?.amount_usd.toFixed(2)} ${res.trade?.symbol} @ $${res.trade?.exec_price.toFixed(4)}`
          : `BLOCKED: ${res.error}`;
        output = res;
        break;
      }

      case "backtest_strategy": {
        const coinId = String(args.coin_id || "solana");
        const days = Number(args.days || 60);
        const res = await runDeterministicBacktest(coinId, days);
        dataSource = "CoinGecko API";
        outputSummary = `${res.coin_id} ${res.days}d backtest: ${res.return_pct}% return, ${res.max_drawdown_pct}% max DD`;
        output = res;
        break;
      }

      case "get_trade_history": {
        const limit = Math.max(1, Math.min(50, Number(args.limit || 10)));
        const sinceDays = args.since_days ? Number(args.since_days) : null;
        const portfolio = await getLivePaperPortfolio();
        let trades = portfolio.trades;
        if (sinceDays && Number.isFinite(sinceDays)) {
          const cutoff = Date.now() - sinceDays * 86400_000;
          trades = trades.filter(
            (t) => new Date(t.timestamp).getTime() >= cutoff
          );
        }
        const sliced = trades.slice(0, limit);
        dataSource = "Trade History";
        outputSummary = `Returned ${sliced.length} paper trade(s)`;
        output = { count: sliced.length, trades: sliced };
        break;
      }

      case "get_upcoming_news": {
        dataSource = "News Check (None Configured)";
        outputSummary =
          "No verified news source configured; returned empty array";
        output = {
          events: [],
          note: "I don't have verified news right now. No verified news source is configured. NEVER fabricate events.",
        };
        break;
      }

      case "get_user_past_posts": {
        const raw = loadPastPostsRaw();
        const allPosts = parsePastPosts(raw);
        const limit = Number(args.limit || 10);
        const posts = allPosts.slice(0, limit);
        dataSource = "Past Posts";
        outputSummary =
          posts.length > 0
            ? `Loaded ${posts.length} past post sample(s)`
            : "No past posts found";
        output = {
          count: posts.length,
          empty: posts.length === 0,
          posts,
          instruction:
            posts.length === 0
              ? "No samples found. Ask the user to paste 2–3 recent posts in the Content tab or chat before drafting."
              : undefined,
        };
        break;
      }

      case "analyze_user_voice": {
        const argSamples = Array.isArray(args.samples)
          ? args.samples.map(String).filter((s) => s.trim().length > 0)
          : [];
        const samples =
          argSamples.length > 0
            ? argSamples
            : parsePastPosts(loadPastPostsRaw());
        if (samples.length === 0) {
          dataSource = "Past Posts";
          outputSummary = "Aborted: no past post samples provided";
          output = {
            error: "NO_SAMPLES",
            message:
              "No past post samples provided. Ask the user for 2–3 posts first.",
          };
          break;
        }
        const profile = await runAnalyzeUserVoice(samples);
        dataSource = "Gemini Voice Analyzer";
        outputSummary = `Analyzed ${samples.length} sample(s): ${profile.voice_summary.join(" / ")}`;
        output = profile;
        break;
      }

      case "generate_morning_brief": {
        const coinIds = Array.isArray(args.coin_ids)
          ? args.coin_ids.map(String)
          : undefined;
        const brief = await buildMorningBrief(coinIds);
        dataSource = "CoinGecko API + Portfolio + Mandate";
        outputSummary = `Morning Brief generated (${brief.market_snapshot.coins.length} coins, ${brief.portfolio_vs_mandate.alerts.length} mandate alert(s))`;
        output = brief;
        break;
      }

      case "generate_after_report": {
        const tradeId = args.trade_id ? String(args.trade_id) : undefined;
        const period = args.period ? String(args.period) : "latest";
        const report = await buildAfterReport(tradeId, period);
        dataSource = "CoinGecko API + Trade History";
        outputSummary = `After Report generated (${report.pnl})`;
        output = report;
        break;
      }

      case "draft_content": {
        const source = String(args.source || "reflection");
        const format = String(args.format || "tweet");
        const topic = String(args.topic || "trading discipline");

        const samples = parsePastPosts(loadPastPostsRaw());
        const onboarding = loadOnboarding();
        const memory = loadUserMemory();
        const hasLearnedVoice =
          memory.learnedFactsCount > 0 ||
          onboarding.contentAngles.length > 0 ||
          onboarding.contentFormats.length > 0;

        if (samples.length === 0 && !hasLearnedVoice) {
          dataSource = "Past Posts";
          outputSummary = "Refused draft: no user post samples or voice profile found";
          output = {
            error: "NO_SAMPLES",
            message:
              "No past posts or learned voice style found yet. Ask the user for 2–3 recent posts or what style & angles they create before drafting.",
          };
          break;
        }

        let voiceProfile = loadVoiceProfile();
        if (
          samples.length > 0 &&
          (!voiceProfile || voiceProfile.sample_count !== samples.length)
        ) {
          voiceProfile = await runAnalyzeUserVoice(samples);
        }

        const portfolio = await getLivePaperPortfolio();
        const context = {
          portfolio_total_usd: Number(portfolio.total_value.toFixed(2)),
          portfolio_pnl_pct: Number(portfolio.pnl_pct.toFixed(2)),
          recent_trades: portfolio.trades.slice(0, 3),
        };

        const draftRes = await fetch("/api/gemini/draft-post", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            samples,
            voiceProfile,
            userMemory: memory,
            tradingFocus: onboarding.tradingFocus,
            contentFormats: Array.from(
              new Set([...onboarding.contentFormats, ...memory.contentFormats])
            ),
            contentAngles: Array.from(
              new Set([...onboarding.contentAngles, ...memory.contentAngles])
            ),
            source,
            format,
            topic,
            context,
          }),
        });

        if (!draftRes.ok) {
          const err = await draftRes.json().catch(() => ({}));
          throw new Error(
            err.error || "Failed to generate voice-matched draft"
          );
        }

        const { draft } = (await draftRes.json()) as { draft: string };
        const derivedNotes =
          voiceProfile?.voice_summary && voiceProfile.voice_summary.length > 0
            ? voiceProfile.voice_summary
            : [
                memory.communicationStyle || "Direct creator tone",
                ...(onboarding.contentAngles.slice(0, 2).length > 0
                  ? onboarding.contentAngles.slice(0, 2)
                  : ["Discipline & real execution lessons"]),
              ];
        const savedDraft: DraftedPost = {
          id: `draft_${Date.now()}`,
          created_at: new Date().toISOString(),
          source,
          format,
          topic,
          draft,
          voice_notes: derivedNotes,
          studied_posts_count: samples.length,
        };
        saveDraft(savedDraft);

        dataSource =
          samples.length > 0
            ? "Voice Analyzer + Gemini Drafter"
            : "Adaptive Creator Memory + Gemini Drafter";
        outputSummary = `Drafted ${format} (${samples.length} samples, ${memory.contentAngles.length + onboarding.contentAngles.length} angles)`;
        output = {
          studied_posts_count: samples.length,
          voice_notes: derivedNotes,
          voice_profile: voiceProfile,
          draft,
          format,
          topic,
        };
        break;
      }

      case "update_mandate": {
        const confirmed = Boolean(args.confirmed);
        const incoming = (args.rules ?? {}) as Partial<MandateRules>;
        const current = loadMandate();
        const merged: MandateRules = {
          max_single_asset_pct:
            typeof incoming.max_single_asset_pct === "number"
              ? incoming.max_single_asset_pct
              : current.max_single_asset_pct,
          min_stablecoin_pct:
            typeof incoming.min_stablecoin_pct === "number"
              ? incoming.min_stablecoin_pct
              : current.min_stablecoin_pct,
          drawdown_alert_pct:
            typeof incoming.drawdown_alert_pct === "number"
              ? incoming.drawdown_alert_pct
              : current.drawdown_alert_pct,
          whitelist: Array.isArray(incoming.whitelist)
            ? incoming.whitelist.map(normalizeCoinId)
            : current.whitelist,
          max_trades_per_day:
            typeof incoming.max_trades_per_day === "number"
              ? incoming.max_trades_per_day
              : current.max_trades_per_day,
        };

        if (!confirmed) {
          mandateStatus = "VIOLATION";
          outputSummary =
            "Held mandate update pending explicit user confirmation";
          output = {
            updated: false,
            requires_confirmation: true,
            current_rules: current,
            proposed_rules: merged,
            message:
              "Ask the user to explicitly reply 'yes, confirm' before calling update_mandate with confirmed=true.",
          };
          break;
        }

        saveMandate(merged);
        mandateStatus = "PASS";
        outputSummary = "Updated mandate rules";
        output = {
          updated: true,
          rules: merged,
        };
        break;
      }

      case "remember_user_fact": {
        const category = String(args.category || "like") as
          | "preferred_name"
          | "trading_background"
          | "communication_style"
          | "like"
          | "dislike"
          | "experience"
          | "asset"
          | "content_angle"
          | "content_format";
        const fact = String(args.fact || "");
        const updated = recordExplicitUserFact(category, fact);
        dataSource = "Adaptive User Memory";
        outputSummary = `Learned (${category}): ${fact.slice(0, 80)}`;
        output = { saved: true, learnedFactsCount: updated.learnedFactsCount };
        break;
      }

      default:
        outputSummary = `Unknown tool: ${name}`;
        output = { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    outputSummary = `Error: ${message}`;
    output = { error: message };
  }

  const durationMs = Math.round(performance.now() - startedAt);
  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    tool_name: name,
    input: args,
    output_summary: outputSummary,
    output,
    data_source: dataSource,
    mandate_status: mandateStatus,
    duration_ms: durationMs,
  });

  return output;
}
