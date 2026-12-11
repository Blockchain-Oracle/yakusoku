"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "@/components/app/form";
import { balanceAt, type BalanceSeries } from "@/lib/balance";
import { day, money, usd } from "@/lib/format";
import { cn } from "@/lib/utils";

/*
 * The balance over time (ACC-07) in the design's dots: one bar per real day, week or month, filled
 * to the balance it closed at. A period before the account opened has no bar. Rendered after mount
 * (it needs the width and the reader's own calendar), in a box of fixed height so nothing jumps.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;
const ROWS = 10;
const DOT = 6;
const STEP = 8;
const HEIGHT = ROWS * STEP - (STEP - DOT);

type Range = "1W" | "1M" | "3M" | "1Y" | "All";
type Grain = "hour" | "day" | "week" | "month";
type Bucket = { start: number; end: number; grain: Grain };

const hourStart = (t: number) => t - (t % HOUR);
const midnight = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const monthStart = (t: number, back = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime();
};

function buckets(range: Range, now: number, opened: number): Bucket[] {
  const span = now - opened;
  const [grain, count]: [Grain, number] =
    range === "1W" ? ["day", 7]
    : range === "1M" ? ["day", 30]
    : range === "3M" ? ["week", 13]
    : range === "1Y" ? ["month", 12]
    : span <= 2 * DAY ? ["hour", Math.max(12, Math.ceil(span / HOUR) + 1)]
    : span <= 30 * DAY ? ["day", Math.max(7, Math.ceil(span / DAY) + 1)]
    : span <= 26 * 7 * DAY ? ["week", Math.ceil(span / (7 * DAY)) + 1]
    : ["month", Math.min(60, Math.ceil(span / (30 * DAY)) + 1)];
  const out: Bucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    if (grain === "month") out.push({ start: monthStart(now, i), end: Math.min(now, monthStart(now, i - 1)), grain });
    else if (grain === "hour") {
      const end = hourStart(now) + HOUR - i * HOUR;
      out.push({ start: end - HOUR, end: Math.min(now, end), grain });
    } else {
      const size = grain === "day" ? DAY : 7 * DAY;
      const end = midnight(now) + DAY - i * size;
      out.push({ start: end - size, end: Math.min(now, end), grain });
    }
  }
  return out;
}

const SPAN: Record<Range, string> = { "1W": "Last 7 days", "1M": "Last 30 days", "3M": "Last 3 months", "1Y": "Last 12 months", All: "Since it opened" };

const when = (b: Bucket, last: boolean) =>
  last ? "Now"
  : b.grain === "hour" ? `${day(b.start)}, ${new Date(b.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
  : b.grain === "day" ? day(b.start) : b.grain === "week" ? `Week of ${day(b.start)}` : new Date(b.start).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

export function BalanceChart({ series, opened, adaUsd, className }: { series: BalanceSeries; opened: number; adaUsd: number | null; className?: string }) {
  const units = useMemo(() => Object.keys(series).filter((u) => series[u]!.some((p) => p.q !== "0")), [series]);
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  // A young account reads better whole: hours or days since it opened, not a month of nothing.
  const [range, setRange] = useState<Range>("1M");
  const [width, setWidth] = useState(0);
  const [now, setNow] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = Date.now();
    setNow(t);
    if (t - opened < 30 * DAY) setRange("All");
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points = series[unit] ?? [];
  const bars = useMemo(() => {
    if (!now) return [];
    return buckets(range, now, opened).map((b) => ({ ...b, q: b.end <= opened && b.end < now ? null : balanceAt(points, b.end) }));
  }, [range, now, opened, points]);
  const top = bars.reduce((m, b) => (b.q !== null && b.q > m ? b.q : m), 0n);

  const n = bars.length;
  const gap = n > 20 ? 2 : 4;
  const barW = n ? Math.max(DOT, Math.floor((width - (n - 1) * gap) / n)) : 0;
  const across = Math.max(1, Math.floor((barW + (STEP - DOT)) / STEP));
  const drawn = across * STEP - (STEP - DOT);
  const shown = sel ?? n - 1;
  const cur = bars[shown];
  const amount = cur?.q != null ? money(unit, cur.q) : null;
  // At rest the readout says how the balance moved over the range; a bar's own balance shows on hover.
  const rangeStart = bars[0]?.start ?? 0;
  const startQ = range === "All" || rangeStart < opened ? (points[0] ? BigInt(points[0].q) : null) : balanceAt(points, rangeStart);
  const endQ = bars[n - 1]?.q ?? null;
  const change = startQ === null || endQ === null ? null : endQ === startQ ? "No change" : `${endQ > startQ ? "+" : "−"}${money(unit, endQ > startQ ? endQ - startQ : startQ - endQ).text}`;

  const rects: React.ReactNode[] = [];
  bars.forEach((b, i) => {
    if (b.q === null) return;
    const filled = b.q > 0n && top > 0n ? Math.max(1, Math.round((Number(b.q) / Number(top)) * ROWS)) : 0;
    const x0 = i * (barW + gap) + Math.floor((barW - drawn) / 2);
    for (let r = 0; r < ROWS; r++) {
      const on = ROWS - r <= filled;
      for (let c = 0; c < across; c++) {
        rects.push(
          <rect
            key={`${i}-${r}-${c}`}
            x={x0 + c * STEP}
            y={r * STEP}
            width={DOT}
            height={DOT}
            className={on ? (i === shown ? "fill-ink" : "fill-dot") : "fill-dot-empty"}
          />,
        );
      }
    }
  });

  const first = bars[0];
  const pick = (clientX: number) => {
    const el = box.current;
    if (!el || !n) return;
    const x = clientX - el.getBoundingClientRect().left;
    const i = Math.min(n - 1, Math.max(0, Math.floor(x / (barW + gap))));
    setSel(i);
  };

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0" aria-live="polite">
          {sel === null ? (
            <>
              <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{SPAN[range]}</div>
              <div className="t-amount mt-0.5 text-[13.5px] text-ink">{change === null ? <span className="text-ink-3">—</span> : change}</div>
            </>
          ) : (
            <>
              <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">{cur ? when(cur, shown === n - 1) : " "}</div>
              <div className="t-amount mt-0.5 text-[13.5px] text-ink">
                {cur && cur.q === null ? (
                  <span className="text-ink-3">Before it opened</span>
                ) : amount ? (
                  <>
                    {amount.text}
                    <span className="ml-1.5 text-[12px] text-ink-3">{usd(unit, cur!.q!.toString(), adaUsd) ?? ""}</span>
                  </>
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </div>
            </>
          )}
        </div>
        {units.length > 1 && (
          <Segmented label="Asset" value={unit} options={units.map((u) => ({ value: u, label: money(u, "0").unit }))} onChange={(u) => setUnit(u)} />
        )}
      </div>
      <div
        ref={box}
        className="mt-3 outline-none focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-offset-2 focus-visible:ring-offset-raised"
        style={{ height: HEIGHT }}
        tabIndex={0}
        role="img"
        aria-label={
          first && amount
            ? `Balance, ${range === "All" ? "since it opened" : `last ${range}`}: ${bars.find((b) => b.q !== null)?.q != null ? money(unit, bars.find((b) => b.q !== null)!.q!).text : "nothing"} at the start, ${money(unit, bars[n - 1]!.q ?? 0n).text} now. Arrow keys move through it.`
            : "Balance over time"
        }
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={() => setSel(null)}
        onBlur={() => setSel(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const at = sel ?? n - 1;
          setSel(Math.min(n - 1, Math.max(0, at + (e.key === "ArrowLeft" ? -1 : 1))));
        }}
      >
        {width > 0 && n > 0 && (
          <svg width={width} height={HEIGHT} className="block" aria-hidden>
            {rects}
          </svg>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="font-mono text-[11px] text-ink-3">{first ? (first.grain === "month" ? new Date(first.start).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : when(first, false)) : ""}</span>
        <div role="radiogroup" aria-label="Range" className="flex gap-0.5">
          {(["1W", "1M", "3M", "1Y", "All"] as Range[]).map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === range}
              onClick={() => {
                setRange(r);
                setSel(null);
              }}
              className={cn(
                "h-7 rounded-[6px] px-2 font-mono text-[11px] tracking-[0.04em] transition-colors",
                r === range ? "bg-sunken text-ink" : "text-ink-3 hover:text-ink",
              )}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
