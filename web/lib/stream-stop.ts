import { quantity, ref, streamTag, type Point, type Coin } from "./schedule-path";

export type StopSelection = { id: string; input: string };
export type StopLine = {
  schedule: string;
  recipient: string;
  recipientAddress: string;
  unit: string;
  total: string;
  until: number;
  toRecipient: string;
  home: string;
  homeAda: string;
  topUp: string;
  earned: string;
  output?: number;
};
export const stopLines = (detail: unknown): StopLine[] => {
  const d = detail as { stops?: StopLine[]; schedule?: string } | null;
  return Array.isArray(d?.stops) ? d.stops : d?.schedule ? [d as StopLine] : [];
};
type Origin = { point: Point; unit: string; due: bigint; reserve: bigint; address: string };
export type Split = { home: Coin[]; target?: Point; earned: bigint; topUp: bigint; paid: bigint };

const ada = "lovelace";
const check = (yes: unknown) => {
  if (!yes) throw new Error("The stop does not match every stream, payout and treasury return. Refresh the schedules before signing.");
};

// A single wallet output receives all returns. Match each payment by its original
// input tag, even when two streams share a recipient. The drafter funds minimums.
export function splitStops(origins: Origin[], outputs: Point[], wallet: Point) {
  const after = outputs.filter((o) => o.address === wallet.address);
  check(origins.length && after.length === 1 && new Set(origins.map((o) => ref(o.point))).size === origins.length);
  const expected = new Map(wallet.amount.map((a) => [a.unit, BigInt(a.quantity)]));
  const result = new Map<string, Split>();
  for (const { point: p, unit, due, reserve, address } of origins) {
    check(p.amount.every((a) => a.unit === ada || a.unit === unit) && reserve >= 0n && due >= 0n);
    const tagged = outputs.filter((o) => o.address === address && streamTag(o.inline_datum, p.tx_hash, p.output_index));
    check(tagged.length === (due > 0n ? 1 : 0));
    const target = tagged[0];
    const paid = target ? quantity(target, unit) : 0n;
    const topUp = (target ? quantity(target, ada) : 0n) - (unit === ada ? due : 0n);
    check(topUp >= 0n && (unit === ada || paid === due) && (!target || target.amount.every((a) => a.unit === ada || a.unit === unit)));
    const home: Coin[] = [];
    check(quantity(p, unit) >= due && quantity(p, ada) - (unit === ada ? due : 0n) >= reserve);
    for (const a of p.amount) {
      const q = BigInt(a.quantity) - (a.unit === unit ? due : 0n);
      check(q >= 0n);
      if (q > 0n) home.push({ unit: a.unit, quantity: String(q) });
      expected.set(a.unit, (expected.get(a.unit) ?? 0n) + q);
    }
    result.set(ref(p), { home, target, earned: due, topUp, paid });
  }
  for (const unit of new Set([...expected.keys(), ...after[0].amount.map((a) => a.unit)]))
    check(quantity(after[0], unit) === (expected.get(unit) ?? 0n));
  return result;
}
