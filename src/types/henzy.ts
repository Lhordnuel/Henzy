export type TradeVenue = "coingecko_paper" | "jupiter_sim";

export type TradingMarketFocus = "meme" | "spot" | "all";

export type ContentFormatPreference =
  | "tweet"
  | "thread"
  | "short_script"
  | "youtube_script"
  | "newsletter"
  | "alpha_call";

export interface MandateRules {
  max_single_asset_pct: number;
  min_stablecoin_pct: number;
  drawdown_alert_pct: number;
  whitelist: string[];
  max_trades_per_day: number;
}

export interface PaperPosition {
  coin_id: string;
  symbol: string;
  qty: number;
  avg_entry_price: number;
  mint?: string;
  venue?: TradeVenue;
  direction?: "long" | "short";
  leverage?: number;
  margin_usd?: number;
  liquidation_price?: number;
}

export interface EnrichedPosition extends PaperPosition {
  current_price: number;
  amount_usd: number;
  pct_of_portfolio: number;
  unrealized_pnl_usd: number;
  unrealized_pnl_pct: number;
}

export interface PaperTrade {
  id: string;
  timestamp: string;
  venue?: TradeVenue;
  coin_id: string;
  symbol: string;
  side: "buy" | "sell";
  direction?: "long" | "short";
  leverage?: number;
  margin_usd?: number;
  liquidation_price?: number;
  amount_usd: number;
  spot_price: number;
  exec_price: number;
  fee_usd: number;
  slippage_pct: number;
  qty: number;
  realized_pnl_usd?: number;
}

export interface PaperPortfolio {
  cash: number;
  initial_cash: number;
  positions: PaperPosition[];
  trades: PaperTrade[];
}

export interface PortfolioSnapshot {
  cash: number;
  initial_cash: number;
  positions: EnrichedPosition[];
  total_value: number;
  pnl_usd: number;
  pnl_pct: number;
  trades: PaperTrade[];
  priced_at: string | null;
}

export interface MandateViolation {
  rule: string;
  current_pct: number | null;
  proposed_pct: number | null;
  limit: number | string;
  detail: string;
}

export interface MandateCheckResult {
  pass: boolean;
  coin_id: string;
  side: "buy" | "sell";
  requested_amount_usd: number;
  violations: MandateViolation[];
  suggested_amount_usd: number;
  math_summary: string;
  checked_at: string;
}

export interface CoinMarketItem {
  id: string;
  symbol: string;
  name: string;
  price: number;
  market_cap: number;
  volume_24h: number;
  change_24h: number;
}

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
    status:
      | "verified_deep_pool"
      | "burn_or_lock_unverified"
      | "no_pool_detected"
      | "thin_unlocked_risk";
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

export interface MandateRugSizing {
  recommendedUsd: number;
  maxMandateUsd: number;
  scaleFactorPct: number;
  portfolioPct: number;
  stance: "STANDARD_SIZE" | "REDUCED_SIZE" | "MICRO_STARTER" | "DO_NOT_ENTER";
  whitelistBlocked: boolean;
  rationale: string;
}

export interface SolanaRugAnalysis {
  mint: string;
  verdict: RugAiVerdict;
  onChain: SolanaOnChainReport;
  market: SolanaMarketContextReport;
  sizing: MandateRugSizing;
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

export interface GeminiHealthDiagnostic {
  ok: boolean;
  runtime?: string;
  hasGeminiKey: boolean;
  modelPrimary?: string;
  modelFallback?: string;
  probe?: {
    ok: boolean;
    model?: string;
    latencyMs?: number;
    status?: number;
    error?: string;
  };
}

export interface WalletTokenBalance {
  mint: string;
  symbol: string;
  amount: number;
  decimals: number;
  coinId?: string;
  name?: string;
  priceUsd?: number;
  usdValue?: number;
  change24hPct?: number;
  portfolioPct?: number;
  liquidityUsd?: number;
  fdvUsd?: number;
  riskLevel?: "verified" | "caution" | "high_risk";
  riskNote?: string;
}

export interface WalletContextData {
  connected: boolean;
  address: string | null;
  sol: number;
  solPriceUsd?: number;
  solUsdValue?: number;
  solChange24hPct?: number;
  solPortfolioPct?: number;
  totalUsdValue?: number;
  tokens: WalletTokenBalance[];
  riskFlags?: string[];
  auditSummary?: string;
  sourceAttribution?: string;
  read_only: true;
  fetched_at: string;
  note?: string;
}

export interface SolanaRadarItem {
  id: string;
  symbol: string;
  name: string;
  mint?: string;
  priceUsd: number;
  change24hPct: number;
  volume24hUsd: number;
  marketCapUsd: number;
  marketCapRank: number | null;
  category: "trending" | "solana_ecosystem" | "meme";
  isTrending?: boolean;
}

export interface SolanaPreSwapSafety {
  query: string;
  symbol: string;
  name: string;
  mint: string;
  verdict: "SAFE" | "CAUTION" | "HIGH_RISK_AVOID";
  verdictLabel: string;
  coingeckoVerified: boolean;
  coingeckoPriceUsd: number | null;
  dexPriceUsd: number;
  liquidityUsd: number;
  fdvUsd: number;
  fdvToLiquidityRatio: number | null;
  volume24hUsd: number;
  pairAgeHours: number | null;
  buyPressureRatio1h: number;
  jupiterImpactPct: number | null;
  checks: Array<{
    label: string;
    status: "pass" | "warn" | "fail";
    detail: string;
  }>;
  summary: string;
  mandateFitNote: string;
  sourceAttribution: string;
  checkedAt: string;
}

export interface VoiceProfile {
  avg_word_count: number;
  avg_sentence_length: number;
  emoji_frequency: string;
  hashtag_use: string;
  slang_words: string[];
  sentence_rhythm: string;
  signature_phrases: string[];
  voice_summary: string[];
  analyzed_at: string;
  sample_count: number;
}

export interface MorningBriefData {
  generated_at: string;
  data_attribution: string;
  market_snapshot: {
    total_market_cap_usd: number | null;
    total_volume_24h_usd: number | null;
    btc_dominance_pct: number | null;
    market_cap_change_24h_pct: number | null;
    coins: CoinMarketItem[];
  };
  trending: Array<{
    id: string;
    symbol: string;
    name: string;
    market_cap_rank: number | null;
    change_24h: number | null;
  }>;
  upcoming_news: {
    events: Array<{ title: string; date: string; source: string }>;
    note: string;
  };
  portfolio_vs_mandate: {
    total_value: number;
    cash_pct: number;
    pnl_pct: number;
    trades_today: number;
    max_trades_per_day: number;
    alerts: string[];
  };
  decision_prompt: string;
}

export interface AfterReportData {
  generated_at: string;
  data_attribution: string;
  trade_id: string | null;
  period: string;
  what_happened: string;
  pnl: string;
  right: string;
  wrong: string;
  lesson: string;
}

export interface DraftedPost {
  id: string;
  created_at: string;
  source: string;
  format: string;
  topic: string;
  draft: string;
  voice_notes: string[];
  studied_posts_count: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  tool_name: string;
  input: Record<string, unknown>;
  output_summary: string;
  output: unknown;
  data_source: string;
  mandate_status?: "PASS" | "VIOLATION" | "N/A";
  duration_ms: number;
}

export interface ProactiveOpportunityMeta {
  coinId: string;
  symbol: string;
  side: "buy" | "sell";
  suggestedUsd: number;
  headline: string;
  signalType: "pullback" | "momentum" | "position_review" | "watchlist";
  marketKind?: "meme" | "spot";
}

export interface ChatMessage {
  id: string;
  role: "user" | "henzy";
  text: string;
  timestamp: string;
  toolCalls?: string[];
  isError?: boolean;
  proactive?: ProactiveOpportunityMeta;
}

export interface OnboardingProfile {
  tradingGoal: string;
  contentGoal: string;
  riskStyle: string;
  tradingFocus: TradingMarketFocus;
  contentFormats: ContentFormatPreference[];
  contentAngles: string[];
  messagesUsed: number;
  completed: boolean;
  walletAddress?: string;
  walletVerified: boolean;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  walletAddress?: string;
  walletVerified: boolean;
  tradingGoal?: string;
  contentGoal?: string;
  riskStyle?: string;
  tradingFocus?: TradingMarketFocus;
  contentFormats?: ContentFormatPreference[];
  contentAngles?: string[];
  onboardingMessagesUsed: number;
  onboardingCompleted: boolean;
}

export interface JupiterQuoteSummary {
  inputSymbol: string;
  outputSymbol: string;
  inputMint: string;
  outputMint: string;
  inAmountUi: number;
  outAmountUi: number;
  priceImpactPct: number;
  effectivePriceUsd: number;
  routeLabels: string[];
  slippageBps: number;
  quotedAt: string;
}

export interface MemeResearchReport {
  query: string;
  found: boolean;
  fetchedAt: string;
  sourceAttribution: string;
  symbol: string;
  name: string;
  mint: string;
  dexId: string;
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
  txns24h: { buys: number; sells: number };
  txns1h: { buys: number; sells: number };
  pairAgeHours: number | null;
  buyPressureRatio1h: number;
  jupiterImpact500Pct: number | null;
  jupiterImpact2500Pct: number | null;
  verdict: "CONSIDER_STARTER" | "WAIT_FOR_PULLBACK" | "HIGH_RISK_AVOID";
  verdictLabel: string;
  whenToBuy: string;
  reasons: string[];
  riskFlags: string[];
  mandateFitNote: string;
}

export interface HenzyUserMemory {
  preferredName?: string;
  tradingBackground: string;
  communicationStyle: string;
  likesAndPreferences: string[];
  dislikesOrAvoid: string[];
  memorableExperiences: string[];
  favoriteAssets: string[];
  contentAngles: string[];
  contentFormats: string[];
  learnedFactsCount: number;
  updatedAt: string;
}

export type DrawingToolType =
  | "cursor"
  | "trendline"
  | "ray"
  | "hline"
  | "vline"
  | "channel"
  | "fib"
  | "zone"
  | "long_pos"
  | "short_pos"
  | "measure"
  | "brush"
  | "text";

export interface ChartAnchor {
  ts: number;
  price: number;
}

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingToolType, "cursor">;
  p1: ChartAnchor;
  p2?: ChartAnchor;
  p3?: ChartAnchor; // channel offset or R:R stop/target
  points?: ChartAnchor[]; // freehand brush points
  text?: string; // text annotation callout
  color?: string;
  lineWidth?: number;
}

