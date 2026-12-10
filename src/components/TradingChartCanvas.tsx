import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type Logical,
  type SeriesType,
  type UTCTimestamp,
  createChart,
} from "lightweight-charts";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Columns,
  GitBranch,
  Magnet,
  Maximize2,
  Minus,
  MousePointer,
  Pencil,
  RotateCcw,
  Ruler,
  SeparatorVertical,
  Square,
  Trash2,
  TrendingUp,
  Type as TypeIcon,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../context/ThemeContext";
import {
  type OhlcCandle,
  fetchEarlierOhlcPage,
} from "../services/coingecko";
import { loadChartDrawings, saveChartDrawings } from "../services/storage";
import type {
  ChartAnchor,
  ChartDrawing,
  DrawingToolType,
} from "../types/henzy";
import type { ChartTimeframe } from "./PriceChart";

interface TradingChartCanvasProps {
  coinId: string;
  symbol: string;
  name?: string;
  mint?: string;
  candles: OhlcCandle[];
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  loading?: boolean;
  error?: string | null;
  entryPrice?: number | null;
  sourceLabel?: string;
  onDrawingsSummaryChange?: (summary: string) => void;
  onRetry?: () => void;
  compact?: boolean;
  onOpenFullChart?: () => void;
}

type ChartStyle = "candles" | "area";

const FIB_LEVELS = [
  { ratio: 0, label: "0%" },
  { ratio: 0.236, label: "23.6%" },
  { ratio: 0.382, label: "38.2%" },
  { ratio: 0.5, label: "50%" },
  { ratio: 0.618, label: "61.8%" },
  { ratio: 0.786, label: "78.6%" },
  { ratio: 1, label: "100%" },
];

const DRAWING_COLORS = [
  { hex: "#F4F4F5", label: "Silver" },
  { hex: "#34D399", label: "Emerald" },
  { hex: "#F87171", label: "Red" },
  { hex: "#FBBF24", label: "Amber" },
  { hex: "#38BDF8", label: "Sky" },
];

function formatPrice(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val >= 1000) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  if (val >= 1) {
    return `$${val.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
  }
  if (val >= 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toPrecision(4)}`;
}

function formatAxisPrice(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "0";
  if (val >= 1000) {
    return val.toLocaleString(undefined, { maximumFractionDigits: 1 });
  }
  if (val >= 1) return val.toFixed(2);
  if (val >= 0.01) return val.toFixed(4);
  return val.toPrecision(4);
}

function formatDurationSpan(ms: number): string {
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = abs / 3_600_000;
  if (hrs < 48) return `${hrs.toFixed(1)}h`;
  const days = hrs / 24;
  return `${days.toFixed(1)}d`;
}

function getPrecisionForPrice(price: number): {
  precision: number;
  minMove: number;
} {
  if (!Number.isFinite(price) || price <= 0) {
    return { precision: 2, minMove: 0.01 };
  }
  if (price >= 100) return { precision: 2, minMove: 0.01 };
  if (price >= 1) return { precision: 4, minMove: 0.0001 };
  if (price >= 0.01) return { precision: 5, minMove: 0.00001 };
  if (price >= 0.0001) return { precision: 6, minMove: 0.000001 };
  return { precision: 8, minMove: 0.00000001 };
}

function computeEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

const TIMEFRAME_DAYS_MAP: Record<ChartTimeframe, number> = {
  "24H": 1,
  "7D": 7,
  "30D": 30,
  "90D": 90,
  "1Y": 365,
  "5Y": 1825,
  ALL: 9999,
};

export function TradingChartCanvas({
  coinId,
  symbol,
  name,
  mint,
  candles,
  timeframe,
  onTimeframeChange,
  loading = false,
  error = null,
  entryPrice = null,
  sourceLabel = "Data by CoinGecko API",
  onDrawingsSummaryChange,
  onRetry,
  compact = false,
  onOpenFullChart,
}: TradingChartCanvasProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const hostRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const ema9SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const entryPriceLineRef = useRef<IPriceLine | null>(null);
  const activeStyleRef = useRef<ChartStyle | null>(null);
  const activeThemeRef = useRef<"light" | "dark" | null>(null);
  const lastFittedKeyRef = useRef<string>("");
  const lastFittedWidthRef = useRef<number>(0);
  const userInteractedRef = useRef<boolean>(false);

  const [prependedCandles, setPrependedCandles] = useState<OhlcCandle[]>([]);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const loadingEarlierRef = useRef(false);
  const hasMoreHistoryRef = useRef(true);
  loadingEarlierRef.current = loadingEarlier;
  hasMoreHistoryRef.current = hasMoreHistory;
  const savedRangeRef = useRef<{ from: number; to: number } | null>(null);
  const pendingRangeShiftRef = useRef<number>(0);

  const [chartStyle, setChartStyle] = useState<ChartStyle>("candles");
  const [showEma, setShowEma] = useState(true);
  const [magnetSnap, setMagnetSnap] = useState(true);
  const [activeTool, setActiveTool] = useState<DrawingToolType>("cursor");
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadChartDrawings(coinId)
  );
  const drawingsRef = useRef<ChartDrawing[]>(drawings);
  drawingsRef.current = drawings;
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null
  );
  const [draftAnchor, setDraftAnchor] = useState<ChartAnchor | null>(null);
  const [draftChannelStep2, setDraftChannelStep2] = useState<{
    p1: ChartAnchor;
    p2: ChartAnchor;
  } | null>(null);
  const [brushPoints, setBrushPoints] = useState<ChartAnchor[] | null>(null);
  const [pendingTextInput, setPendingTextInput] = useState<{
    anchor: ChartAnchor;
    x: number;
    y: number;
    value: string;
  } | null>(null);

  const [hoverCandle, setHoverCandle] = useState<OhlcCandle | null>(null);
  const [pointerPreview, setPointerPreview] = useState<{
    x: number;
    y: number;
    anchor: ChartAnchor;
  } | null>(null);
  const pointerDownPtRef = useRef<{ x: number; y: number } | null>(null);

  type DraggingHandleState = {
    drawingId: string;
    part: "p1" | "p2" | "p3" | "hline" | "vline" | "body";
    startAnchor?: ChartAnchor;
    origDrawing?: ChartDrawing;
  };
  const [draggingHandle, setDraggingHandle] =
    useState<DraggingHandleState | null>(null);
  const dragRef = useRef<DraggingHandleState | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [, setRenderTick] = useState(0);

  useEffect(() => {
    setPrependedCandles([]);
    setHasMoreHistory(true);
    setLoadingEarlier(false);
    loadingEarlierRef.current = false;
    hasMoreHistoryRef.current = true;
    savedRangeRef.current = null;
    pendingRangeShiftRef.current = 0;
  }, [coinId, timeframe]);

  const mergedCandles = useMemo(() => {
    if (prependedCandles.length === 0) return candles;
    const bySec = new Map<number, OhlcCandle>();
    for (const c of prependedCandles) {
      bySec.set(Math.floor(c.ts / 1000), c);
    }
    for (const c of candles) {
      bySec.set(Math.floor(c.ts / 1000), c);
    }
    return Array.from(bySec.values()).sort((a, b) => a.ts - b.ts);
  }, [prependedCandles, candles]);

  const candlesRef = useRef<OhlcCandle[]>(mergedCandles);
  candlesRef.current = mergedCandles;

  const triggerScrollBackRef = useRef<((fromIdx: number) => void) | null>(null);
  triggerScrollBackRef.current = (fromIdx: number) => {
    if (
      fromIdx >= 12 ||
      loadingEarlierRef.current ||
      !hasMoreHistoryRef.current ||
      !userInteractedRef.current ||
      candlesRef.current.length < 15
    ) {
      return;
    }

    const oldest = candlesRef.current[0];
    if (!oldest) return;
    loadingEarlierRef.current = true;
    setLoadingEarlier(true);
    const activeCoin = coinId;
    const activeTf = timeframe;

    void fetchEarlierOhlcPage({
      coinId: activeCoin,
      days: TIMEFRAME_DAYS_MAP[activeTf],
      beforeTs: oldest.ts,
      symbol,
      mint,
    })
      .then((res) => {
        if (activeCoin !== coinId || activeTf !== timeframe) return;
        const currentOldestSec = candlesRef.current[0]
          ? Math.floor(candlesRef.current[0].ts / 1000)
          : Infinity;
        const strictlyOlder = res.candles.filter(
          (c) => Math.floor(c.ts / 1000) < currentOldestSec
        );
        if (strictlyOlder.length > 0) {
          const curRange = chartRef.current?.timeScale().getVisibleLogicalRange();
          if (curRange) {
            savedRangeRef.current = {
              from: Number(curRange.from),
              to: Number(curRange.to),
            };
            pendingRangeShiftRef.current = strictlyOlder.length;
          }
          setPrependedCandles((prev) => {
            const bySec = new Map<number, OhlcCandle>();
            for (const c of strictlyOlder) bySec.set(Math.floor(c.ts / 1000), c);
            for (const c of prev) bySec.set(Math.floor(c.ts / 1000), c);
            return Array.from(bySec.values()).sort((a, b) => a.ts - b.ts);
          });
        }
        const more = Boolean(res.hasMore && strictlyOlder.length > 0);
        hasMoreHistoryRef.current = more;
        setHasMoreHistory(more);
      })
      .catch(() => {
        hasMoreHistoryRef.current = false;
        setHasMoreHistory(false);
      })
      .finally(() => {
        loadingEarlierRef.current = false;
        setLoadingEarlier(false);
      });
  };

  useEffect(() => {
    setDrawings(loadChartDrawings(coinId));
    setDraftAnchor(null);
    setDraftChannelStep2(null);
    setBrushPoints(null);
    setPendingTextInput(null);
    setSelectedDrawingId(null);
  }, [coinId]);

  const updateDrawings = useCallback(
    (
      nextOrUpdater: ChartDrawing[] | ((prev: ChartDrawing[]) => ChartDrawing[])
    ) => {
      setDrawings((prev) => {
        const next =
          typeof nextOrUpdater === "function"
            ? nextOrUpdater(prev)
            : nextOrUpdater;
        drawingsRef.current = next;
        saveChartDrawings(coinId, next);
        return next;
      });
    },
    [coinId]
  );

  // Summarize drawings for AI coach context
  useEffect(() => {
    if (!onDrawingsSummaryChange) return;
    if (drawings.length === 0) {
      onDrawingsSummaryChange("");
      return;
    }
    const parts = drawings.slice(-6).map((d) => {
      if (d.type === "hline") return `S/R ${formatPrice(d.p1.price)}`;
      if (d.type === "vline")
        return `Time ${new Date(d.p1.ts).toLocaleDateString()}`;
      if (d.type === "fib" && d.p2)
        return `Fib ${formatPrice(d.p1.price)}->${formatPrice(d.p2.price)}`;
      if (d.type === "zone" && d.p2)
        return `Zone ${formatPrice(Math.min(d.p1.price, d.p2.price))}-${formatPrice(Math.max(d.p1.price, d.p2.price))}`;
      if ((d.type === "trendline" || d.type === "ray") && d.p2)
        return `${d.type === "ray" ? "Ray" : "Trend"} ${formatPrice(d.p1.price)}->${formatPrice(d.p2.price)}`;
      if (d.type === "channel" && d.p2)
        return `Channel ${formatPrice(d.p1.price)}->${formatPrice(d.p2.price)}`;
      if ((d.type === "long_pos" || d.type === "short_pos") && d.p2 && d.p3) {
        const reward = Math.abs(d.p2.price - d.p1.price);
        const risk = Math.abs(d.p1.price - d.p3.price);
        const rr = risk > 0 ? (reward / risk).toFixed(2) : "0";
        return `${d.type === "long_pos" ? "Long" : "Short"} Entry ${formatPrice(d.p1.price)} TP ${formatPrice(d.p2.price)} SL ${formatPrice(d.p3.price)} (${rr}R)`;
      }
      if (d.type === "text" && d.text)
        return `Note "${d.text}" @ ${formatPrice(d.p1.price)}`;
      return "";
    });
    onDrawingsSummaryChange(parts.filter(Boolean).join(", "));
  }, [drawings, onDrawingsSummaryChange]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      if (e.key === "Escape") {
        setDraftAnchor(null);
        setDraftChannelStep2(null);
        setBrushPoints(null);
        setPendingTextInput(null);
        setActiveTool("cursor");
        setSelectedDrawingId(null);
      } else if (
        (e.key === "Delete" || e.key === "Backspace") &&
        selectedDrawingId
      ) {
        e.preventDefault();
        updateDrawings(drawings.filter((d) => d.id !== selectedDrawingId));
        setSelectedDrawingId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedDrawingId, drawings, updateDrawings]);

  // Map timestamp ms <-> chart X pixel with bracketing candle interpolation
  const timeToX = useCallback((tsMs: number): number | null => {
    const chart = chartRef.current;
    const list = candlesRef.current;
    if (!chart || list.length === 0) return null;
    const tsSec = Math.floor(tsMs / 1000) as UTCTimestamp;
    const direct = chart.timeScale().timeToCoordinate(tsSec);
    if (direct !== null) return direct;

    let logical = 0;
    const firstMs = list[0].ts;
    const lastMs = list[list.length - 1].ts;
    if (list.length === 1) {
      logical = (tsMs - firstMs) / 3_600_000;
    } else if (tsMs <= firstMs) {
      const step = Math.max(1000, list[1].ts - list[0].ts);
      logical = (tsMs - firstMs) / step;
    } else if (tsMs >= lastMs) {
      const step = Math.max(1000, list[list.length - 1].ts - list[list.length - 2].ts);
      logical = list.length - 1 + (tsMs - lastMs) / step;
    } else {
      for (let i = 0; i < list.length - 1; i++) {
        if (tsMs >= list[i].ts && tsMs <= list[i + 1].ts) {
          const span = Math.max(1, list[i + 1].ts - list[i].ts);
          logical = i + (tsMs - list[i].ts) / span;
          break;
        }
      }
    }
    return chart.timeScale().logicalToCoordinate(logical as Logical);
  }, []);

  const priceToY = useCallback((price: number): number | null => {
    const series = mainSeriesRef.current;
    if (!series) return null;
    return series.priceToCoordinate(price);
  }, []);

  const coordsToAnchor = useCallback(
    (x: number, y: number, allowMagnet: boolean): ChartAnchor | null => {
      const chart = chartRef.current;
      const series = mainSeriesRef.current;
      const list = candlesRef.current;
      if (!chart || !series || list.length === 0) return null;

      const hostHeight = hostRef.current?.clientHeight || 260;
      const clampedY = Math.max(2, Math.min(hostHeight - 28, y));
      const rawPrice =
        series.coordinateToPrice(y) ?? series.coordinateToPrice(clampedY);
      if (rawPrice === null || !Number.isFinite(Number(rawPrice))) return null;
      let resolvedPrice = Number(rawPrice);

      let tsSec: number | null = null;
      const directTime = chart.timeScale().coordinateToTime(x);
      if (typeof directTime === "number") {
        tsSec = directTime;
      } else {
        const firstSec = Math.floor(list[0].ts / 1000);
        const lastSec = Math.floor(list[list.length - 1].ts / 1000);
        const avgStep =
          list.length > 1
            ? Math.max(1, (lastSec - firstSec) / (list.length - 1))
            : 3600;

        let logical = chart.timeScale().coordinateToLogical(x);
        if (logical === null) {
          const range = chart.timeScale().getVisibleLogicalRange();
          const tsWidth =
            chart.timeScale().width() ||
            Math.max(1, (hostRef.current?.clientWidth || 300) - 56);
          if (range && tsWidth > 0) {
            const ratio = Math.max(-0.25, Math.min(1.25, x / tsWidth));
            logical = (range.from +
              ratio * (range.to - range.from)) as Logical;
          }
        }
        if (logical !== null) {
          tsSec = Math.round(firstSec + Number(logical) * avgStep);
        }
      }
      if (tsSec === null) return null;

      const tsMs = tsSec * 1000;

      if (allowMagnet) {
        let nearest = list[0];
        let bestDt = Math.abs(list[0].ts - tsMs);
        for (let i = 1; i < list.length; i++) {
          const dt = Math.abs(list[i].ts - tsMs);
          if (dt < bestDt) {
            bestDt = dt;
            nearest = list[i];
          }
        }
        const ohlcCandidates = [
          nearest.open,
          nearest.high,
          nearest.low,
          nearest.close,
        ];
        let bestPrice: number = resolvedPrice;
        let bestPxDist = 14;
        for (const cand of ohlcCandidates) {
          const cy = series.priceToCoordinate(cand);
          if (cy !== null) {
            const dist = Math.abs(cy - y);
            if (dist < bestPxDist) {
              bestPxDist = dist;
              bestPrice = cand;
            }
          }
        }
        resolvedPrice = bestPrice;
      }

      return { ts: tsMs, price: resolvedPrice };
    },
    []
  );

  // Initialize & configure Lightweight Charts instance with free pan, drag, and wheel/pinch zoom
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const initialRect = container.getBoundingClientRect();
    const initW = Math.max(240, Math.floor(initialRect.width));
    const initH = Math.max(200, Math.floor(initialRect.height));
    setCanvasSize({ width: initW, height: initH });

    const chart = createChart(container, {
      width: initW,
      height: initH,
      layout: {
        background: { type: ColorType.Solid, color: "#000000" },
        textColor: "#8E8E98",
        fontFamily: "Plus Jakarta Sans, DM Sans, Inter, system-ui, sans-serif",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(255, 255, 255, 0.04)" },
        horzLines: { color: "rgba(255, 255, 255, 0.045)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: "rgba(244, 244, 245, 0.25)",
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: "#18181B",
        },
        horzLine: {
          color: "rgba(244, 244, 245, 0.25)",
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: "#18181B",
        },
      },
      rightPriceScale: {
        borderColor: "rgba(255, 255, 255, 0.08)",
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: "rgba(255, 255, 255, 0.08)",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 3,
        fixLeftEdge: false,
        fixRightEdge: false,
        shiftVisibleRangeOnNewBar: false,
        rightBarStaysOnScroll: true,
        minBarSpacing: 1,
        maxBarSpacing: 80,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: {
          time: true,
          price: true,
        },
        mouseWheel: true,
        pinch: true,
      },
    });

    chartRef.current = chart;

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volSeriesRef.current = volSeries;

    const ema9Series = chart.addSeries(LineSeries, {
      color: "#38BDF8",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    ema9SeriesRef.current = ema9Series;

    const ema20Series = chart.addSeries(LineSeries, {
      color: "#FBBF24",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    ema20SeriesRef.current = ema20Series;

    const syncTick = () => setRenderTick((t) => (t + 1) % 1_000_000);
    const onLogicalRangeChange = (range: { from: number; to: number } | null) => {
      syncTick();
      if (range && typeof range.from === "number") {
        triggerScrollBackRef.current?.(range.from);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRangeChange);

    const onCrosshairMove = (param: {
      time?: unknown;
      point?: { x: number; y: number };
    }) => {
      if (!param.time || typeof param.time !== "number") {
        setHoverCandle(null);
        return;
      }
      const targetMs = param.time * 1000;
      const found = candlesRef.current.find(
        (c) => Math.floor(c.ts / 1000) === Math.floor(targetMs / 1000)
      );
      setHoverCandle(found ?? null);
    };
    chart.subscribeCrosshairMove(onCrosshairMove);

    const markUserInteracted = () => {
      userInteractedRef.current = true;
    };
    container.addEventListener("wheel", markUserInteracted, { passive: true });
    container.addEventListener("pointerdown", markUserInteracted, {
      passive: true,
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setCanvasSize({ width, height });
        if (width > 40 && height > 40) {
          const flooredW = Math.floor(width);
          const flooredH = Math.floor(height);
          chart.resize(flooredW, flooredH);
          if (
            candlesRef.current.length > 0 &&
            !userInteractedRef.current &&
            Math.abs(flooredW - lastFittedWidthRef.current) > 20
          ) {
            lastFittedWidthRef.current = flooredW;
            requestAnimationFrame(() => {
              if (!chartRef.current) return;
              chartRef.current.timeScale().fitContent();
              chartRef.current.priceScale("right").applyOptions({ autoScale: true });
              syncTick();
            });
          }
        }
        syncTick();
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      container.removeEventListener("wheel", markUserInteracted);
      container.removeEventListener("pointerdown", markUserInteracted);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onLogicalRangeChange);
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
      ema9SeriesRef.current = null;
      ema20SeriesRef.current = null;
      entryPriceLineRef.current = null;
    };
  }, []);

  // Dynamically apply theme colors to Lightweight Charts instance
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? "#000000" : "#FFFFFF" },
        textColor: isDark ? "#8E8E98" : "#475569",
      },
      grid: {
        vertLines: {
          color: isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(15, 23, 42, 0.05)",
        },
        horzLines: {
          color: isDark ? "rgba(255, 255, 255, 0.045)" : "rgba(15, 23, 42, 0.06)",
        },
      },
      crosshair: {
        vertLine: {
          color: isDark ? "rgba(244, 244, 245, 0.25)" : "rgba(15, 23, 42, 0.25)",
          labelBackgroundColor: isDark ? "#18181B" : "#0F172A",
        },
        horzLine: {
          color: isDark ? "rgba(244, 244, 245, 0.25)" : "rgba(15, 23, 42, 0.25)",
          labelBackgroundColor: isDark ? "#18181B" : "#0F172A",
        },
      },
      rightPriceScale: {
        borderColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.10)",
      },
      timeScale: {
        borderColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.10)",
      },
    });
  }, [isDark]);

  // Update main series, EMAs, volume, and preserve scroll-back anchor cleanly
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const bullHex = isDark ? "#34D399" : "#16A34A";
    const bearHex = isDark ? "#F87171" : "#DC2626";
    const lastPrice =
      mergedCandles.length > 0 ? mergedCandles[mergedCandles.length - 1].close : 1;
    const priceFmt = getPrecisionForPrice(lastPrice);
    const firstOpen = mergedCandles.length > 0 ? mergedCandles[0].open : 1;
    const isUp = lastPrice >= firstOpen;

    let mainSeries = mainSeriesRef.current;
    const styleChanged =
      activeStyleRef.current !== chartStyle ||
      activeThemeRef.current !== resolvedTheme ||
      !mainSeries;

    if (styleChanged) {
      if (mainSeries) {
        try {
          chart.removeSeries(mainSeries);
        } catch {
          // ignore
        }
        mainSeries = null;
        entryPriceLineRef.current = null;
      }

      if (chartStyle === "candles") {
        mainSeries = chart.addSeries(CandlestickSeries, {
          upColor: bullHex,
          downColor: bearHex,
          borderUpColor: bullHex,
          borderDownColor: bearHex,
          wickUpColor: bullHex,
          wickDownColor: bearHex,
          priceFormat: {
            type: "price",
            precision: priceFmt.precision,
            minMove: priceFmt.minMove,
          },
        });
      } else {
        const stroke = isUp ? bullHex : bearHex;
        mainSeries = chart.addSeries(AreaSeries, {
          lineColor: stroke,
          topColor: isUp
            ? isDark
              ? "rgba(52, 211, 153, 0.28)"
              : "rgba(22, 163, 74, 0.24)"
            : isDark
              ? "rgba(248, 113, 113, 0.28)"
              : "rgba(220, 38, 38, 0.22)",
          bottomColor: isDark ? "rgba(0, 0, 0, 0.0)" : "rgba(255, 255, 255, 0.0)",
          lineWidth: 2,
          priceFormat: {
            type: "price",
            precision: priceFmt.precision,
            minMove: priceFmt.minMove,
          },
        });
      }

      mainSeriesRef.current = mainSeries;
      activeStyleRef.current = chartStyle;
      activeThemeRef.current = resolvedTheme;
    } else if (mainSeries) {
      if (chartStyle === "candles") {
        mainSeries.applyOptions({
          priceFormat: {
            type: "price",
            precision: priceFmt.precision,
            minMove: priceFmt.minMove,
          },
        });
      } else {
        const stroke = isUp ? bullHex : bearHex;
        mainSeries.applyOptions({
          lineColor: stroke,
          topColor: isUp
            ? isDark
              ? "rgba(52, 211, 153, 0.28)"
              : "rgba(22, 163, 74, 0.24)"
            : isDark
              ? "rgba(248, 113, 113, 0.28)"
              : "rgba(220, 38, 38, 0.22)",
          priceFormat: {
            type: "price",
            precision: priceFmt.precision,
            minMove: priceFmt.minMove,
          },
        });
      }
    }

    if (!mainSeries) return;

    if (chartStyle === "candles") {
      mainSeries.setData(
        mergedCandles.map((c) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else {
      mainSeries.setData(
        mergedCandles.map((c) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: c.close,
        }))
      );
    }

    volSeriesRef.current?.setData(
      mergedCandles.map((c) => ({
        time: Math.floor(c.ts / 1000) as UTCTimestamp,
        value: c.volume ?? 0,
        color:
          c.close >= c.open
            ? isDark
              ? "rgba(52, 211, 153, 0.28)"
              : "rgba(22, 163, 74, 0.28)"
            : isDark
              ? "rgba(248, 113, 113, 0.28)"
              : "rgba(220, 38, 38, 0.28)",
      }))
    );

    const closes = mergedCandles.map((c) => c.close);
    const e9 = computeEma(closes, 9);
    const e20 = computeEma(closes, 20);
    if (showEma && mergedCandles.length >= 10) {
      ema9SeriesRef.current?.applyOptions({
        visible: true,
        color: isDark ? "#38BDF8" : "#0284C7",
        priceFormat: {
          type: "price",
          precision: priceFmt.precision,
          minMove: priceFmt.minMove,
        },
      });
      ema20SeriesRef.current?.applyOptions({
        visible: true,
        color: isDark ? "#FBBF24" : "#D97706",
        priceFormat: {
          type: "price",
          precision: priceFmt.precision,
          minMove: priceFmt.minMove,
        },
      });
      ema9SeriesRef.current?.setData(
        mergedCandles.map((c, idx) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: e9[idx],
        }))
      );
      ema20SeriesRef.current?.setData(
        mergedCandles.map((c, idx) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: e20[idx],
        }))
      );
    } else {
      ema9SeriesRef.current?.applyOptions({ visible: false });
      ema20SeriesRef.current?.applyOptions({ visible: false });
    }

    if (entryPriceLineRef.current) {
      try {
        mainSeries.removePriceLine(entryPriceLineRef.current);
      } catch {
        // ignore
      }
      entryPriceLineRef.current = null;
    }
    if (entryPrice && Number.isFinite(entryPrice) && entryPrice > 0) {
      entryPriceLineRef.current = mainSeries.createPriceLine({
        price: entryPrice,
        color: bullHex,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Entry",
      });
    }

    if (pendingRangeShiftRef.current > 0 && savedRangeRef.current) {
      const shift = pendingRangeShiftRef.current;
      const saved = savedRangeRef.current;
      pendingRangeShiftRef.current = 0;
      savedRangeRef.current = null;
      chart.timeScale().setVisibleLogicalRange({
        from: (saved.from + shift) as Logical,
        to: (saved.to + shift) as Logical,
      });
    }

    const fitKey = `${coinId}:${timeframe}:${mergedCandles.length > 0 ? "ready" : "empty"}`;
    if (mergedCandles.length > 0 && (lastFittedKeyRef.current !== fitKey || styleChanged)) {
      const wasThemeChangeOnly =
        lastFittedKeyRef.current === fitKey && userInteractedRef.current;
      if (!wasThemeChangeOnly) {
        userInteractedRef.current = false;
        lastFittedKeyRef.current = fitKey;
        const hostW = Math.floor(hostRef.current?.clientWidth || 0);
        lastFittedWidthRef.current = hostW;
        chart.timeScale().fitContent();
        chart.priceScale("right").applyOptions({ autoScale: true });
        requestAnimationFrame(() => {
          if (!chartRef.current) return;
          const wNow = Math.floor(hostRef.current?.clientWidth || 0);
          const hNow = Math.floor(hostRef.current?.clientHeight || 0);
          if (wNow > 40 && hNow > 40) {
            chartRef.current.resize(wNow, hNow);
            lastFittedWidthRef.current = wNow;
          }
          if (!userInteractedRef.current) {
            chartRef.current.timeScale().fitContent();
            chartRef.current.priceScale("right").applyOptions({ autoScale: true });
          }
          setRenderTick((t) => (t + 1) % 1_000_000);
        });
      }
    }
    setRenderTick((t) => (t + 1) % 1_000_000);
  }, [mergedCandles, chartStyle, showEma, entryPrice, coinId, timeframe, isDark, resolvedTheme]);

  // Lock chart scroll during drawing or dragging
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const isInteracting = activeTool !== "cursor" || draggingHandle !== null;
    chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: !isInteracting,
        horzTouchDrag: !isInteracting,
        vertTouchDrag: !isInteracting,
      },
    });
  }, [activeTool, draggingHandle]);

  const handleResetView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    userInteractedRef.current = false;
    lastFittedWidthRef.current = Math.floor(hostRef.current?.clientWidth || 0);
    chart.timeScale().fitContent();
    chart.priceScale("right").applyOptions({ autoScale: true });
    setRenderTick((t) => (t + 1) % 1_000_000);
  };

  const handleZoom = (factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    userInteractedRef.current = true;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const span = Math.max(4, range.to - range.from);
    const nextSpan = Math.max(6, Math.min(candlesRef.current.length * 2.5, span * factor));
    const rightAnchor = range.to;
    ts.setVisibleLogicalRange({
      from: (rightAnchor - nextSpan) as Logical,
      to: rightAnchor as Logical,
    });
    setRenderTick((t) => (t + 1) % 1_000_000);
  };

  // Build finalized 2-point drawing (auto-populating R:R stop anchor for long_pos / short_pos)
  const buildTwoPointDrawing = (
    tool: DrawingToolType,
    p1: ChartAnchor,
    p2: ChartAnchor
  ): ChartDrawing => {
    const id = `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (tool === "long_pos") {
      const targetPrice = Math.max(p1.price * 1.04, p2.price);
      const reward = Math.max(p1.price * 0.01, targetPrice - p1.price);
      const stopPrice = Math.max(p1.price * 0.0001, p1.price - reward * 0.5);
      return {
        id,
        type: "long_pos",
        p1,
        p2: { ts: p2.ts === p1.ts ? p1.ts + 3600_000 * 12 : p2.ts, price: targetPrice },
        p3: { ts: p2.ts, price: stopPrice },
        color: "#34D399",
      };
    }
    if (tool === "short_pos") {
      const targetPrice = Math.min(p1.price * 0.96, p2.price);
      const reward = Math.max(p1.price * 0.01, p1.price - targetPrice);
      const stopPrice = p1.price + reward * 0.5;
      return {
        id,
        type: "short_pos",
        p1,
        p2: { ts: p2.ts === p1.ts ? p1.ts + 3600_000 * 12 : p2.ts, price: targetPrice },
        p3: { ts: p2.ts, price: stopPrice },
        color: "#F87171",
      };
    }
    return {
      id,
      type: tool as Exclude<DrawingToolType, "cursor">,
      p1,
      p2,
    };
  };

  const applyActiveDragAtClientPos = useCallback(
    (clientX: number, clientY: number) => {
      const activeDrag = dragRef.current;
      const host = hostRef.current;
      if (!activeDrag || !host) return;
      const rect = host.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const anchor = coordsToAnchor(
        x,
        y,
        activeDrag.part !== "body" && magnetSnap
      );
      if (!anchor) return;

      if (
        activeDrag.part === "body" &&
        activeDrag.startAnchor &&
        activeDrag.origDrawing
      ) {
        const dt = anchor.ts - activeDrag.startAnchor.ts;
        const dp = anchor.price - activeDrag.startAnchor.price;
        const orig = activeDrag.origDrawing;
        updateDrawings((prev) =>
          prev.map((d) => {
            if (d.id !== orig.id) return d;
            return {
              ...orig,
              p1: { ts: orig.p1.ts + dt, price: orig.p1.price + dp },
              p2: orig.p2
                ? { ts: orig.p2.ts + dt, price: orig.p2.price + dp }
                : undefined,
              p3: orig.p3
                ? { ts: orig.p3.ts + dt, price: orig.p3.price + dp }
                : undefined,
              points: orig.points
                ? orig.points.map((pt) => ({
                    ts: pt.ts + dt,
                    price: pt.price + dp,
                  }))
                : undefined,
            };
          })
        );
        return;
      }

      updateDrawings((prev) =>
        prev.map((d) => {
          if (d.id !== activeDrag.drawingId) return d;
          if (
            activeDrag.part === "hline" ||
            activeDrag.part === "vline" ||
            activeDrag.part === "p1"
          ) {
            return { ...d, p1: anchor };
          }
          if (activeDrag.part === "p3") {
            return { ...d, p3: anchor };
          }
          return { ...d, p2: anchor };
        })
      );
    },
    [coordsToAnchor, magnetSnap, updateDrawings]
  );

  // Global window pointer listeners while dragging handles or bodies so fast cursor movement never drops
  useEffect(() => {
    if (!draggingHandle) return;
    const onWinMove = (ev: PointerEvent) => {
      applyActiveDragAtClientPos(ev.clientX, ev.clientY);
    };
    const onWinUp = () => {
      dragRef.current = null;
      setDraggingHandle(null);
    };
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinUp);
    return () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinUp);
    };
  }, [draggingHandle, applyActiveDragAtClientPos]);

  const beginHandleDrag = (
    e: React.PointerEvent,
    nextDrag: DraggingHandleState
  ) => {
    if (activeTool !== "cursor") return;
    e.stopPropagation();
    chartRef.current?.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: false,
        horzTouchDrag: false,
        vertTouchDrag: false,
      },
    });
    dragRef.current = nextDrag;
    setSelectedDrawingId(nextDrag.drawingId);
    setDraggingHandle(nextDrag);
  };

  // Overlay pointer handlers supporting BOTH click-drag-release AND 2-click placement, brush, text, & body-drag
  const handleOverlayPointerMove = (
    e: React.PointerEvent<SVGSVGElement>
  ) => {
    if (dragRef.current) {
      applyActiveDragAtClientPos(e.clientX, e.clientY);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (activeTool === "brush" && brushPoints) {
      const anchor = coordsToAnchor(x, y, false);
      if (anchor) {
        setBrushPoints((prev) => (prev ? [...prev, anchor] : [anchor]));
      }
      return;
    }

    if (activeTool !== "cursor") {
      const anchor = coordsToAnchor(x, y, magnetSnap && activeTool !== "text");
      if (anchor) {
        setPointerPreview({ x, y, anchor });
      }
    }
  };

  const handleOverlayPointerDown = (
    e: React.PointerEvent<SVGSVGElement>
  ) => {
    if (activeTool === "cursor") return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointerDownPtRef.current = { x, y };

    const allowMag = magnetSnap && activeTool !== "brush" && activeTool !== "text";
    const anchor = coordsToAnchor(x, y, allowMag);
    if (!anchor) return;

    // 1-click tools
    if (activeTool === "hline" || activeTool === "vline") {
      const created: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: activeTool,
        p1: anchor,
      };
      updateDrawings((prev) => [...prev, created]);
      setSelectedDrawingId(created.id);
      setActiveTool("cursor");
      setPointerPreview(null);
      return;
    }

    if (activeTool === "text") {
      setPendingTextInput({ anchor, x, y, value: "" });
      return;
    }

    if (activeTool === "brush") {
      setBrushPoints([anchor]);
      return;
    }

    // Channel 3rd point completion
    if (activeTool === "channel" && draftChannelStep2) {
      const created: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: "channel",
        p1: draftChannelStep2.p1,
        p2: draftChannelStep2.p2,
        p3: anchor,
      };
      updateDrawings((prev) => [...prev, created]);
      setDraftChannelStep2(null);
      setDraftAnchor(null);
      setPointerPreview(null);
      setSelectedDrawingId(created.id);
      setActiveTool("cursor");
      return;
    }

    // 2-click placement start / finish
    if (!draftAnchor) {
      setDraftAnchor(anchor);
    } else if (activeTool === "channel") {
      setDraftChannelStep2({ p1: draftAnchor, p2: anchor });
      setDraftAnchor(null);
    } else {
      const created = buildTwoPointDrawing(activeTool, draftAnchor, anchor);
      updateDrawings((prev) => [...prev, created]);
      setDraftAnchor(null);
      setPointerPreview(null);
      setSelectedDrawingId(created.id);
      setActiveTool("cursor");
    }
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (dragRef.current) {
      dragRef.current = null;
      setDraggingHandle(null);
      return;
    }

    if (activeTool === "brush" && brushPoints) {
      if (brushPoints.length >= 2) {
        const created: ChartDrawing = {
          id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: "brush",
          p1: brushPoints[0],
          points: brushPoints,
          color: "#F4F4F5",
        };
        updateDrawings((prev) => [...prev, created]);
        setSelectedDrawingId(created.id);
      }
      setBrushPoints(null);
      setActiveTool("cursor");
      return;
    }

    // Support TradingView drag-to-draw: if user dragged >= 10px from initial pointerDown, finalize immediately
    if (
      activeTool !== "cursor" &&
      activeTool !== "hline" &&
      activeTool !== "vline" &&
      activeTool !== "text" &&
      activeTool !== "brush" &&
      draftAnchor &&
      pointerDownPtRef.current
    ) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dist = Math.hypot(
        x - pointerDownPtRef.current.x,
        y - pointerDownPtRef.current.y
      );
      if (dist >= 10) {
        const anchor = coordsToAnchor(x, y, magnetSnap);
        if (anchor) {
          if (activeTool === "channel") {
            setDraftChannelStep2({ p1: draftAnchor, p2: anchor });
            setDraftAnchor(null);
          } else {
            const created = buildTwoPointDrawing(activeTool, draftAnchor, anchor);
            updateDrawings((prev) => [...prev, created]);
            setDraftAnchor(null);
            setPointerPreview(null);
            setSelectedDrawingId(created.id);
            setActiveTool("cursor");
          }
        }
      }
    }
    pointerDownPtRef.current = null;
  };

  const startBodyDrag = (
    e: React.PointerEvent,
    drawing: ChartDrawing
  ) => {
    if (activeTool !== "cursor") return;
    e.stopPropagation();
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const startAnchor = coordsToAnchor(
      e.clientX - rect.left,
      e.clientY - rect.top,
      false
    );
    setSelectedDrawingId(drawing.id);
    if (startAnchor) {
      beginHandleDrag(e, {
        drawingId: drawing.id,
        part: "body",
        startAnchor,
        origDrawing: drawing,
      });
    }
  };

  const handleSubmitTextAnnotation = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pendingTextInput) return;
    const label = pendingTextInput.value.trim();
    if (label) {
      const created: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: "text",
        p1: pendingTextInput.anchor,
        text: label.slice(0, 80),
        color: "#F4F4F5",
      };
      updateDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
    }
    setPendingTextInput(null);
    setActiveTool("cursor");
    setPointerPreview(null);
  };

  const latestCandle = mergedCandles[mergedCandles.length - 1] ?? null;
  const activeCandle = hoverCandle ?? latestCandle;
  const periodStats = useMemo(() => {
    if (mergedCandles.length === 0) return null;
    const first = mergedCandles[0].open;
    const last = mergedCandles[mergedCandles.length - 1].close;
    const deltaPct = first > 0 ? ((last - first) / first) * 100 : 0;
    const min = Math.min(...mergedCandles.map((c) => c.low));
    const max = Math.max(...mergedCandles.map((c) => c.high));
    return { deltaPct, min, max, isPositive: deltaPct >= 0 };
  }, [mergedCandles]);

  const timeframes: ChartTimeframe[] = ["24H", "7D", "30D", "90D", "1Y", "5Y", "ALL"];
  const tools: Array<{
    id: DrawingToolType;
    label: string;
    icon: typeof MousePointer;
  }> = [
    { id: "cursor", label: "Pan & Select", icon: MousePointer },
    { id: "trendline", label: "Trendline", icon: Minus },
    { id: "ray", label: "Trend Ray", icon: TrendingUp },
    { id: "hline", label: "Horizontal S/R", icon: Activity },
    { id: "vline", label: "Vertical Line", icon: SeparatorVertical },
    { id: "channel", label: "Parallel Channel", icon: Columns },
    { id: "fib", label: "Fib Retracement", icon: GitBranch },
    { id: "zone", label: "Price Zone", icon: Square },
    { id: "long_pos", label: "Long R:R Setup", icon: ArrowUpRight },
    { id: "short_pos", label: "Short R:R Setup", icon: ArrowDownRight },
    { id: "measure", label: "Measure % & Bars", icon: Ruler },
    { id: "brush", label: "Freehand Brush", icon: Pencil },
    { id: "text", label: "Text Callout", icon: TypeIcon },
  ];

  const selectedDrawing = drawings.find((d) => d.id === selectedDrawingId) ?? null;

  const renderDrawingSvg = (
    d: ChartDrawing,
    isDraft = false
  ): React.ReactNode => {
    const x1 = timeToX(d.p1.ts);
    const y1 = priceToY(d.p1.price);
    const isSelected = selectedDrawingId === d.id;
    const isDefaultNeutral = !d.color || d.color === "#F4F4F5" || d.color === "#E4E4E7";
    const baseColor = isDefaultNeutral
      ? isDark
        ? "#E4E4E7"
        : "#0F172A"
      : d.color!;
    const strokeAccent = isSelected
      ? isDark
        ? "#FFFFFF"
        : "#020617"
      : baseColor;
    const pillBg = isDark ? "#0B0B0E" : "#FFFFFF";
    const labelBg = isSelected
      ? isDark
        ? "#F4F4F5"
        : "#0F172A"
      : isDark
        ? "#18181B"
        : "#F1F5F9";
    const labelTextFill = isSelected
      ? isDark
        ? "#000000"
        : "#FFFFFF"
      : baseColor;
    const handleFill = isDark ? "#000000" : "#FFFFFF";
    const neutralBorder = isDark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.22)";
    const plotRight = Math.max(200, canvasSize.width - 56);
    const plotBottom = Math.max(180, canvasSize.height - 26);

    if (d.type === "brush" && d.points && d.points.length >= 2) {
      const coords = d.points
        .map((pt) => {
          const px = timeToX(pt.ts);
          const py = priceToY(pt.price);
          return px !== null && py !== null ? `${px.toFixed(1)},${py.toFixed(1)}` : null;
        })
        .filter(Boolean);
      if (coords.length < 2) return null;
      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.8 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto cursor-move"}
          onPointerDown={(e) => startBodyDrag(e, d)}
        >
          <polyline
            points={coords.join(" ")}
            fill="none"
            stroke="transparent"
            strokeWidth={14}
          />
          <polyline
            points={coords.join(" ")}
            fill="none"
            stroke={strokeAccent}
            strokeWidth={isSelected ? 2.6 : 2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    }

    if (x1 === null || y1 === null) return null;

    if (d.type === "hline") {
      return (
        <g
          key={d.id}
          className="pointer-events-auto cursor-ns-resize"
          onPointerDown={(e) =>
            beginHandleDrag(e, { drawingId: d.id, part: "hline" })
          }
        >
          <line x1={0} y1={y1} x2={plotRight} y2={y1} stroke="transparent" strokeWidth={16} />
          <line
            x1={0}
            y1={y1}
            x2={plotRight}
            y2={y1}
            stroke={strokeAccent}
            strokeWidth={isSelected ? 2 : 1.4}
            strokeDasharray="6 4"
          />
          <rect
            x={8}
            y={y1 - 10}
            width={82}
            height={18}
            rx={4}
            fill={labelBg}
            stroke={neutralBorder}
          />
          <text
            x={14}
            y={y1 + 2.5}
            fill={labelTextFill}
            fontSize="10"
            fontWeight="600"
          >
            S/R {formatAxisPrice(d.p1.price)}
          </text>
        </g>
      );
    }

    if (d.type === "vline") {
      return (
        <g
          key={d.id}
          className="pointer-events-auto cursor-ew-resize"
          onPointerDown={(e) =>
            beginHandleDrag(e, { drawingId: d.id, part: "vline" })
          }
        >
          <line x1={x1} y1={0} x2={x1} y2={plotBottom} stroke="transparent" strokeWidth={16} />
          <line
            x1={x1}
            y1={0}
            x2={x1}
            y2={plotBottom}
            stroke={strokeAccent}
            strokeWidth={isSelected ? 1.8 : 1.3}
            strokeDasharray="5 4"
          />
          <rect
            x={Math.max(4, x1 - 32)}
            y={8}
            width={64}
            height={18}
            rx={4}
            fill={labelBg}
            stroke={neutralBorder}
          />
          <text
            x={Math.max(36, x1)}
            y={20}
            textAnchor="middle"
            fill={labelTextFill}
            fontSize="9.5"
            fontWeight="600"
          >
            {new Date(d.p1.ts).toLocaleDateString([], { month: "short", day: "numeric" })}
          </text>
        </g>
      );
    }

    if (d.type === "text") {
      const label = d.text || "Note";
      const boxW = Math.max(58, Math.min(220, label.length * 6.5 + 18));
      return (
        <g
          key={d.id}
          className="pointer-events-auto cursor-move"
          onPointerDown={(e) => startBodyDrag(e, d)}
        >
          <circle cx={x1} cy={y1} r={3.5} fill={strokeAccent} />
          <rect
            x={x1 + 6}
            y={y1 - 12}
            width={boxW}
            height={22}
            rx={5}
            fill={pillBg}
            stroke={strokeAccent}
            strokeWidth={isSelected ? 1.5 : 1}
          />
          <text
            x={x1 + 14}
            y={y1 + 2}
            fill={baseColor}
            fontSize="10.5"
            fontWeight="600"
          >
            {label}
          </text>
        </g>
      );
    }

    const x2 = d.p2 ? timeToX(d.p2.ts) : x1;
    const y2 = d.p2 ? priceToY(d.p2.price) : y1;
    if (x2 === null || y2 === null) return null;

    if (d.type === "trendline" || d.type === "ray") {
      let endX = x2;
      let endY = y2;
      if (d.type === "ray" && Math.abs(x2 - x1) > 1) {
        const slope = (y2 - y1) / (x2 - x1);
        const dir = x2 >= x1 ? 1 : -1;
        endX = dir > 0 ? plotRight : 0;
        endY = y1 + slope * (endX - x1);
      }

      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.78 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <line
            x1={x1}
            y1={y1}
            x2={endX}
            y2={endY}
            stroke="transparent"
            strokeWidth={14}
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line
            x1={x1}
            y1={y1}
            x2={endX}
            y2={endY}
            stroke={strokeAccent}
            strokeWidth={isSelected ? 2.4 : 1.8}
          />
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={isSelected ? 5.5 : 4}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={x2}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={x2}
                cy={y2}
                r={isSelected ? 5.5 : 4}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={2}
                className="pointer-events-none"
              />
            </>
          )}
        </g>
      );
    }

    if (d.type === "channel") {
      const y3 = d.p3 ? priceToY(d.p3.price) : y1 - 40;
      if (y3 === null) return null;
      const dy = y3 - y1;
      const midTop = (y1 + y2) / 2;
      const midBot = midTop + dy;
      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.78 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <polygon
            points={`${x1},${y1} ${x2},${y2} ${x2},${y2 + dy} ${x1},${y1 + dy}`}
            fill={isDark ? "rgba(244,244,245,0.06)" : "rgba(15,23,42,0.05)"}
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={strokeAccent} strokeWidth={1.6} />
          <line
            x1={x1}
            y1={y1 + dy}
            x2={x2}
            y2={y2 + dy}
            stroke={strokeAccent}
            strokeWidth={1.6}
          />
          <line
            x1={x1}
            y1={(y1 + y1 + dy) / 2}
            x2={x2}
            y2={(y2 + y2 + dy) / 2}
            stroke={strokeAccent}
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.55}
          />
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={4.5}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={x2}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={x2}
                cy={y2}
                r={4.5}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={x1}
                cy={y3}
                r={10}
                fill="transparent"
                className="cursor-ns-resize"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p3" })
                }
              />
              <circle
                cx={x1}
                cy={y3}
                r={4.5}
                fill={handleFill}
                stroke="#38BDF8"
                strokeWidth={2}
                className="pointer-events-none"
              />
              <text x={(x1 + x2) / 2} y={(midTop + midBot) / 2} fontSize="0" />
            </>
          )}
        </g>
      );
    }

    if (d.type === "long_pos" || d.type === "short_pos") {
      const isLong = d.type === "long_pos";
      const stopAnchor = d.p3 ?? {
        ts: d.p2?.ts ?? d.p1.ts,
        price: isLong ? d.p1.price * 0.97 : d.p1.price * 1.03,
      };
      const y3 = priceToY(stopAnchor.price);
      if (y3 === null) return null;

      const leftX = Math.min(x1, x2);
      const boxW = Math.max(80, Math.abs(x2 - x1));
      const rightX = leftX + boxW;

      const rewardH = Math.abs(y2 - y1);
      const riskH = Math.abs(y3 - y1);
      const rewardPct =
        d.p1.price > 0 ? Math.abs(((d.p2?.price ?? d.p1.price) - d.p1.price) / d.p1.price) * 100 : 0;
      const riskPct =
        d.p1.price > 0 ? Math.abs((stopAnchor.price - d.p1.price) / d.p1.price) * 100 : 0;
      const rr = riskPct > 0 ? rewardPct / riskPct : 0;

      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.85 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <rect
            x={leftX}
            y={Math.min(y1, y2)}
            width={boxW}
            height={Math.max(4, rewardH)}
            fill="rgba(52, 211, 153, 0.16)"
            stroke="rgba(52, 211, 153, 0.7)"
            strokeWidth={1}
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <rect
            x={leftX}
            y={Math.min(y1, y3)}
            width={boxW}
            height={Math.max(4, riskH)}
            fill="rgba(248, 113, 113, 0.16)"
            stroke="rgba(248, 113, 113, 0.7)"
            strokeWidth={1}
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line
            x1={leftX}
            y1={y1}
            x2={rightX}
            y2={y1}
            stroke={isDark ? "#F4F4F5" : "#0F172A"}
            strokeWidth={1.6}
          />
          <rect
            x={leftX + 6}
            y={y1 - 10}
            width={106}
            height={20}
            rx={4}
            fill={pillBg}
            stroke={isSelected ? strokeAccent : neutralBorder}
          />
          <text
            x={leftX + 12}
            y={y1 + 3}
            fill={isDark ? "#F4F4F5" : "#0F172A"}
            fontSize="10"
            fontWeight="600"
          >
            {isLong ? "LONG" : "SHORT"} · {rr.toFixed(2)}R
          </text>
          <text
            x={leftX + 6}
            y={isLong ? y2 + 12 : y2 - 4}
            fill={isDark ? "#34D399" : "#15803D"}
            fontSize="9.5"
            fontWeight="600"
          >
            TP +{rewardPct.toFixed(2)}% ({formatAxisPrice(d.p2?.price ?? d.p1.price)})
          </text>
          <text
            x={leftX + 6}
            y={isLong ? y3 - 4 : y3 + 12}
            fill={isDark ? "#F87171" : "#DC2626"}
            fontSize="9.5"
            fontWeight="600"
          >
            SL -{riskPct.toFixed(2)}% ({formatAxisPrice(stopAnchor.price)})
          </text>

          {!isDraft && (
            <>
              <circle
                cx={leftX}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={leftX}
                cy={y1}
                r={5}
                fill={handleFill}
                stroke={isDark ? "#F4F4F5" : "#0F172A"}
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={rightX}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={rightX}
                cy={y2}
                r={5}
                fill={handleFill}
                stroke="#34D399"
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={rightX}
                cy={y3}
                r={10}
                fill="transparent"
                className="cursor-ns-resize"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p3" })
                }
              />
              <circle
                cx={rightX}
                cy={y3}
                r={5}
                fill={handleFill}
                stroke="#F87171"
                strokeWidth={2}
                className="pointer-events-none"
              />
            </>
          )}
        </g>
      );
    }

    if (d.type === "zone") {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.max(8, Math.abs(x2 - x1));
      const rh = Math.max(8, Math.abs(y2 - y1));
      const lowP = Math.min(d.p1.price, d.p2?.price ?? d.p1.price);
      const highP = Math.max(d.p1.price, d.p2?.price ?? d.p1.price);
      const pct = lowP > 0 ? ((highP - lowP) / lowP) * 100 : 0;

      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.78 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={
              isDark
                ? isSelected
                  ? "rgba(244,244,245,0.14)"
                  : "rgba(244,244,245,0.07)"
                : isSelected
                  ? "rgba(15,23,42,0.12)"
                  : "rgba(15,23,42,0.06)"
            }
            stroke={strokeAccent}
            strokeOpacity={isSelected ? 0.9 : 0.55}
            strokeWidth={isSelected ? 1.6 : 1.1}
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <text
            x={rx + 6}
            y={ry + 14}
            fill={baseColor}
            fontSize="10"
            fontWeight="600"
            className="pointer-events-none"
          >
            Zone {pct.toFixed(1)}% ({formatAxisPrice(lowP)}–{formatAxisPrice(highP)})
          </text>
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={isSelected ? 5 : 3.5}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={1.8}
                className="pointer-events-none"
              />
              <circle
                cx={x2}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={x2}
                cy={y2}
                r={isSelected ? 5 : 3.5}
                fill={handleFill}
                stroke={strokeAccent}
                strokeWidth={1.8}
                className="pointer-events-none"
              />
            </>
          )}
        </g>
      );
    }

    if (d.type === "measure") {
      const p1 = d.p1.price;
      const p2 = d.p2?.price ?? p1;
      const pct = p1 > 0 ? ((p2 - p1) / p1) * 100 : 0;
      const diff = p2 - p1;
      const positive = pct >= 0;
      const color = positive
        ? isDark
          ? "#34D399"
          : "#16A34A"
        : isDark
          ? "#F87171"
          : "#DC2626";
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const span = formatDurationSpan((d.p2?.ts ?? d.p1.ts) - d.p1.ts);

      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.85 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <rect
            x={Math.min(x1, x2)}
            y={Math.min(y1, y2)}
            width={Math.max(4, Math.abs(x2 - x1))}
            height={Math.max(4, Math.abs(y2 - y1))}
            fill={positive ? "rgba(52, 211, 153, 0.08)" : "rgba(248, 113, 113, 0.08)"}
            stroke={color}
            strokeWidth={isSelected ? 1.5 : 1}
            strokeDasharray="4 3"
            className="cursor-move"
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={1.8} />
          <rect
            x={midX - 72}
            y={midY - 13}
            width={144}
            height={22}
            rx={5}
            fill={pillBg}
            stroke={color}
          />
          <text
            x={midX}
            y={midY + 1.5}
            textAnchor="middle"
            fill={color}
            fontSize="10"
            fontWeight="600"
          >
            {positive ? "+" : ""}
            {pct.toFixed(2)}% ({positive ? "+" : "-"}
            {formatAxisPrice(Math.abs(diff))}) · {span}
          </text>
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={4.5}
                fill={handleFill}
                stroke={color}
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={x2}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={x2}
                cy={y2}
                r={4.5}
                fill={handleFill}
                stroke={color}
                strokeWidth={2}
                className="pointer-events-none"
              />
            </>
          )}
        </g>
      );
    }

    if (d.type === "fib") {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(minX + 120, Math.max(x1, x2));
      const pStart = d.p1.price;
      const pEnd = d.p2?.price ?? pStart;
      const diff = pEnd - pStart;

      return (
        <g
          key={d.id}
          opacity={isDraft ? 0.78 : 1}
          className={isDraft ? "pointer-events-none" : "pointer-events-auto"}
        >
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={isDark ? "rgba(244,244,245,0.35)" : "rgba(15,23,42,0.35)"}
            strokeDasharray="3 3"
            strokeWidth={1.2}
          />
          {FIB_LEVELS.map((lvl) => {
            const lvlPrice = pEnd - diff * lvl.ratio;
            const ly = priceToY(lvlPrice);
            if (ly === null) return null;
            const isGold = lvl.ratio === 0.618 || lvl.ratio === 0.5;
            return (
              <g
                key={lvl.label}
                className="cursor-move"
                onPointerDown={(e) => startBodyDrag(e, d)}
              >
                <line
                  x1={minX}
                  y1={ly}
                  x2={maxX}
                  y2={ly}
                  stroke="transparent"
                  strokeWidth={12}
                />
                <line
                  x1={minX}
                  y1={ly}
                  x2={maxX}
                  y2={ly}
                  stroke={
                    isGold
                      ? isDark
                        ? "rgba(251,191,36,0.85)"
                        : "rgba(217,119,6,0.85)"
                      : isDark
                        ? "rgba(244,244,245,0.4)"
                        : "rgba(15,23,42,0.35)"
                  }
                  strokeWidth={isGold ? 1.5 : 1}
                  strokeDasharray="4 3"
                />
                <text
                  x={minX + 4}
                  y={ly - 3}
                  fill={isGold ? (isDark ? "#FBBF24" : "#B45309") : isDark ? "#A1A1AA" : "#475569"}
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {lvl.label} ({formatAxisPrice(lvlPrice)})
                </text>
              </g>
            );
          })}
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p1" })
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={5}
                fill={handleFill}
                stroke="#FBBF24"
                strokeWidth={2}
                className="pointer-events-none"
              />
              <circle
                cx={x2}
                cy={y2}
                r={10}
                fill="transparent"
                className="cursor-grab"
                onPointerDown={(e) =>
                  beginHandleDrag(e, { drawingId: d.id, part: "p2" })
                }
              />
              <circle
                cx={x2}
                cy={y2}
                r={5}
                fill={handleFill}
                stroke="#FBBF24"
                strokeWidth={2}
                className="pointer-events-none"
              />
            </>
          )}
        </g>
      );
    }

    return null;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col h-full bg-white dark:bg-[#070709] border border-slate-200 dark:border-white/[0.08] rounded-2xl overflow-hidden transition-colors">
      {/* Top Terminal Telemetry & Controls Bar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0B0B0E] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">{symbol}</span>
            {name && !compact && (
              <span className="text-[11px] text-slate-500 dark:text-[#71717A] hidden sm:inline">
                {name}
              </span>
            )}
          </div>

          {activeCandle && (
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-white">
                {formatPrice(activeCandle.close)}
              </span>
              {periodStats && (
                <span
                  className={
                    periodStats.isPositive
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400"
                  }
                >
                  {periodStats.isPositive ? "+" : ""}
                  {periodStats.deltaPct.toFixed(2)}%
                </span>
              )}
              {!compact && (
                <span className="hidden md:inline text-[11px] text-slate-500 dark:text-[#71717A]">
                  O {formatAxisPrice(activeCandle.open)} · H{" "}
                  {formatAxisPrice(activeCandle.high)} · L{" "}
                  {formatAxisPrice(activeCandle.low)} · C{" "}
                  {formatAxisPrice(activeCandle.close)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 max-w-full overflow-x-auto no-scrollbar shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setChartStyle("candles")}
              title="Candlesticks"
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap ${
                chartStyle === "candles"
                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                  : "text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <CandlestickChart className="w-3 h-3" />
              {!compact && <span className="hidden sm:inline">Candles</span>}
            </button>
            <button
              type="button"
              onClick={() => setChartStyle("area")}
              title="Area Line"
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-medium whitespace-nowrap ${
                chartStyle === "area"
                  ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                  : "text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Line
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowEma((v) => !v)}
            title="Toggle EMA 9 & EMA 20"
            className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
              showEma
                ? "bg-slate-200/80 dark:bg-white/[0.1] border-slate-300 dark:border-white/25 text-slate-900 dark:text-white"
                : "bg-white dark:bg-black border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-[#71717A] hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            EMA
          </button>

          {!compact && (
            <button
              type="button"
              onClick={() => setMagnetSnap((v) => !v)}
              title="Magnet Snap to Candle OHLC"
              className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                magnetSnap
                  ? "bg-slate-200/80 dark:bg-white/[0.1] border-slate-300 dark:border-white/25 text-slate-900 dark:text-white"
                  : "bg-white dark:bg-black border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-[#71717A] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Magnet className="w-3 h-3" />
              <span className="hidden sm:inline">Snap</span>
            </button>
          )}

          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
            {timeframes.map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onTimeframeChange(tf)}
                  className={`min-h-[26px] px-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black font-semibold"
                      : "text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-black border border-slate-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => handleZoom(1.3)}
              title="Zoom Out"
              aria-label="Zoom out chart"
              className="min-h-[26px] px-1.5 rounded-md text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white flex items-center justify-center"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(0.75)}
              title="Zoom In"
              aria-label="Zoom in chart"
              className="min-h-[26px] px-1.5 rounded-md text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white flex items-center justify-center"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="Fit & Reset Chart Scale"
              aria-label="Fit and reset chart scale"
              className="min-h-[26px] px-1.5 rounded-md text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white flex items-center justify-center"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
          {compact && onOpenFullChart && (
            <button
              type="button"
              onClick={onOpenFullChart}
              title="Open Full Chart & Drawing Tools"
              className="min-h-[28px] px-2 rounded-lg bg-slate-200/80 hover:bg-slate-300/80 dark:bg-white/[0.08] dark:hover:bg-white/[0.15] border border-slate-300 dark:border-white/[0.12] text-[11px] font-medium text-slate-900 dark:text-white whitespace-nowrap"
            >
              Draw
            </button>
          )}
        </div>
      </div>

      {/* Chart Workspace Body */}
      <div
        className={`flex-1 min-h-0 flex flex-col sm:flex-row relative ${
          compact ? "min-h-[210px]" : "min-h-[210px] sm:min-h-[340px]"
        }`}
      >
        {/* Full Drawing Rail */}
        {!compact && (
          <div className="flex sm:flex-col items-center justify-between sm:justify-start gap-1 p-1.5 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0B0B0E] overflow-x-auto sm:overflow-y-auto shrink-0 max-h-full">
            <div className="flex sm:flex-col items-center gap-1">
              {tools.map((tool) => {
                const Icon = tool.icon;
                const active = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    title={tool.label}
                    aria-label={tool.label}
                    onClick={() => {
                      setActiveTool(tool.id);
                      setDraftAnchor(null);
                      setDraftChannelStep2(null);
                      setBrushPoints(null);
                      setPendingTextInput(null);
                      setPointerPreview(null);
                    }}
                    className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                      active
                        ? "bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black"
                        : "text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            <div className="flex sm:flex-col items-center gap-1 sm:mt-auto sm:pt-1.5 sm:border-t sm:border-slate-200 sm:dark:border-white/[0.07]">
              <button
                type="button"
                title="Undo last drawing"
                aria-label="Undo last drawing"
                disabled={
                  drawings.length === 0 && !draftAnchor && !draftChannelStep2
                }
                onClick={() => {
                  if (draftAnchor || draftChannelStep2) {
                    setDraftAnchor(null);
                    setDraftChannelStep2(null);
                  } else {
                    updateDrawings(drawings.slice(0, -1));
                    setSelectedDrawingId(null);
                  }
                }}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-[#8E8E98] hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06] disabled:opacity-30"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={
                  selectedDrawingId
                    ? "Delete selected drawing"
                    : "Clear all drawings"
                }
                aria-label="Delete drawing"
                disabled={drawings.length === 0}
                onClick={() => {
                  if (selectedDrawingId) {
                    updateDrawings(
                      drawings.filter((d) => d.id !== selectedDrawingId)
                    );
                    setSelectedDrawingId(null);
                  } else {
                    setDraftAnchor(null);
                    setDraftChannelStep2(null);
                    updateDrawings([]);
                  }
                }}
                className={`h-7 w-7 rounded-lg flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-white/[0.06] disabled:opacity-30 ${
                  selectedDrawingId
                    ? "text-red-500 dark:text-red-400"
                    : "text-slate-600 dark:text-[#8E8E98] hover:text-red-500 dark:hover:text-red-400"
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Lightweight-Charts Host + Synced SVG Overlay */}
        <div
          className={`flex-1 min-w-0 min-h-0 relative bg-white dark:bg-black select-none ${
            compact ? "h-[240px]" : "min-h-[220px] sm:min-h-[360px]"
          } ${
            activeTool !== "cursor"
              ? "cursor-crosshair"
              : draggingHandle
                ? "cursor-grabbing"
                : "cursor-grab active:cursor-grabbing"
          }`}
          style={{ touchAction: "none" }}
        >
          <div
            ref={hostRef}
            className={`w-full h-full ${
              compact ? "min-h-[240px]" : "min-h-[220px] sm:min-h-[360px]"
            }`}
          />

          {/* SVG Drawing Layer */}
          {!compact && mergedCandles.length >= 2 && (
            <svg
              ref={svgRef}
              width={Math.max(1, canvasSize.width)}
              height={Math.max(1, canvasSize.height)}
              style={{ touchAction: "none" }}
              className={`absolute inset-0 w-full h-full z-20 overflow-hidden ${
                activeTool !== "cursor" || draggingHandle
                  ? "pointer-events-auto cursor-crosshair"
                  : "pointer-events-none"
              }`}
              onPointerMove={handleOverlayPointerMove}
              onPointerDown={handleOverlayPointerDown}
              onPointerUp={handleOverlayPointerUp}
              onPointerLeave={() => {
                if (!dragRef.current && !brushPoints) {
                  setPointerPreview(null);
                }
              }}
              onPointerCancel={() => {
                if (dragRef.current) {
                  dragRef.current = null;
                  setDraggingHandle(null);
                }
              }}
            >
              {drawings.map((d) => renderDrawingSvg(d, false))}

              {draftAnchor &&
                pointerPreview &&
                activeTool !== "cursor" &&
                activeTool !== "hline" &&
                activeTool !== "vline" &&
                activeTool !== "text" &&
                activeTool !== "brush" &&
                renderDrawingSvg(
                  buildTwoPointDrawing(
                    activeTool,
                    draftAnchor,
                    pointerPreview.anchor
                  ),
                  true
                )}

              {draftChannelStep2 &&
                pointerPreview &&
                activeTool === "channel" &&
                renderDrawingSvg(
                  {
                    id: "draft_channel_preview",
                    type: "channel",
                    p1: draftChannelStep2.p1,
                    p2: draftChannelStep2.p2,
                    p3: pointerPreview.anchor,
                  },
                  true
                )}

              {brushPoints &&
                brushPoints.length >= 2 &&
                renderDrawingSvg(
                  {
                    id: "draft_brush_preview",
                    type: "brush",
                    p1: brushPoints[0],
                    points: brushPoints,
                  },
                  true
                )}

              {activeTool !== "cursor" &&
                pointerPreview &&
                (() => {
                  const sx = timeToX(pointerPreview.anchor.ts);
                  const sy = priceToY(pointerPreview.anchor.price);
                  if (sx === null || sy === null) return null;
                  return (
                    <g className="pointer-events-none">
                      <circle
                        cx={sx}
                        cy={sy}
                        r={8}
                        fill={isDark ? "rgba(244,244,245,0.12)" : "rgba(15,23,42,0.10)"}
                        stroke={isDark ? "rgba(244,244,245,0.55)" : "rgba(15,23,42,0.55)"}
                        strokeWidth={1}
                      />
                      <circle cx={sx} cy={sy} r={3} fill={isDark ? "#F4F4F5" : "#0F172A"} />
                    </g>
                  );
                })()}
            </svg>
          )}

          {/* Inline Text Callout Input Popover */}
          {!compact && pendingTextInput && (
            <form
              onSubmit={handleSubmitTextAnnotation}
              style={{
                left: Math.min(
                  Math.max(12, pendingTextInput.x),
                  Math.max(12, canvasSize.width - 230)
                ),
                top: Math.min(
                  Math.max(12, pendingTextInput.y),
                  Math.max(12, canvasSize.height - 60)
                ),
              }}
              className="absolute z-30 flex items-center gap-1.5 bg-white dark:bg-[#0B0B0E] border border-slate-300 dark:border-white/25 rounded-xl p-1.5 shadow-xl"
            >
              <input
                autoFocus
                type="text"
                value={pendingTextInput.value}
                onChange={(e) =>
                  setPendingTextInput({
                    ...pendingTextInput,
                    value: e.target.value,
                  })
                }
                placeholder="Chart note..."
                className="w-36 bg-slate-50 dark:bg-black border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-1 text-xs text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded-lg bg-slate-900 text-white dark:bg-[#F4F4F5] dark:text-black text-[11px] font-semibold"
              >
                Add
              </button>
            </form>
          )}

          {/* Active Tool Hint */}
          {!compact && activeTool !== "cursor" && (
            <div className="absolute top-2.5 left-3 z-20 pointer-events-none text-[11px] text-slate-700 dark:text-[#E4E4E7] bg-white/95 dark:bg-[#0B0B0E]/90 border border-slate-200 dark:border-white/[0.14] px-2.5 py-1 rounded-lg shadow-sm">
              {activeTool === "hline" || activeTool === "vline"
                ? "Click chart to place line (Esc to cancel)"
                : activeTool === "text"
                  ? "Click chart to add note (Esc to cancel)"
                  : activeTool === "brush"
                    ? "Hold and drag to sketch (Esc to cancel)"
                    : activeTool === "channel" && draftChannelStep2
                      ? "Click 3rd point to set channel width"
                      : draftAnchor
                        ? "Release or click 2nd anchor point (Esc to cancel)"
                        : `Click & drag or click 2 points · ${tools.find((t) => t.id === activeTool)?.label}`}
            </div>
          )}

          {/* Selected Drawing Properties & Color Swatches */}
          {!compact && activeTool === "cursor" && selectedDrawing && (
            <div className="absolute top-2.5 left-3 z-20 flex items-center gap-2 bg-white/95 dark:bg-[#0B0B0E]/95 border border-slate-200 dark:border-white/[0.15] px-2.5 py-1 rounded-lg text-[11px] shadow-sm">
              <span className="text-slate-700 dark:text-[#D4D4D8] hidden sm:inline">
                Drag handles or body
              </span>
              <div className="flex items-center gap-1">
                {DRAWING_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    onClick={() =>
                      updateDrawings(
                        drawings.map((d) =>
                          d.id === selectedDrawing.id
                            ? { ...d, color: c.hex }
                            : d
                        )
                      )
                    }
                    className={`w-3.5 h-3.5 rounded-full border ${
                      (selectedDrawing.color || "#E4E4E7") === c.hex
                        ? "border-slate-900 dark:border-white scale-110"
                        : "border-slate-300 dark:border-white/25"
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  updateDrawings(
                    drawings.filter((d) => d.id !== selectedDrawing.id)
                  );
                  setSelectedDrawingId(null);
                }}
                className="text-red-600 dark:text-red-400 hover:text-red-500 dark:hover:text-red-300 font-medium pl-1"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setSelectedDrawingId(null)}
                className="text-slate-500 dark:text-[#71717A] hover:text-slate-900 dark:hover:text-white"
              >
                Done
              </button>
            </div>
          )}

          {/* Non-blocking subtle refresh / scroll-back pagination badge when candles are visible */}
          {mergedCandles.length >= 2 && (loadingEarlier || loading || error) && (
            <div className="absolute top-2.5 right-16 z-20 pointer-events-none text-[10px] px-2 py-0.5 rounded-md bg-white/95 dark:bg-[#0B0B0E]/90 border border-slate-200 dark:border-white/[0.12] text-slate-600 dark:text-[#A1A1AA] shadow-sm">
              {loadingEarlier
                ? "Loading earlier candles..."
                : loading
                  ? "Updating candles..."
                  : error}
            </div>
          )}

          {/* Full Overlay ONLY when no candles exist yet */}
          {mergedCandles.length < 2 && (loading || error || mergedCandles.length === 0) && (
            <div className="absolute inset-0 z-30 bg-white/85 dark:bg-black/85 backdrop-blur-[2px] flex items-center justify-center p-4 text-center">
              {loading ? (
                <div className="space-y-2">
                  <div className="h-1.5 w-28 mx-auto rounded-full bg-slate-200 dark:bg-white/[0.1] animate-pulse" />
                  <div className="text-xs text-slate-600 dark:text-[#8E8E98]">
                    Loading {symbol} market candles...
                  </div>
                </div>
              ) : error ? (
                <div className="space-y-2.5 max-w-xs">
                  <div className="text-xs text-slate-600 dark:text-[#8E8E98]">{error}</div>
                  {onRetry && (
                    <button
                      type="button"
                      onClick={onRetry}
                      className="min-h-[32px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-[#F4F4F5] dark:hover:bg-white dark:text-black text-xs font-semibold"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-[#71717A]">
                  No candle data available for {symbol}.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Attribution & Range Info */}
      <div className="px-3 py-1.5 border-t border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0B0B0E] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#71717A] tabular-nums">
        <span>
          {sourceLabel}
          {!compact && " · Scroll to zoom · Drag left for earlier history"}
        </span>
        <div className="flex items-center gap-2.5">
          {showEma && (
            <span>
              <span className="text-sky-600 dark:text-sky-400">EMA9</span> ·{" "}
              <span className="text-amber-600 dark:text-amber-400">EMA20</span>
            </span>
          )}
          {periodStats && (
            <span>
              L {formatPrice(periodStats.min)} · H {formatPrice(periodStats.max)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
