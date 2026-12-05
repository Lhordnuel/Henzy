import { useId, useMemo, useRef, useState } from "react";

export interface ChartPoint {
  ts: number;
  price: number;
  volume?: number;
}

export type ChartTimeframe = "24H" | "7D" | "30D" | "90D";

interface PriceChartProps {
  symbol: string;
  name?: string;
  points: ChartPoint[];
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  loading?: boolean;
  error?: string | null;
  entryPrice?: number | null;
  sourceLabel?: string;
}

function formatPrice(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1000) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  return `$${val.toPrecision(4)}`;
}

function formatAxisTime(ts: number, tf: ChartTimeframe): string {
  const dt = new Date(ts);
  if (tf === "24H") {
    return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return dt.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function PriceChart({
  symbol,
  name,
  points,
  timeframe,
  onTimeframeChange,
  loading = false,
  error = null,
  entryPrice = null,
  sourceLabel = "Data by CoinGecko API",
}: PriceChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradientId = useId().replace(/:/g, "");

  const width = 560;
  const height = 210;
  const padTop = 14;
  const padBottom = 34; // leaves clean band for volume bars
  const padLeft = 4;
  const padRight = 4;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const stats = useMemo(() => {
    if (points.length === 0) return null;
    const prices = points.map((p) => p.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const first = points[0].price;
    const last = points[points.length - 1].price;
    const deltaPct = first > 0 ? ((last - first) / first) * 100 : 0;
    const maxVol = Math.max(
      1,
      ...points.map((p) => (typeof p.volume === "number" ? p.volume : 0))
    );
    return { min, max, first, last, deltaPct, maxVol };
  }, [points]);

  const activePoint =
    hoverIdx !== null && points[hoverIdx]
      ? points[hoverIdx]
      : points[points.length - 1] ?? null;

  const displayDeltaPct = useMemo(() => {
    if (!stats || !activePoint || stats.first <= 0) return 0;
    return ((activePoint.price - stats.first) / stats.first) * 100;
  }, [stats, activePoint]);

  const isPositive = displayDeltaPct >= 0;
  const strokeColor = isPositive ? "#34D399" : "#F87171";

  const coords = useMemo(() => {
    if (!stats || points.length < 2) return [];
    const span = stats.max - stats.min;
    const safeMin = span === 0 ? stats.min * 0.99 : stats.min - span * 0.08;
    const safeMax = span === 0 ? stats.max * 1.01 : stats.max + span * 0.08;
    const range = Math.max(1e-12, safeMax - safeMin);

    return points.map((p, i) => {
      const x = padLeft + (i / (points.length - 1)) * plotW;
      const y = padTop + (1 - (p.price - safeMin) / range) * plotH;
      return { x, y, point: p, safeMin, safeMax, range };
    });
  }, [points, stats, plotW, plotH]);

  const linePath = useMemo(() => {
    if (coords.length < 2) return "";
    return coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
  }, [coords]);

  const areaPath = useMemo(() => {
    if (coords.length < 2) return "";
    const bottomY = padTop + plotH;
    return `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${bottomY} L${coords[0].x.toFixed(1)},${bottomY} Z`;
  }, [linePath, coords, plotH]);

  const entryY = useMemo(() => {
    if (
      !entryPrice ||
      !Number.isFinite(entryPrice) ||
      coords.length === 0
    ) {
      return null;
    }
    const { safeMin, safeMax, range } = coords[0];
    if (entryPrice < safeMin || entryPrice > safeMax) return null;
    return padTop + (1 - (entryPrice - safeMin) / range) * plotH;
  }, [entryPrice, coords, plotH]);

  const updateHoverFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || points.length < 2) return;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (points.length - 1));
    setHoverIdx(idx);
  };

  const timeframes: ChartTimeframe[] = ["24H", "7D", "30D", "90D"];

  return (
    <div className="rounded-2xl bg-[#0B0B0E] border border-white/[0.08] p-4 space-y-3">
      {/* Price & Delta Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold text-white">{symbol}</span>
            {name && (
              <span className="text-xs text-[#71717A] truncate">{name}</span>
            )}
          </div>
          <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-2xl font-semibold tracking-tight text-white">
              {activePoint ? formatPrice(activePoint.price) : "—"}
            </span>
            {stats && (
              <span
                className={`text-xs font-medium ${
                  isPositive ? "text-emerald-400" : "text-red-400"
                }`}
              >
                {isPositive ? "+" : ""}
                {displayDeltaPct.toFixed(2)}% ({timeframe})
              </span>
            )}
          </div>
          <div className="text-[11px] text-[#71717A] tabular-nums mt-0.5">
            {activePoint
              ? `${formatAxisTime(activePoint.ts, timeframe)} · ${new Date(activePoint.ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
              : sourceLabel}
          </div>
        </div>

        {/* Timeframe Selector */}
        <div className="flex items-center gap-0.5 p-1 rounded-xl bg-black border border-white/[0.08] shrink-0">
          {timeframes.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                className={`min-h-[30px] px-2 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? "bg-[#F4F4F5] text-black font-semibold"
                    : "text-[#8E8E98] hover:text-white"
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Chart Canvas */}
      <div className="relative h-[190px] w-full select-none touch-none">
        {loading ? (
          <div className="h-full w-full rounded-xl bg-black/50 border border-white/[0.05] flex items-center justify-center">
            <div className="space-y-2 text-center">
              <div className="h-1.5 w-28 mx-auto rounded-full bg-white/[0.08] animate-pulse" />
              <div className="text-[11px] text-[#71717A]">
                Loading {symbol} series...
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="h-full w-full rounded-xl bg-black/40 border border-white/[0.06] flex items-center justify-center p-4 text-center text-xs text-[#8E8E98]">
            {error}
          </div>
        ) : coords.length < 2 ? (
          <div className="h-full w-full rounded-xl bg-black/40 border border-white/[0.06] flex items-center justify-center text-xs text-[#71717A]">
            No historical series available for {symbol}.
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="w-full h-full overflow-visible cursor-crosshair"
            onPointerMove={(e) => updateHoverFromClientX(e.clientX)}
            onPointerDown={(e) => updateHoverFromClientX(e.clientX)}
            onPointerLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={strokeColor}
                  stopOpacity="0.22"
                />
                <stop
                  offset="100%"
                  stopColor={strokeColor}
                  stopOpacity="0.0"
                />
              </linearGradient>
            </defs>

            {/* Subtle horizontal reference gridlines */}
            {[0.2, 0.5, 0.8].map((frac) => {
              const y = padTop + frac * plotH;
              return (
                <line
                  key={frac}
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="rgba(255,255,255,0.05)"
                  strokeDasharray="3 4"
                />
              );
            })}

            {/* Average Entry Price Reference Line if user holds position */}
            {entryY !== null && entryPrice && (
              <g>
                <line
                  x1={padLeft}
                  y1={entryY}
                  x2={width - padRight}
                  y2={entryY}
                  stroke="rgba(244,244,245,0.45)"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
                <text
                  x={width - padRight - 4}
                  y={entryY - 5}
                  textAnchor="end"
                  fill="#E4E4E7"
                  fontSize="10"
                >
                  Entry {formatPrice(entryPrice)}
                </text>
              </g>
            )}

            {/* Volume Histogram Bars at Bottom */}
            {stats &&
              coords.map((c, idx) => {
                const vol = c.point.volume ?? 0;
                if (vol <= 0) return null;
                const barH = Math.max(2, (vol / stats.maxVol) * 24);
                const barW = Math.max(1.5, plotW / coords.length - 1);
                return (
                  <rect
                    key={idx}
                    x={c.x - barW / 2}
                    y={height - barH - 2}
                    width={barW}
                    height={barH}
                    rx="1"
                    fill={
                      hoverIdx === idx
                        ? "rgba(244,244,245,0.55)"
                        : "rgba(255,255,255,0.12)"
                    }
                  />
                );
              })}

            {/* Area & Curve */}
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Hover / Active Crosshair */}
            {(() => {
              const target =
                hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];
              if (!target) return null;
              return (
                <g>
                  {hoverIdx !== null && (
                    <line
                      x1={target.x}
                      y1={padTop}
                      x2={target.x}
                      y2={padTop + plotH}
                      stroke="rgba(255,255,255,0.22)"
                      strokeWidth="1"
                    />
                  )}
                  <circle
                    cx={target.x}
                    cy={target.y}
                    r={hoverIdx !== null ? 4.5 : 3.2}
                    fill="#000000"
                    stroke={strokeColor}
                    strokeWidth="2"
                  />
                </g>
              );
            })()}
          </svg>
        )}
      </div>

      {/* Period Low / High + Attribution Footer */}
      <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px] text-[#71717A] tabular-nums">
        <span>{sourceLabel}</span>
        {stats && (
          <span>
            L {formatPrice(stats.min)} · H {formatPrice(stats.max)}
          </span>
        )}
      </div>
    </div>
  );
}
