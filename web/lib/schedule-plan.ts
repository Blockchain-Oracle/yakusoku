export const frequencies = ["daily", "weekly", "monthly", "final"] as const;
export type Frequency = (typeof frequencies)[number];
export function frequency(s: string): s is Frequency {
  return frequencies.some((f) => f === s);
}
export type PlanView = {
  revision: string;
  cadence: string;
  state: string;
  next: number;
  last: number | null;
  hash: string | null;
  problem: string | null;
};
export const planDelay = 60_000;
// The first run collects any accrued value. When nothing is due, the start
// or cliff is the earliest useful check. Always include the final unlock.
export function firstRun(s: { start: number; cliff: number | null; end: number }, now: number, cadence: Frequency) {
  const earliest = now + planDelay;
  return cadence === "final" ? Math.max(earliest, s.end) : Math.max(earliest, Math.min(s.end, (s.cliff ?? s.start) + planDelay));
}
// Calendar months, UTC. Clamp Jan 31 to the last day of February. A late
// worker catches up in one payment, never a burst of missed installments.
export function followingRun(now: number, end: number, cadence: Frequency) {
  if (now >= end) return null;
  if (cadence === "final") return end;
  if (cadence !== "monthly") return Math.min(end, now + 86400000 * (cadence === "daily" ? 1 : 7));
  const d = new Date(now),
    day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 2);
  d.setUTCDate(0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return Math.min(end, d.getTime());
}
