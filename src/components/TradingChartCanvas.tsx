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
  CandlestickChart,
  Crosshair,
  GitBranch,
  Magnet,
  Maximize2,
  Minus,
  MousePointer,
  RotateCcw,
  Ruler,
  Square,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OhlcCandle } from "../services/coingecko";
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
  candles: OhlcCandle[];
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  loading?: boolean;
  error?: string | null;
  entryPrice?: number | null;
  sourceLabel?: string;
  onDrawingsSummaryChange?: (summary: string) => void;
  compact?: boolean;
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

export function TradingChartCanvas({
  coinId,
  symbol,
  name,
  candles,
  timeframe,
  onTimeframeChange,
  loading = false,
  error = null,
  entryPrice = null,
  sourceLabel = "Data by CoinGecko API",
  onDrawingsSummaryChange,
  compact = false,
}: TradingChartCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const ema9SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const entryPriceLineRef = useRef<IPriceLine | null>(null);
  const activeStyleRef = useRef<ChartStyle | null>(null);
  const lastFittedKeyRef = useRef<string>("");

  const [chartStyle, setChartStyle] = useState<ChartStyle>("candles");
  const [showEma, setShowEma] = useState(true);
  const [magnetSnap, setMagnetSnap] = useState(true);
  const [activeTool, setActiveTool] = useState<DrawingToolType>("cursor");
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadChartDrawings(coinId)
  );
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null
  );
  const [draftAnchor, setDraftAnchor] = useState<ChartAnchor | null>(null);
  const [hoverCandle, setHoverCandle] = useState<OhlcCandle | null>(null);
  const [pointerPreview, setPointerPreview] = useState<{
    x: number;
    y: number;
    anchor: ChartAnchor;
  } | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<{
    drawingId: string;
    part: "p1" | "p2" | "hline";
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [, setRenderTick] = useState(0);

  const candlesRef = useRef<OhlcCandle[]>(candles);
  candlesRef.current = candles;

  useEffect(() => {
    setDrawings(loadChartDrawings(coinId));
    setDraftAnchor(null);
    setSelectedDrawingId(null);
  }, [coinId]);

  const updateDrawings = useCallback(
    (next: ChartDrawing[]) => {
      setDrawings(next);
      saveChartDrawings(coinId, next);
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
    const parts = drawings.slice(-5).map((d) => {
      if (d.type === "hline") return `S/R ${formatPrice(d.p1.price)}`;
      if (d.type === "fib" && d.p2)
        return `Fib ${formatPrice(d.p1.price)}->${formatPrice(d.p2.price)}`;
      if (d.type === "zone" && d.p2)
        return `Zone ${formatPrice(Math.min(d.p1.price, d.p2.price))}-${formatPrice(Math.max(d.p1.price, d.p2.price))}`;
      if (d.type === "trendline" && d.p2)
        return `Trend ${formatPrice(d.p1.price)}->${formatPrice(d.p2.price)}`;
      return "";
    });
    onDrawingsSummaryChange(parts.filter(Boolean).join(", "));
  }, [drawings, onDrawingsSummaryChange]);

  // Keyboard shortcuts: Escape cancels/returns to cursor, Delete/Backspace deletes selected drawing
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

  // Helper: map timestamp ms <-> chart X pixel even outside data range
  const timeToX = useCallback((tsMs: number): number | null => {
    const chart = chartRef.current;
    const list = candlesRef.current;
    if (!chart || list.length === 0) return null;
    const tsSec = Math.floor(tsMs / 1000) as UTCTimestamp;
    const direct = chart.timeScale().timeToCoordinate(tsSec);
    if (direct !== null) return direct;

    // Fallback via logical interpolation
    const firstSec = Math.floor(list[0].ts / 1000);
    const lastSec = Math.floor(list[list.length - 1].ts / 1000);
    const avgStep =
      list.length > 1
        ? Math.max(1, (lastSec - firstSec) / (list.length - 1))
        : 3600;
    const logical = (tsSec - firstSec) / avgStep;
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

      const rawPrice = series.coordinateToPrice(y);
      if (rawPrice === null || !Number.isFinite(Number(rawPrice))) return null;
      let resolvedPrice = Number(rawPrice);

      let tsSec: number | null = null;
      const directTime = chart.timeScale().coordinateToTime(x);
      if (typeof directTime === "number") {
        tsSec = directTime;
      } else {
        const logical = chart.timeScale().coordinateToLogical(x);
        if (logical !== null) {
          const firstSec = Math.floor(list[0].ts / 1000);
          const lastSec = Math.floor(list[list.length - 1].ts / 1000);
          const avgStep =
            list.length > 1
              ? Math.max(1, (lastSec - firstSec) / (list.length - 1))
              : 3600;
          tsSec = Math.round(firstSec + Number(logical) * avgStep);
        }
      }
      if (tsSec === null) return null;

      const tsMs = tsSec * 1000;

      // Magnet snap to nearest candle OHLC when enabled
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
        let bestPxDist = 14; // snap within 14px vertically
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

  // Initialize & configure Lightweight Charts instance
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#000000" },
        textColor: "#8E8E98",
        fontFamily: "DM Sans, Inter, system-ui, sans-serif",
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
        rightOffset: 6,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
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
    chart.timeScale().subscribeVisibleLogicalRangeChange(syncTick);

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

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setCanvasSize({ width, height });
        syncTick();
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncTick);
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

  // Swap main series when toggling Candles <-> Area OR updating data
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const lastPrice =
      candles.length > 0 ? candles[candles.length - 1].close : 1;
    const priceFmt = getPrecisionForPrice(lastPrice);
    const firstOpen = candles.length > 0 ? candles[0].open : 1;
    const isUp = lastPrice >= firstOpen;

    let mainSeries = mainSeriesRef.current;
    const styleChanged = activeStyleRef.current !== chartStyle || !mainSeries;

    if (styleChanged) {
      if (mainSeries) {
        try {
          chart.removeSeries(mainSeries);
        } catch {
          // ignore if already removed
        }
        mainSeries = null;
        entryPriceLineRef.current = null;
      }

      if (chartStyle === "candles") {
        mainSeries = chart.addSeries(CandlestickSeries, {
          upColor: "#34D399",
          downColor: "#F87171",
          borderUpColor: "#34D399",
          borderDownColor: "#F87171",
          wickUpColor: "#34D399",
          wickDownColor: "#F87171",
          priceFormat: {
            type: "price",
            precision: priceFmt.precision,
            minMove: priceFmt.minMove,
          },
        });
      } else {
        const stroke = isUp ? "#34D399" : "#F87171";
        mainSeries = chart.addSeries(AreaSeries, {
          lineColor: stroke,
          topColor: isUp
            ? "rgba(52, 211, 153, 0.28)"
            : "rgba(248, 113, 113, 0.28)",
          bottomColor: "rgba(0, 0, 0, 0.0)",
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
        const stroke = isUp ? "#34D399" : "#F87171";
        mainSeries.applyOptions({
          lineColor: stroke,
          topColor: isUp
            ? "rgba(52, 211, 153, 0.28)"
            : "rgba(248, 113, 113, 0.28)",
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
        candles.map((c) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else {
      mainSeries.setData(
        candles.map((c) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: c.close,
        }))
      );
    }

    // Volume bars
    volSeriesRef.current?.setData(
      candles.map((c) => ({
        time: Math.floor(c.ts / 1000) as UTCTimestamp,
        value: c.volume ?? 0,
        color:
          c.close >= c.open
            ? "rgba(52, 211, 153, 0.28)"
            : "rgba(248, 113, 113, 0.28)",
      }))
    );

    // EMA 9 & EMA 20
    const closes = candles.map((c) => c.close);
    const e9 = computeEma(closes, 9);
    const e20 = computeEma(closes, 20);
    if (showEma && candles.length >= 10) {
      ema9SeriesRef.current?.applyOptions({
        visible: true,
        priceFormat: {
          type: "price",
          precision: priceFmt.precision,
          minMove: priceFmt.minMove,
        },
      });
      ema20SeriesRef.current?.applyOptions({
        visible: true,
        priceFormat: {
          type: "price",
          precision: priceFmt.precision,
          minMove: priceFmt.minMove,
        },
      });
      ema9SeriesRef.current?.setData(
        candles.map((c, idx) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: e9[idx],
        }))
      );
      ema20SeriesRef.current?.setData(
        candles.map((c, idx) => ({
          time: Math.floor(c.ts / 1000) as UTCTimestamp,
          value: e20[idx],
        }))
      );
    } else {
      ema9SeriesRef.current?.applyOptions({ visible: false });
      ema20SeriesRef.current?.applyOptions({ visible: false });
    }

    // Avg Entry line if user holds position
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
        color: "#34D399",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Entry",
      });
    }

    // Only fitContent when asset, timeframe, or initial series changes so live ticks keep zoom/pan
    const fitKey = `${coinId}:${timeframe}:${candles.length > 0 ? "ready" : "empty"}`;
    if (candles.length > 0 && (lastFittedKeyRef.current !== fitKey || styleChanged)) {
      chart.timeScale().fitContent();
      lastFittedKeyRef.current = fitKey;
    }
    setRenderTick((t) => (t + 1) % 1_000_000);
  }, [candles, chartStyle, showEma, entryPrice, coinId, timeframe]);

  // Lock/unlock chart panning when actively drawing or dragging handle
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const isInteractingWithDrawings =
      activeTool !== "cursor" || draggingHandle !== null;
    chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: !isInteractingWithDrawings,
        horzTouchDrag: !isInteractingWithDrawings,
        vertTouchDrag: !isInteractingWithDrawings,
      },
    });
  }, [activeTool, draggingHandle]);

  const handleResetView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.timeScale().fitContent();
    chart.priceScale("right").applyOptions({ autoScale: true });
    setRenderTick((t) => (t + 1) % 1_000_000);
  };

  // Overlay pointer handlers (drawing placement & dragging anchors)
  const handleOverlayPointerMove = (
    e: React.PointerEvent<SVGSVGElement>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (draggingHandle) {
      const anchor = coordsToAnchor(x, y, magnetSnap);
      if (!anchor) return;
      updateDrawings(
        drawings.map((d) => {
          if (d.id !== draggingHandle.drawingId) return d;
          if (draggingHandle.part === "hline" || draggingHandle.part === "p1") {
            return { ...d, p1: anchor };
          }
          return { ...d, p2: anchor };
        })
      );
      return;
    }

    if (activeTool !== "cursor") {
      const anchor = coordsToAnchor(x, y, magnetSnap);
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
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const anchor = coordsToAnchor(x, y, magnetSnap);
    if (!anchor) return;

    if (activeTool === "hline") {
      const created: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: "hline",
        p1: anchor,
      };
      updateDrawings([...drawings, created]);
      setSelectedDrawingId(created.id);
      setActiveTool("cursor");
      setPointerPreview(null);
      return;
    }

    if (!draftAnchor) {
      setDraftAnchor(anchor);
    } else {
      const created: ChartDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: activeTool,
        p1: draftAnchor,
        p2: anchor,
      };
      updateDrawings([...drawings, created]);
      setDraftAnchor(null);
      setPointerPreview(null);
      setSelectedDrawingId(created.id);
      setActiveTool("cursor");
    }
  };

  const handleOverlayPointerUp = () => {
    if (draggingHandle) {
      setDraggingHandle(null);
    }
  };

  const latestCandle = candles[candles.length - 1] ?? null;
  const activeCandle = hoverCandle ?? latestCandle;
  const periodStats = useMemo(() => {
    if (candles.length === 0) return null;
    const first = candles[0].open;
    const last = candles[candles.length - 1].close;
    const deltaPct = first > 0 ? ((last - first) / first) * 100 : 0;
    const min = Math.min(...candles.map((c) => c.low));
    const max = Math.max(...candles.map((c) => c.high));
    return { deltaPct, min, max, isPositive: deltaPct >= 0 };
  }, [candles]);

  const timeframes: ChartTimeframe[] = ["24H", "7D", "30D", "90D"];
  const tools: Array<{
    id: DrawingToolType;
    label: string;
    icon: typeof Crosshair;
  }> = [
    { id: "cursor", label: "Pan & Select", icon: MousePointer },
    { id: "trendline", label: "Trendline", icon: Minus },
    { id: "hline", label: "Horizontal S/R", icon: Activity },
    { id: "fib", label: "Fib Retracement", icon: GitBranch },
    { id: "zone", label: "Price Zone", icon: Square },
    { id: "measure", label: "Measure %", icon: Ruler },
  ];

  const renderDrawingSvg = (
    d: ChartDrawing,
    isDraft = false
  ): React.ReactNode => {
    const x1 = timeToX(d.p1.ts);
    const y1 = priceToY(d.p1.price);
    if (x1 === null || y1 === null) return null;

    const x2 = d.p2 ? timeToX(d.p2.ts) : x1;
    const y2 = d.p2 ? priceToY(d.p2.price) : y1;
    const isSelected = selectedDrawingId === d.id;
    const strokeAccent = isSelected ? "#FFFFFF" : "#E4E4E7";
    const plotRight = Math.max(200, canvasSize.width - 56);

    if (d.type === "hline") {
      return (
        <g
          key={d.id}
          className="pointer-events-auto cursor-ns-resize"
          onPointerDown={(e) => {
            if (activeTool !== "cursor") return;
            e.stopPropagation();
            setSelectedDrawingId(d.id);
            setDraggingHandle({ drawingId: d.id, part: "hline" });
          }}
        >
          {/* Fat invisible hit target */}
          <line
            x1={0}
            y1={y1}
            x2={plotRight}
            y2={y1}
            stroke="transparent"
            strokeWidth={12}
          />
          <line
            x1={0}
            y1={y1}
            x2={plotRight}
            y2={y1}
            stroke={isSelected ? "#FFFFFF" : "#D4D4D8"}
            strokeWidth={isSelected ? 1.8 : 1.3}
            strokeDasharray="6 4"
          />
          <rect
            x={8}
            y={y1 - 10}
            width={78}
            height={18}
            rx={4}
            fill={isSelected ? "#F4F4F5" : "#18181B"}
            stroke="rgba(255,255,255,0.22)"
          />
          <text
            x={14}
            y={y1 + 2.5}
            fill={isSelected ? "#000000" : "#F4F4F5"}
            fontSize="10"
            fontWeight="600"
          >
            S/R {formatAxisPrice(d.p1.price)}
          </text>
        </g>
      );
    }

    if (x2 === null || y2 === null) return null;

    if (d.type === "trendline") {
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
            stroke="transparent"
            strokeWidth={14}
            className="cursor-pointer"
            onPointerDown={(e) => {
              if (activeTool !== "cursor") return;
              e.stopPropagation();
              setSelectedDrawingId(d.id);
            }}
          />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={strokeAccent}
            strokeWidth={isSelected ? 2.4 : 1.8}
          />
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={isSelected ? 5.5 : 4}
                fill="#000000"
                stroke={strokeAccent}
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p1" });
                }}
              />
              <circle
                cx={x2}
                cy={y2}
                r={isSelected ? 5.5 : 4}
                fill="#000000"
                stroke={strokeAccent}
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p2" });
                }}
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
              isSelected
                ? "rgba(244,244,245,0.14)"
                : "rgba(244,244,245,0.07)"
            }
            stroke={
              isSelected ? "rgba(255,255,255,0.9)" : "rgba(244,244,245,0.45)"
            }
            strokeWidth={isSelected ? 1.6 : 1.1}
            className="cursor-pointer"
            onPointerDown={(e) => {
              if (activeTool !== "cursor") return;
              e.stopPropagation();
              setSelectedDrawingId(d.id);
            }}
          />
          <text
            x={rx + 6}
            y={ry + 14}
            fill="#F4F4F5"
            fontSize="10"
            fontWeight="600"
            className="pointer-events-none"
          >
            Zone {pct.toFixed(1)}% ({formatAxisPrice(lowP)}–
            {formatAxisPrice(highP)})
          </text>
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={isSelected ? 5 : 3.5}
                fill="#000"
                stroke={strokeAccent}
                strokeWidth={1.8}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p1" });
                }}
              />
              <circle
                cx={x2}
                cy={y2}
                r={isSelected ? 5 : 3.5}
                fill="#000"
                stroke={strokeAccent}
                strokeWidth={1.8}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p2" });
                }}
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
      const color = positive ? "#34D399" : "#F87171";
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;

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
            fill={
              positive
                ? "rgba(52, 211, 153, 0.08)"
                : "rgba(248, 113, 113, 0.08)"
            }
            stroke={color}
            strokeWidth={isSelected ? 1.5 : 1}
            strokeDasharray="4 3"
            onPointerDown={(e) => {
              if (activeTool !== "cursor") return;
              e.stopPropagation();
              setSelectedDrawingId(d.id);
            }}
          />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={color}
            strokeWidth={1.8}
          />
          <rect
            x={midX - 58}
            y={midY - 13}
            width={116}
            height={22}
            rx={5}
            fill="#0B0B0E"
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
            {formatAxisPrice(Math.abs(diff))})
          </text>
          {!isDraft && (
            <>
              <circle
                cx={x1}
                cy={y1}
                r={4.5}
                fill="#000"
                stroke={color}
                strokeWidth={2}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p1" });
                }}
              />
              <circle
                cx={x2}
                cy={y2}
                r={4.5}
                fill="#000"
                stroke={color}
                strokeWidth={2}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p2" });
                }}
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
            stroke="rgba(244,244,245,0.35)"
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
                className="cursor-pointer"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                }}
              >
                <line
                  x1={minX}
                  y1={ly}
                  x2={maxX}
                  y2={ly}
                  stroke={
                    isGold
                      ? "rgba(251,191,36,0.85)"
                      : "rgba(244,244,245,0.4)"
                  }
                  strokeWidth={isGold ? 1.5 : 1}
                  strokeDasharray="4 3"
                />
                <text
                  x={minX + 4}
                  y={ly - 3}
                  fill={isGold ? "#FBBF24" : "#A1A1AA"}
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
                r={5}
                fill="#000"
                stroke="#FBBF24"
                strokeWidth={2}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p1" });
                }}
              />
              <circle
                cx={x2}
                cy={y2}
                r={5}
                fill="#000"
                stroke="#FBBF24"
                strokeWidth={2}
                className="cursor-grab"
                onPointerDown={(e) => {
                  if (activeTool !== "cursor") return;
                  e.stopPropagation();
                  setSelectedDrawingId(d.id);
                  setDraggingHandle({ drawingId: d.id, part: "p2" });
                }}
              />
            </>
          )}
        </g>
      );
    }

    return null;
  };

  return (
    <div className="flex flex-col h-full bg-[#070709] border border-white/[0.08] rounded-2xl overflow-hidden">
      {/* Top Terminal Telemetry & Controls Bar */}
      <div className="px-3 py-2 border-b border-white/[0.07] bg-[#0B0B0E] flex flex-wrap items-center justify-between gap-2">
        {/* Symbol + OHLC Readout */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-semibold text-white">{symbol}</span>
            {name && !compact && (
              <span className="text-[11px] text-[#71717A] hidden sm:inline">
                {name}
              </span>
            )}
          </div>

          {activeCandle && (
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="font-semibold text-white">
                {formatPrice(activeCandle.close)}
              </span>
              {periodStats && (
                <span
                  className={
                    periodStats.isPositive ? "text-emerald-400" : "text-red-400"
                  }
                >
                  {periodStats.isPositive ? "+" : ""}
                  {periodStats.deltaPct.toFixed(2)}%
                </span>
              )}
              {!compact && (
                <span className="hidden md:inline text-[11px] text-[#71717A]">
                  O {formatAxisPrice(activeCandle.open)} · H{" "}
                  {formatAxisPrice(activeCandle.high)} · L{" "}
                  {formatAxisPrice(activeCandle.low)} · C{" "}
                  {formatAxisPrice(activeCandle.close)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Chart Style + Indicators + Timeframes + Reset */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-black border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setChartStyle("candles")}
              title="Candlesticks"
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap ${
                chartStyle === "candles"
                  ? "bg-[#F4F4F5] text-black font-semibold"
                  : "text-[#8E8E98] hover:text-white"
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
                  ? "bg-[#F4F4F5] text-black font-semibold"
                  : "text-[#8E8E98] hover:text-white"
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
                ? "bg-white/[0.1] border-white/25 text-white"
                : "bg-black border-white/[0.08] text-[#71717A] hover:text-white"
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
                  ? "bg-white/[0.1] border-white/25 text-white"
                  : "bg-black border-white/[0.08] text-[#71717A] hover:text-white"
              }`}
            >
              <Magnet className="w-3 h-3" />
              <span className="hidden sm:inline">Snap</span>
            </button>
          )}

          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-black border border-white/[0.08]">
            {timeframes.map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onTimeframeChange(tf)}
                  className={`min-h-[26px] px-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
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

          <button
            type="button"
            onClick={handleResetView}
            title="Fit & Reset Chart Scale"
            aria-label="Fit and reset chart scale"
            className="min-h-[28px] px-2 rounded-lg bg-black border border-white/[0.08] text-[#8E8E98] hover:text-white flex items-center justify-center"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Chart Workspace Body */}
      <div
        className={`flex-1 flex flex-col sm:flex-row relative ${
          compact ? "min-h-[225px]" : "min-h-[340px]"
        }`}
      >
        {/* Drawing Rail (Shown in Full Chart Mode) */}
        {!compact && (
          <div className="flex sm:flex-col items-center justify-between sm:justify-start gap-1 p-1.5 border-b sm:border-b-0 sm:border-r border-white/[0.07] bg-[#0B0B0E] overflow-x-auto sm:overflow-visible shrink-0">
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
                      setPointerPreview(null);
                    }}
                    className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                      active
                        ? "bg-[#F4F4F5] text-black"
                        : "text-[#8E8E98] hover:text-white hover:bg-white/[0.06]"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>

            <div className="flex sm:flex-col items-center gap-1 sm:mt-auto sm:pt-2 sm:border-t sm:border-white/[0.07]">
              <button
                type="button"
                title="Undo last drawing"
                aria-label="Undo last drawing"
                disabled={drawings.length === 0 && !draftAnchor}
                onClick={() => {
                  if (draftAnchor) {
                    setDraftAnchor(null);
                  } else {
                    updateDrawings(drawings.slice(0, -1));
                    setSelectedDrawingId(null);
                  }
                }}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[#8E8E98] hover:text-white hover:bg-white/[0.06] disabled:opacity-30"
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
                    updateDrawings([]);
                  }
                }}
                className={`h-8 w-8 rounded-lg flex items-center justify-center hover:bg-white/[0.06] disabled:opacity-30 ${
                  selectedDrawingId
                    ? "text-red-400"
                    : "text-[#8E8E98] hover:text-red-400"
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Lightweight-Charts Host + Synced SVG Drawing Overlay */}
        <div
          className={`flex-1 min-w-0 relative bg-black ${
            compact ? "h-[240px]" : "min-h-[360px]"
          }`}
        >
          <div
            ref={hostRef}
            className={`w-full h-full ${
              compact ? "min-h-[240px]" : "min-h-[360px]"
            }`}
          />

          {/* Synced Drawing Overlay */}
          {!compact && candles.length >= 2 && (
            <svg
              width={canvasSize.width}
              height={canvasSize.height}
              className={`absolute inset-0 z-10 overflow-visible ${
                activeTool !== "cursor" || draggingHandle
                  ? "pointer-events-auto cursor-crosshair"
                  : "pointer-events-none"
              }`}
              onPointerMove={handleOverlayPointerMove}
              onPointerDown={handleOverlayPointerDown}
              onPointerUp={handleOverlayPointerUp}
              onPointerLeave={() => {
                if (draggingHandle) setDraggingHandle(null);
              }}
            >
              {drawings.map((d) => renderDrawingSvg(d, false))}

              {draftAnchor &&
                pointerPreview &&
                activeTool !== "cursor" &&
                activeTool !== "hline" &&
                renderDrawingSvg(
                  {
                    id: "draft_preview",
                    type: activeTool,
                    p1: draftAnchor,
                    p2: pointerPreview.anchor,
                  },
                  true
                )}
            </svg>
          )}

          {/* Contextual Hint Pill (Only while actively drawing or selecting) */}
          {!compact && activeTool !== "cursor" && (
            <div className="absolute top-2.5 left-3 z-20 pointer-events-none text-[11px] text-[#E4E4E7] bg-[#0B0B0E]/90 border border-white/[0.14] px-2.5 py-1 rounded-lg">
              {activeTool === "hline"
                ? "Click chart to place S/R price line (Esc to cancel)"
                : draftAnchor
                  ? "Click 2nd anchor point (Esc to cancel)"
                  : `Click 1st point · ${tools.find((t) => t.id === activeTool)?.label}`}
            </div>
          )}

          {!compact && activeTool === "cursor" && selectedDrawingId && (
            <div className="absolute top-2.5 left-3 z-20 flex items-center gap-2 bg-[#0B0B0E]/95 border border-white/[0.15] px-2.5 py-1 rounded-lg text-[11px]">
              <span className="text-[#D4D4D8]">
                Drag points to adjust
              </span>
              <button
                type="button"
                onClick={() => {
                  updateDrawings(
                    drawings.filter((d) => d.id !== selectedDrawingId)
                  );
                  setSelectedDrawingId(null);
                }}
                className="text-red-400 hover:text-red-300 font-medium"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setSelectedDrawingId(null)}
                className="text-[#71717A] hover:text-white"
              >
                Done
              </button>
            </div>
          )}

          {/* Loading / Error Overlay */}
          {(loading || error || candles.length < 2) && (
            <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-[2px] flex items-center justify-center p-4 text-center">
              {loading ? (
                <div className="space-y-2">
                  <div className="h-1.5 w-28 mx-auto rounded-full bg-white/[0.1] animate-pulse" />
                  <div className="text-xs text-[#8E8E98]">
                    Loading {symbol} market candles...
                  </div>
                </div>
              ) : error ? (
                <div className="text-xs text-[#8E8E98] max-w-xs">{error}</div>
              ) : (
                <div className="text-xs text-[#71717A]">
                  No candle data available for {symbol}.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Attribution & Range Info */}
      <div className="px-3 py-1.5 border-t border-white/[0.06] bg-[#0B0B0E] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#71717A] tabular-nums">
        <span>
          {sourceLabel}
          {!compact && " · Scroll to zoom · Drag to pan"}
        </span>
        <div className="flex items-center gap-2.5">
          {showEma && (
            <span>
              <span className="text-sky-400">EMA9</span> ·{" "}
              <span className="text-amber-400">EMA20</span>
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
