// The unlock calendar (DESIGN, Place objects: Vesting and locks): one slot per unlock step, so the
// dots count something real. A cliff is its own slot (what unlocks at once), then one slot per
// minute, hour, day, week or month to the end, by length. Claimed slots are ink, unlocked ones
// waiting to be claimed are green, the next to unlock is the accent, the rest are empty. Beside it,
// the next unlock in words: how much, and when.

import { moment, moneyShort, money } from "@/lib/format";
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
  let upTo = 0n;
  const states = slots.map((s) => {
    upTo += s.amount;
    const unlocked = s.to <= now;
    return unlocked ? (upTo <= got ? "claimed" : "open") : "locked";
  });
  const nextAt = states.indexOf("locked");
  const unlocked = states.filter((x) => x !== "locked").length;
  const next = nextAt >= 0 ? slots[nextAt]! : null;
  const tone = {
    claimed: "bg-ink",
    open: "bg-kept",
    locked: "bg-dot-empty dark:bg-ink/20",
    next: "bg-blue",
  } as const;

  return (
    <div className={className}>
      {!compact && next && (
        <p className="mb-3 text-[17px] leading-6 tracking-[-0.01em] text-ink">
          <span title={money(unit, next.amount).text}>{moneyShort(unit, next.amount).text}</span> unlocks {next.cliff ? "at the cliff, " : ""}on <span suppressHydrationWarning>{moment(next.to)}</span>
        </p>
      )}
      <div
        className={cn("flex gap-[3px]", compact ? "h-2" : "h-3")}
        role="img"
        aria-label={`${unlocked} of ${slots.length} unlocked${next ? `; next ${moneyShort(unit, next.amount).text} on ${moment(next.to)}` : ""}`}
      >
        {slots.map((s, i) => (
          <span
            key={i}
            title={`${s.cliff ? "Cliff · " : ""}${money(unit, s.amount).text} · ${moment(s.to)}`}
            className={cn("min-w-[2px] flex-1 rounded-[1.5px]", i === nextAt ? tone.next : tone[states[i] as keyof typeof tone], s.cliff && "flex-[3]")}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3">
        <span suppressHydrationWarning>
          {unlocked} of {slots.length} unlocked
          {!compact && ` · one slot per ${every}${cliff ? ", the cliff first" : ""}`}
        </span>
        <span suppressHydrationWarning>ends {moment(end)}</span>
      </div>
      {!compact && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink-3" aria-hidden>
          {(
            [
              ["claimed", "Claimed"],
              ["open", "Claimable"],
              ["next", "Next"],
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
