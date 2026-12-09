import type { OhlcCandle } from "../services/coingecko";
import { TradingChartCanvas } from "./TradingChartCanvas";

export interface ChartPoint {
  ts: number;
  price: number;
  volume?: number;
}

export type ChartTimeframe = "24H" | "7D" | "30D" | "90D" | "1Y" | "5Y" | "ALL";

interface PriceChartProps {
  coinId?: string;
  symbol: string;
  name?: string;
  mint?: string;
  points: ChartPoint[];
  candles?: OhlcCandle[];
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  loading?: boolean;
  error?: string | null;
  entryPrice?: number | null;
  sourceLabel?: string;
  onRetry?: () => void;
  onOpenFullChart?: () => void;
}

export function PriceChart({
  coinId,
  symbol,
  name,
  mint,
  points,
  candles,
  timeframe,
  onTimeframeChange,
  loading = false,
  error = null,
  entryPrice = null,
  sourceLabel = "Data by CoinGecko API",
  onRetry,
  onOpenFullChart,
}: PriceChartProps) {
  const derivedCandles: OhlcCandle[] =
    candles && candles.length >= 2
      ? candles
      : points.map((pt, idx) => {
          const prev = idx > 0 ? points[idx - 1].price : pt.price;
          return {
            ts: pt.ts,
            open: prev,
            high: Math.max(prev, pt.price),
            low: Math.min(prev, pt.price),
            close: pt.price,
            volume: pt.volume ?? 0,
          };
        });

  return (
    <TradingChartCanvas
      coinId={coinId || symbol.toLowerCase()}
      symbol={symbol}
      name={name}
      mint={mint}
      candles={derivedCandles}
      timeframe={timeframe}
      onTimeframeChange={onTimeframeChange}
      loading={loading}
      error={error}
      entryPrice={entryPrice}
      sourceLabel={sourceLabel}
      onRetry={onRetry}
      compact
      onOpenFullChart={onOpenFullChart}
    />
  );
}
