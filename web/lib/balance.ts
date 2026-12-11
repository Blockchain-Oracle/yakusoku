// The account's balance over time (ACC-07), rebuilt from what it holds now and its history:
// walking back through each transaction's net change gives the balance after every one of them.

export type BalancePoint = { t: number; q: string };
/** Per unit, ascending: the balance from `t` until the next point. Nothing before the first point. */
export type BalanceSeries = Record<string, BalancePoint[]>;

type Amount = { unit: string; quantity: string };

export function balanceSeries(balances: Amount[], history: { time: number; delta: Amount[] }[], opened: number): BalanceSeries {
  const units = new Set([...balances.map((b) => b.unit), ...history.flatMap((h) => h.delta.map((d) => d.unit))]);
  const newestFirst = [...history].sort((a, b) => b.time - a.time);
  const out: BalanceSeries = {};
  for (const unit of units) {
    let q = BigInt(balances.find((b) => b.unit === unit)?.quantity ?? "0");
    const points: BalancePoint[] = [];
    for (const h of newestFirst) {
      points.push({ t: h.time, q: q.toString() });
      q -= BigInt(h.delta.find((d) => d.unit === unit)?.quantity ?? "0");
    }
    // Whatever was there before the oldest transaction read (none, when history reaches the opening).
    const first = Math.min(opened, newestFirst.at(-1)?.time ?? opened);
    if (q > 0n || points.length === 0) points.push({ t: first, q: (q > 0n ? q : 0n).toString() });
    out[unit] = points.reverse();
  }
  return out;
}

/** The balance at time `t`, or null before the account existed. */
export function balanceAt(points: BalancePoint[], t: number): bigint | null {
  let at: bigint | null = null;
  for (const p of points) {
    if (p.t > t) break;
    at = BigInt(p.q);
  }
  return at;
}
