// The unlock calendar (DESIGN, Place objects: Vesting and locks): one slot per unlock step, so the
// dots count something real. A cliff is its own slot (what unlocks at once), then one slot per
// minute, hour, day, week or month to the end, by length. Claimed slots are ink, unlocked ones
// waiting to be claimed are green, the one unlocking now fills by the second over the accent, the
// rest are empty. Above it, the next unlock in words (the cliff, or the rate of the straight line)
// with a live countdown.

import { moment, moneyShort, money } from "@/lib/format";
import { Left } from "../live-time";
import { cn } from "@/lib/utils";

const MIN = 60_000;
const STEPS: [number, string][] = [
  [MIN, "minute"],
  [5 * MIN, "5 minutes"],
  [15 * MIN, "15 minutes"],
  [60 * MIN, "hour"],
  [6 * 60 * MIN, "6 hours"],
  [24 * 60 * MIN, "day"],
  [7 * 24 * 60 * MIN, "week"],
  [30 * 24 * 60 * MIN, "month"],
  [91 * 24 * 60 * MIN, "quarter"],
];

export type Slot = { from: number; to: number; amount: bigint; cliff: boolean };

/** The slots: the cliff's lump, then even steps of the straight line to the end. */
export function unlockSlots(start: number, cliff: number | null, end: number, total: bigint, atCliff: bigint, max = 36): { slots: Slot[]; every: string } {
  const lineFrom = cliff ?? start;
  const span = Math.max(1, end - lineFrom);
  const room = cliff ? max - 1 : max;
  const [step, every] = STEPS.find(([ms]) => Math.ceil(span / ms) <= room) ?? STEPS[STEPS.length - 1]!;
  const n = Math.max(1, Math.ceil(span / step));
  const rest = total - atCliff;
  const slots: Slot[] = cliff ? [{ from: start, to: cliff, amount: atCliff, cliff: true }] : [];
  // Each step's share of the line, the last taking the rounding so the slots add up to the total.
  let given = 0n;
  // A lock is all cliff: one date, everything at once.
  for (let i = 0; i < (end > lineFrom ? n : 0); i++) {
    const to = i === n - 1 ? end : lineFrom + (i + 1) * step;
    const upTo = i === n - 1 ? rest : (rest * BigInt(Math.min(to, end) - lineFrom)) / BigInt(span);
    slots.push({
      from: lineFrom + i * step,
      to: Math.min(to, end),
      amount: upTo - given,
      cliff: false,
    });
    given = upTo;
  }
  return { slots, every };
}

/** "a minute", "an hour", "every 5 minutes": how often a slot unlocks. */
function per(every: string) {
  if (/^\d/.test(every)) return `every ${every}`;
  return every === "hour" ? "an hour" : `a ${every}`;
}

export function UnlockCalendar({
  start,
  cliff,
  end,
  atCliff,
  total,
  unit,
  claimed,
  now,
  compact,
  className,
}: {
  start: number;
  cliff: number | null;
  end: number;
  atCliff: string | null;
  total: string;
  unit: string;
  claimed: string;
  now: number;
  /** In a list card or a read-back: the bar and one line under it. */
  compact?: boolean;
  className?: string;
}) {
  const { slots, every } = unlockSlots(start, cliff, end, BigInt(total), BigInt(atCliff ?? "0"), compact ? 36 : 48);
  const got = BigInt(claimed);
  // Each slot: unlocked whole (claimed or claimable), unlocking now (the straight line fills it by the
  // second, so it is drawn part-filled and the slots agree with the figures), or locked.
  let before = 0n;
  const states = slots.map((s) => {
    const from = before;
    before += s.amount;
    if (s.to <= now) return { k: before <= got ? ("claimed" as const) : ("open" as const), fill: 1 };
    if (!s.cliff && s.from <= now) {
      const fill = (now - s.from) / Math.max(1, s.to - s.from);
      const done = from + (s.amount * BigInt(Math.floor(fill * 1000))) / 1000n;
      return { k: "now" as const, fill, claimedFill: done <= got };
    }
    return { k: "locked" as const, fill: 0 };
  });
  const nextAt = states.findIndex((x) => x.k !== "claimed" && x.k !== "open");
  const unlocked = states.filter((x) => x.k === "claimed" || x.k === "open").length;
  const next = nextAt >= 0 ? slots[nextAt]! : null;
  const line = slots.find((s) => !s.cliff);
  const lineStarted = !!line && now >= line.from;
  const tone = {
    claimed: "bg-ink",
    open: "bg-kept",
    locked: "bg-dot-empty dark:bg-ink/20",
    next: "bg-blue",
  } as const;
  const one = slots.length === 1;

  return (
    <div className={className}>
      {!compact && next && (
        <p className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[17px] leading-6 tracking-[-0.01em] text-ink">
          {next.cliff ? (
            <span>
              <span title={money(unit, next.amount).text}>{moneyShort(unit, next.amount).text}</span> unlocks {one ? "" : "at the cliff, "}on{" "}
              <span suppressHydrationWarning className="whitespace-nowrap">
                {moment(next.to)}
              </span>
            </span>
          ) : !lineStarted ? (
            <span>
              Starts unlocking on{" "}
              <span suppressHydrationWarning className="whitespace-nowrap">
                {moment(next.from)}
              </span>
            </span>
          ) : (
            <span>
              <span title={money(unit, line!.amount).text}>{moneyShort(unit, line!.amount).text}</span> {per(every)} until{" "}
              <span suppressHydrationWarning className="whitespace-nowrap">
                {moment(end)}
              </span>
            </span>
          )}
          <span className="font-mono text-[12px] text-ink-2">
            {next.cliff || !lineStarted ? "in " : "all in "}
            <Left to={next.cliff ? next.to : !lineStarted ? next.from : end} done="now" />
          </span>
        </p>
      )}
      <div
        className={cn("flex gap-[3px]", compact ? "h-2" : "h-3")}
        role="img"
        aria-label={`${unlocked} of ${slots.length} unlocked${next ? `; next ${moneyShort(unit, next.amount).text} on ${moment(next.to)}` : ""}`}
      >
        {slots.map((s, i) => {
          const st = states[i]!;
          return (
            <span
              key={i}
              title={`${s.cliff ? "Cliff · " : ""}${money(unit, s.amount).text} · ${moment(s.to)}`}
              className={cn(
                "relative min-w-[2px] overflow-hidden rounded-[1.5px]",
                // A lock on its own is one date: one slot of a slot's width, not a full bar.
                one ? "w-6 flex-none" : s.cliff ? "flex-[3]" : "flex-1",
                st.k === "now" || i === nextAt ? tone.next : tone[st.k as "claimed" | "open" | "locked"],
              )}
            >
              {st.k === "now" && <span className={cn("absolute inset-y-0 left-0", st.claimedFill ? tone.claimed : tone.open)} style={{ width: `${Math.round(st.fill * 100)}%` }} />}
            </span>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3">
        <span suppressHydrationWarning>
          {one ? (unlocked ? "unlocked" : "all at once") : `${unlocked} of ${slots.length}`}
          {!compact && !one && ` · a slot ${per(every)}`}
        </span>
        <span suppressHydrationWarning>
          {one ? "unlocks" : "ends"} {moment(end)}
        </span>
      </div>
      {!compact && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3" aria-hidden>
          {(
            [
              ["claimed", "Claimed"],
              ["open", "Claimable"],
              ["next", "Unlocking next"],
              ["locked", "Locked"],
            ] as const
          ).map(([k, l]) => (
            <li key={k} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-[1.5px]", tone[k])} />
              {l}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
