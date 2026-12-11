"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "@/components/app/form";
import { balanceAt, type BalanceSeries } from "@/lib/balance";
import { day, moneyShort as money, tokenOf, usd } from "@/lib/format";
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
type Grain = "5m" | "15m" | "hour" | "6h" | "day" | "week" | "month";
type Bucket = { start: number; end: number; grain: Grain };

const MIN = 60_000;
const SIZE: Record<Exclude<Grain, "month">, number> = { "5m": 5 * MIN, "15m": 15 * MIN, hour: HOUR, "6h": 6 * HOUR, day: DAY, week: 7 * DAY };
const midnight = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
// The start of the period holding t, counted from local midnight so a 6-hour bar starts at 00, 06, 12, 18.
const periodStart = (t: number, size: number) => {
  const m = midnight(t);
  return m + Math.floor((t - m) / size) * size;
};
const monthStart = (t: number, back = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime();
};

/*
 * The bars a range draws, oldest first, each one real period. "All" picks the finest period that keeps
 * it to about 25 bars, so an account opened ten minutes ago reads in 5-minute bars and a year-old one
 * in months: the chart always spans the account's own life, never a window it mostly wasn't open for.
 */
function buckets(range: Range, now: number, opened: number): Bucket[] {
  const span = Math.max(0, now - opened);
  const fit = (g: Exclude<Grain, "month">) => Math.ceil(span / SIZE[g]) + 1;
  const [grain, count]: [Grain, number] =
    range === "1W" ? ["day", 7]
    : range === "1M" ? ["day", 30]
    : range === "3M" ? ["week", 13]
    : range === "1Y" ? ["month", 12]
    : span <= 2 * HOUR ? ["5m", Math.max(6, fit("5m"))]
    : span <= 6 * HOUR ? ["15m", fit("15m")]
    : span <= DAY ? ["hour", fit("hour")]
    : span <= 6 * DAY ? ["6h", fit("6h")]
    : span <= 30 * DAY ? ["day", fit("day")]
    : span <= 26 * 7 * DAY ? ["week", fit("week")]
    : ["month", Math.min(40, Math.ceil(span / (30 * DAY)) + 1)];
  const out: Bucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    if (grain === "month") out.push({ start: monthStart(now, i), end: Math.min(now, monthStart(now, i - 1)), grain });
    else {
      const size = SIZE[grain];
      const end = (grain === "day" || grain === "week" ? midnight(now) + DAY : periodStart(now, size) + size) - i * size;
      out.push({ start: end - size, end: Math.min(now, end), grain });
    }
  }
  return out;
}

const GRAIN_WORD: Record<Grain, string> = { "5m": "5 minutes", "15m": "15 minutes", hour: "an hour", "6h": "6 hours", day: "a day", week: "a week", month: "a month" };

const SPAN: Record<Range, string> = { "1W": "Last 7 days", "1M": "Last 30 days", "3M": "Last 3 months", "1Y": "Last 12 months", All: "Since it opened" };

const when = (b: Bucket, last: boolean) =>
  last ? "Now"
  : b.grain === "5m" || b.grain === "15m" || b.grain === "hour" || b.grain === "6h" ? `${day(b.start)}, ${new Date(b.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
  : b.grain === "day" ? day(b.start) : b.grain === "week" ? `Week of ${day(b.start)}` : new Date(b.start).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// The axis names where the bars start, as short as it can be: a time alone when that's today.
const axisLabel = (b: Bucket, now: number) =>
  b.grain === "month" ? new Date(b.start).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
  : b.grain !== "day" && b.grain !== "week" && midnight(b.start) === midnight(now) ? `From ${new Date(b.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
  : when(b, false);

export function BalanceChart({ series, opened, adaUsd, className }: { series: BalanceSeries; opened: number; adaUsd: number | null; className?: string }) {
  const units = useMemo(() => Object.keys(series).filter((u) => series[u]!.some((p) => p.q !== "0")), [series]);
  const [unit, setUnit] = useState(units[0] ?? "lovelace");
  // A young account reads better whole: hours or days since it opened, not a month of nothing.
  // Decided at first render on both sides (an account is either under 30 days old or not), so the
  // server's first paint already names the right span.
  const [range, setRange] = useState<Range>(() => (Date.now() - opened < 30 * DAY ? "All" : "1M"));
  const [width, setWidth] = useState(0);
  const [now, setNow] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNow(Date.now());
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
  // One dot per column at every width, so "One dot is …" holds wherever the field is drawn.
  const across = 1;
  const drawn = across * STEP - (STEP - DOT);
  const shown = sel ?? n - 1;
  const cur = bars[shown];
  const amount = cur?.q != null ? money(unit, cur.q) : null;
  // At rest the readout says how the balance moved over the range; a bar's own balance shows on hover.
  const rangeStart = bars[0]?.start ?? 0;
  const startQ = range === "All" || rangeStart < opened ? (points[0] ? BigInt(points[0].q) : null) : balanceAt(points, rangeStart);
  const endQ = bars[n - 1]?.q ?? null;
  // The balance now, then how it moved, in words: a sign alone reads as a negative balance.
  const now$ = endQ === null ? null : money(unit, endQ);
  const moved =
    startQ === null || endQ === null ? null : endQ === startQ ? "no change" : `${endQ > startQ ? "up" : "down"} ${money(unit, endQ > startQ ? endQ - startQ : startQ - endQ).text}`;
  // What a dot stands for: the tallest bar is ROWS dots.
  // What a dot stands for: a round step (1, 2 or 5 × 10ⁿ), the smallest that fits the tallest bar in ROWS dots.
  // A floor of 10 whole units a dot, so a just-opened account's ₳ 20 doesn't fill the field.
  const floor = 10n * 10n ** BigInt(tokenOf(unit).decimals);
  const fit = niceStep((top + BigInt(ROWS) - 1n) / BigInt(ROWS));
  const step = fit > floor ? fit : floor;
  const perDot = top > 0n ? money(unit, step) : null;

  const rects: React.ReactNode[] = [];
  bars.forEach((b, i) => {
    if (b.q === null) return;
    const filled = b.q > 0n && top > 0n ? Math.min(ROWS, Math.max(1, Math.round(Number(b.q) / Number(step)))) : 0;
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
              <div className="t-amount mt-0.5 text-[13.5px] text-ink">
                {now$ === null ? (
                  <span className="text-ink-3">—</span>
                ) : (
                  <>
                    <span className="whitespace-nowrap">{now$.text} now</span>
                    {usd(unit, endQ!.toString(), adaUsd) && <span className="ml-1.5 text-[12px] text-ink-3">{usd(unit, endQ!.toString(), adaUsd)}</span>}
                    {moved && (
                      <span className="block text-[12px] text-ink-2 sm:ml-1.5 sm:inline">
                        <span className="hidden sm:inline">· </span>
                        {moved}
                      </span>
                    )}
                  </>
                )}
              </div>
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
      <div className="mt-2 flex items-center justify-between gap-3 font-mono text-[11px] text-ink-3">
        <span className="whitespace-nowrap">{first ? axisLabel(first, now) : ""}</span>
        <span className="whitespace-nowrap">Now</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="text-[12px] leading-4 text-ink-3">
          {!now ? "\u00a0" : perDot ? `One dot is ${perDot.text}; one column, ${GRAIN_WORD[first?.grain ?? "day"]}.` : "No money in it yet."}
        </span>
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
                "h-7 min-w-[30px] rounded-[6px] px-2 font-mono text-[11px] tracking-[0.04em] transition-colors max-sm:h-10 max-sm:min-w-[40px]",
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

/** The smallest of 1, 2 or 5 × 10ⁿ base units at or above `raw`. */
function niceStep(raw: bigint): bigint {
  if (raw <= 1n) return 1n;
  let p = 1n;
  while (p * 10n <= raw) p *= 10n;
  for (const m of [1n, 2n, 5n, 10n]) if (m * p >= raw) return m * p;
  return 10n * p;
}
