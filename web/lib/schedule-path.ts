// A page is identified by the original output, even after a claim or a change
// of recipient. The datum alone describes terms shared by many agreements.
import { decode } from "cbor-x";
import { hex } from "@scure/base";

// Plutus constructor 0 (CBOR tag 121) uniquely identifies the spent stream.
// An unrelated inline datum or ordinary wallet change is not a payout.
export function streamTag(datum: string | null | undefined, hash: string, index: number): boolean {
  if (!datum) return false;
  try {
    const tagged = decode(hex.decode(datum));
    const pair = tagged?.value;
    return (
      tagged?.tag === 121 &&
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair[0] instanceof Uint8Array &&
      hex.encode(pair[0]) === hash &&
      (pair[1] === index || pair[1] === BigInt(index))
    );
  } catch {
    return false;
  }
}

export type Coin = { unit: string; quantity: string };
export type Point = {
  tx_hash: string;
  output_index: number;
  address: string;
  inline_datum?: string | null;
  amount: Coin[];
  reference?: boolean;
  collateral?: boolean;
  consumed_by_tx?: string | null;
};
export type Transfer = { hash: string; inputs: Point[]; outputs: Point[] };
export const ref = (x: Point) => x.tx_hash + "#" + x.output_index;
export const idOf = (x: Point) => x.tx_hash + "-" + x.output_index;
export const schedulePattern = /^[a-f0-9]{64}-(0|[1-9]\d{0,4})$/;
export const quantity = (p: Point, unit: string) => BigInt(p.amount.find((a) => a.unit === unit)?.quantity ?? 0);
export function total(points: Point[], unit: string) {
  return points.reduce((sum, p) => sum + quantity(p, unit), 0n);
}

function unique<T>(list: T[]) {
  if (list.length > 1) throw new Error("More than one agreement matches this output. Check the original transaction.");
  return list[0];
}

// The stream validator allows one continuing stream. Vesting may consume
// multiple parts in one transaction, each continuing with its original datum.
export function relative(point: Point, choices: Point[], stream: boolean) {
  return unique(choices.filter((o) => o.address === point.address && o.inline_datum && (stream || o.inline_datum === point.inline_datum)));
}
export async function ancestry(current: Point, stream: boolean, read: (hash: string) => Promise<Transfer>) {
  const steps: Point[] = [];
  const visited = new Set<string>();
  let point = current;
  for (;;) {
    if (visited.has(ref(point))) throw new Error("The agreement’s history could not be verified.");
    visited.add(ref(point));
    const tx = await read(point.tx_hash);
    const output = tx.outputs.find((o) => ref(o) === ref(point));
    if (!output?.inline_datum || output.address !== point.address || output.inline_datum !== point.inline_datum)
      throw new Error("The funding output could not be verified.");
    steps.push(output);
    const prev = relative(point, tx.inputs, stream);
    if (!prev) return { root: output, funding: tx, steps: steps.reverse() };
    if (!prev.tx_hash || !Number.isInteger(prev.output_index) || relative(prev, tx.outputs, stream) !== output)
      throw new Error("The preceding schedule could not be verified.");
    point = prev;
  }
}

// A split cliff can lose its first part before the linear part has finished.
// Both parts must originate together and identify the same beneficiary,
// asset, locker and recovery boundary. Never group arbitrary lookalike locks.
export type Part = { unit: string; owner: string; locker: string; start: number; end: number; recovery: number };
export function pairAtFunding(root: Point, tx: Transfer, decode: (p: Point) => Part | null, wallet: string) {
  const single = { primary: root, parts: [root] };
  if (!tx.inputs.some((i) => i.address === wallet)) return single;
  const parts = tx.outputs.filter((o) => o.address === root.address && o.inline_datum);
  if (parts.length !== 2) return single;
  const [a, b] = parts.map((p) => ({ p, d: decode(p) })).sort((a, b) => (a.d?.end ?? 0) - (b.d?.end ?? 0));
  const lock = a.d,
    line = b.d;
  if (
    !lock ||
    !line ||
    lock.end - lock.start !== 1000 ||
    line.start !== lock.end ||
    lock.owner !== line.owner ||
    lock.locker !== line.locker ||
    lock.unit !== line.unit ||
    lock.recovery !== line.recovery
  )
    return single;
  return { primary: b.p, parts: [a.p, b.p] };
}

// Each claimed, returned or moved output must consume a particular outstanding
// reference. If unrelated agreements share a spend, do not attribute the whole
// payment or wallet change to one of them.
export function advance(open: Point[], tx: Transfer, stream: boolean) {
  const inputs = new Set(tx.inputs.map(ref));
  const spent = open.filter((p) => inputs.has(ref(p)));
  if (!spent.length) return null;
  const others = open.filter((p) => !inputs.has(ref(p)));
  const next = spent.flatMap((p) => {
    const cont = relative(p, tx.outputs, stream);
    if (!cont) return [];
    const input = relative(cont, tx.inputs, stream);
    if (!input || ref(input) !== ref(p)) throw new Error("Ambiguous schedule continuation.");
    return [cont];
  });
  const mixed = tx.inputs.some((i) => i.address === spent[0].address && !spent.some((p) => ref(p) === ref(i)));
  return { spent, next, open: [...others, ...next], mixed };
}

// The account input is spent on a return. Only the increase belongs to this
// agreement. An existing account balance is never part of the receipt.
export function returned(tx: Transfer, wallet: string, spent: Point[]) {
  const ins = tx.inputs.filter((p) => p.address === wallet);
  const outs = tx.outputs.filter((p) => p.address === wallet);
  if (!ins.length || !outs.length) return [];
  const units = new Set(spent.flatMap((p) => p.amount.map((a) => a.unit)));
  return [...units].flatMap((unit) => {
    const gain = total(outs, unit) - total(ins, unit);
    if (gain > total(spent, unit)) throw new Error("The account return cannot be attributed to this agreement.");
    return gain > 0n ? [{ unit, quantity: String(gain) }] : [];
  });
}
