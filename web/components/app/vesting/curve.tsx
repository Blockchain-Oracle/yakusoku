// The unlock curve (VEST-05): nothing until the cliff, the cliff's share at once, then a straight line
// to the end. A dot marks now and the part already unlocked is filled. Drawn the same in the New
// vesting sheet's review and on the schedule's page.

import { day, moment } from "@/lib/format";

export function VestCurve({
  start,
  cliff,
  end,
  now,
  atCliff,
  height = 120,
  label,
}: {
  start: number;
  cliff: number | null;
  end: number;
  now: number;
  /** The share (0–1) that unlocks at the cliff. */
  atCliff: number;
  height?: number;
  label: string;
}) {
  const W = 600;
  const H = height;
  const pad = 6;
  const span = Math.max(1, end - start);
  const x = (t: number) => pad + ((Math.min(Math.max(t, start), end) - start) / span) * (W - 2 * pad);
  const y = (share: number) => H - pad - share * (H - 2 * pad);
  const shareAt = (t: number) => {
    if (t < start) return 0;
    if (cliff !== null && t < cliff) return 0;
    if (t >= end) return 1;
    const from = cliff ?? start;
    return atCliff + (1 - atCliff) * ((t - from) / Math.max(1, end - from));
  };
  const pts: [number, number][] = cliff !== null ? [[start, 0], [cliff, 0], [cliff, atCliff], [end, 1]] : [[start, 0], [end, 1]];
  const line = pts.map(([t, s], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(s).toFixed(1)}`).join(" ");
  const nowShare = shareAt(now);
  // The filled part: the curve up to now, closed along the bottom.
  const upto = pts.filter(([t]) => t <= now).map(([t, s]) => [t, s] as [number, number]);
  const fill =
    now > start
      ? [...upto, [Math.min(now, end), nowShare] as [number, number]]
          .map(([t, s], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(s).toFixed(1)}`)
          .join(" ") + ` L${x(Math.min(now, end)).toFixed(1)},${y(0)} L${x(start).toFixed(1)},${y(0)} Z`
      : null;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label} preserveAspectRatio="none">
        <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="stroke-hairline" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {fill && <path d={fill} className="fill-blue-tint" />}
        <path d={line} fill="none" className="stroke-ink" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {now >= start && now <= end && <circle cx={x(now)} cy={y(nowShare)} r={4} className="fill-blue" />}
      </svg>
      <figcaption className="mt-2 flex justify-between gap-3 font-mono text-[11px] text-ink-3">
        <span>Starts {day(start)}</span>
        {cliff !== null && <span className="text-center">Cliff {moment(cliff)}</span>}
        <span className="text-right">Ends {day(end)}</span>
      </figcaption>
    </figure>
  );
}
