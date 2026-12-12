// Vesting and locks (VEST-01, VEST-05; flows/schedules.md). A schedule is read from the chain alone:
// "nobody can stop it" is the library's vesting (with a cliff, a lock maturing on the cliff beside the
// linear part), "the account can stop it" is our stream. Each schedule's page is keyed by its record's
// datum hash, which a claim never changes, so the page survives a fresh database.

import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { operations } from "../db/schema";
import type { Loaded, Stream, Vesting } from "yakusoku-off-chain";
import { decodeAddress, shortAddress } from "../address";
import { money, possessive } from "../format";
import type { Network } from "../networks";
import { type AccountView, loadProject, projectRow, type ProjectRow } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { draftPaymentItem, type PaymentRow, type Refusal, storeItem } from "./payments";
import { asItem } from "./changes";

const keyOf = (cbor: string) => createHash("sha256").update(cbor).digest("hex").slice(0, 16);
const refOf = (u: { input: { txHash: string; outputIndex: number } }) => `${u.input.txHash}#${u.input.outputIndex}`;
const RESERVE = 2_000_000n;

export type ScheduleView = {
  id: string;
  kind: "vesting" | "stream";
  stoppable: boolean;
  /** named: a payee or member gave it a name; otherwise label is its short address. */
  recipient: { key: string; address: string | null; label: string; named: boolean };
  unit: string;
  total: string;
  /** What has vested by now, what was claimed, what can be claimed now, what is still locked. */
  vested: string;
  claimed: string;
  claimable: string;
  start: number;
  cliff: number | null;
  /** The amount that unlocks at the cliff. */
  atCliff: string | null;
  end: number;
  recovery: number | null;
  state: "scheduled" | "cliff" | "releasing" | "released" | "recoverable";
  /** The outputs that hold it now. */
  refs: string[];
  /** The next moment something unlocks, for the countdown. */
  next: number | null;
  /** The stream reserve pays the recipient on completion or returns to the account on a stop. */
  reserve: string | null;
  /**
   * A stop drafted now: it pays the recipient what will have vested by the latest moment it can land
   * (its window's end), so the split is fixed then, not at signing. Null for one nobody can stop.
   */
  stopNow: { by: number; toRecipient: string; home: string } | null;
};

/** How long a stop's signers have to sign it: the split is what has vested by the end of it. */
export const stopWindow = (horizonMs: number) => Math.min(horizonMs, 2 * 3_600_000);

type Found = { view: ScheduleView; vestings: Vesting[]; stream: Stream | null };

function vestingUnit(v: Vesting) {
  const a = v.record.vesting[0]!;
  return a.policyId === "" ? "lovelace" : a.policyId + a.assetName;
}

/** Every schedule of the account still holding something, as one list. */
export async function schedulesOf(row: ProjectRow, at?: number): Promise<{ loaded: Loaded; view: AccountView; found: Found[] }> {
  const network = row.network as Network;
  const { loaded, view } = await loadProject(row);
  const chain = await getChain(network);
  const { loadVestings, loadStreams, vestedAt, earned, valueOf, unitOf } = await offchain();
  const [vs, ss] = await Promise.all([loadVestings(chain.provider, loaded), loadStreams(chain.provider, loaded)]);
  const now = at ?? Date.now();
  const label = (key: string, address: string | null) =>
    view.payees.find((p) => p.key === key)?.label ?? view.members.find((m) => m.key === key)?.label ?? (address ? shortAddress(address) : key.slice(0, 10) + "…");
  const named = (key: string) => Boolean(view.payees.find((p) => p.key === key)?.label ?? view.members.find((m) => m.key === key)?.label);
  const addressOf = (key: string) => view.payees.find((p) => p.key === key)?.address ?? null;

  const found: Found[] = [];
  // A cliff's lock (a one-second vesting) sits beside the linear part that starts where it ends.
  const locks = vs.filter((v) => v.record.endTime - v.record.startTime <= 1_000);
  const used = new Set<string>();
  for (const v of vs) {
    if (locks.includes(v)) continue;
    const unit = vestingUnit(v);
    const lock = locks.find((l) => !used.has(refOf(l.utxo)) && l.record.beneficiary.hash === v.record.beneficiary.hash && l.record.endTime === v.record.startTime && vestingUnit(l) === unit);
    if (lock) used.add(refOf(lock.utxo));
    const parts = lock ? [lock, v] : [v];
    const total = parts.reduce((s, p) => s + p.record.vesting[0]!.total, 0n);
    const vested = parts.reduce((s, p) => s + (vestedAt(p, now).get(unit) ?? 0n), 0n);
    const held = parts.reduce((s, p) => s + (valueOf(p.utxo).get(unit) ?? 0n), 0n);
    // An ada vesting's output holds exactly what is left; a token's carries its own minimum ada too.
    const claimed = total - held;
    const claimable = vested - claimed > 0n ? vested - claimed : 0n;
    const realStart = lock ? cliffStart(lock, v) : v.record.startTime;
    const cliff = lock ? lock.record.endTime : null;
    const end = v.record.endTime;
    const key = v.record.beneficiary.hash;
    const state: ScheduleView["state"] = now < realStart ? "scheduled" : cliff !== null && now < cliff ? "cliff" : now < end ? "releasing" : now >= v.record.recoveryTime ? "recoverable" : "released";
    found.push({
      vestings: parts,
      stream: null,
      view: {
        id: keyOf(v.utxo.output.plutusData!),
        kind: "vesting",
        stoppable: false,
        recipient: {
          key,
          address: addressOf(key),
          label: label(key, addressOf(key)), named: named(key),
        },
        unit,
        total: total.toString(),
        vested: vested.toString(),
        claimed: claimed.toString(),
        claimable: claimable.toString(),
        // The schedule's own start: where its straight line begins (the cliff lock's accrual counts from it).
        start: realStart,
        cliff,
        atCliff: lock ? lock.record.vesting[0]!.total.toString() : null,
        end,
        recovery: v.record.recoveryTime,
        state,
        refs: parts.map((p) => refOf(p.utxo)),
        next: state === "scheduled" ? realStart : state === "cliff" ? cliff : state === "releasing" ? now + 60_000 : null,
        reserve: null,
        stopNow: null,
      },
    });
  }
  // A lock on its own (all at once on one date) has no linear part beside it: it is a schedule too.
  for (const l of locks) {
    if (used.has(refOf(l.utxo))) continue;
    const unit = vestingUnit(l);
    const total = l.record.vesting[0]!.total;
    const held = valueOf(l.utxo).get(unit) ?? 0n;
    const vested = vestedAt(l, now).get(unit) ?? 0n;
    const key = l.record.beneficiary.hash;
    const at = l.record.endTime;
    const state: ScheduleView["state"] = now < at ? "cliff" : now >= l.record.recoveryTime ? "recoverable" : "released";
    found.push({
      vestings: [l],
      stream: null,
      view: {
        id: keyOf(l.utxo.output.plutusData!),
        kind: "vesting",
        stoppable: false,
        recipient: {
          key,
          address: addressOf(key),
          label: label(key, addressOf(key)), named: named(key),
        },
        unit,
        total: total.toString(),
        vested: vested.toString(),
        claimed: (total - held).toString(),
        claimable: (vested - (total - held) > 0n ? vested - (total - held) : 0n).toString(),
        start: l.record.startTime,
        cliff: at,
        atCliff: total.toString(),
        end: at,
        recovery: l.record.recoveryTime,
        state,
        refs: [refOf(l.utxo)],
        next: now < at ? at : null,
        reserve: null,
        stopNow: null,
      },
    });
  }
  for (const s of ss) {
    const a = s.record.assets[0]!;
    const unit = unitOf(a.asset);
    const held = (valueOf(s.utxo).get(unit) ?? 0n) - (unit === "lovelace" ? s.record.reserve : 0n);
    const vested = earned(a.total, s.record.start, s.record.end, s.record.cliff, now);
    const claimed = a.total - held;
    const claimable = vested - claimed > 0n ? vested - claimed : 0n;
    const key = s.record.recipient.hash;
    const cliff = s.record.cliff > s.record.start ? s.record.cliff : null;
    const state: ScheduleView["state"] = now < s.record.start ? "scheduled" : cliff !== null && now < cliff ? "cliff" : now < s.record.end ? "releasing" : "released";
    const by = now + stopWindow(chain.horizonMs);
    const owed = earned(a.total, s.record.start, s.record.end, s.record.cliff, by) - claimed;
    const toRecipient = owed < 0n ? 0n : owed > held ? held : owed;
    found.push({
      vestings: [],
      stream: s,
      view: {
        id: keyOf(s.utxo.output.plutusData!),
        kind: "stream",
        stoppable: true,
        recipient: {
          key,
          address: s.record.recipientAddress,
          label: label(key, s.record.recipientAddress), named: named(key),
        },
        unit,
        total: a.total.toString(),
        vested: vested.toString(),
        claimed: claimed.toString(),
        claimable: claimable.toString(),
        start: s.record.start,
        cliff,
        atCliff: cliff ? ((a.total * BigInt(cliff - s.record.start)) / BigInt(s.record.end - s.record.start)).toString() : null,
        end: s.record.end,
        recovery: null,
        state,
        refs: [refOf(s.utxo)],
        next: state === "scheduled" ? s.record.start : state === "cliff" ? cliff : state === "releasing" ? now + 60_000 : null,
        reserve: s.record.reserve.toString(),
        // What comes home is the rest and, for ada, the fee reserve with it: the drafted stop's own split.
        stopNow: { by, toRecipient: toRecipient.toString(), home: (held - toRecipient + (unit === "lovelace" ? s.record.reserve : 0n)).toString() },
      },
    });
  }
  found.sort((x, y) => x.view.end - y.view.end);
  return { loaded, view, found };
}

/** The straight line a cliff lock and its linear part share starts where the lock's accrual began. */
function cliffStart(lock: Vesting, v: Vesting): number {
  return lineStart(lock.record.vesting[0]!.total, v.record.vesting[0]!.total, lock.record.endTime, v.record.endTime);
}

/** What a vesting item locks, read from its outputs' own data (the bytes its signers sign), not from the draft. */
export type ScheduleTerms = {
  stoppable: boolean;
  unit: string;
  total: string;
  start: number;
  cliff: number | null;
  atCliff: string | null;
  end: number;
  recovery: number | null;
  /** ADA held with the stream until completion or a stop. */
  reserve: string | null;
  recipientKey: string;
};

/** The schedule a vesting item made, by its page id: the stream's datum, or the straight line's beside a cliff lock (a claim puts the same datum back, so the id holds). */
export async function scheduleIdOfTx(loaded: Loaded, txCbor: string): Promise<string | null> {
  const { readTx } = await import("../tx-read");
  const { vestingOf } = await offchain();
  const outs = readTx(txCbor).outputs;
  const stream = outs.find((o) => o.address === loaded.scripts.addresses.stream && o.inlineDatum);
  if (stream) return keyOf(stream.inlineDatum!);
  const vs = outs.filter((o) => o.address === loaded.scripts.addresses.vesting && o.inlineDatum);
  if (!vs.length) return null;
  const line = vs.length > 1 ? vs.find((o) => { const v = vestingOf(o.inlineDatum!); return v.endTime - v.startTime > 1_000; }) : vs[0];
  return line ? keyOf(line.inlineDatum!) : null;
}

export async function termsOfTx(loaded: Loaded, txCbor: string): Promise<ScheduleTerms | null> {
  const { readTx } = await import("../tx-read");
  const tx = readTx(txCbor);
  const { vestingOf, streamOf, unitOf } = await offchain();
  const atStream = tx.outputs.find((o) => o.address === loaded.scripts.addresses.stream && o.inlineDatum);
  if (atStream) {
    const r = streamOf(atStream.inlineDatum!, loaded.scripts.settings.networkId);
    const a = r.assets[0]!;
    const cliff = r.cliff > r.start ? r.cliff : null;
    return {
      stoppable: true,
      unit: unitOf(a.asset),
      total: a.total.toString(),
      start: r.start,
      cliff,
      atCliff: cliff ? ((a.total * BigInt(cliff - r.start)) / BigInt(r.end - r.start)).toString() : null,
      end: r.end,
      recovery: null,
      reserve: r.reserve.toString(),
      recipientKey: r.recipient.hash,
    };
  }
  const vs = tx.outputs.filter((o) => o.address === loaded.scripts.addresses.vesting && o.inlineDatum).map((o) => vestingOf(o.inlineDatum!));
  if (!vs.length) return null;
  const lock = vs.length > 1 ? vs.find((v) => v.endTime - v.startTime <= 1_000) : undefined;
  const lin = vs.find((v) => v !== lock)!;
  const a = lin.vesting[0]!;
  const unit = a.policyId === "" ? "lovelace" : a.policyId + a.assetName;
  const atCliff = lock ? lock.vesting[0]!.total : null;
  return {
    stoppable: false,
    unit,
    total: (a.total + (atCliff ?? 0n)).toString(),
    start: lock ? lineStart(atCliff!, a.total, lock.endTime, lin.endTime) : lin.startTime,
    cliff: lock ? lock.endTime : null,
    atCliff: atCliff?.toString() ?? null,
    end: lin.endTime,
    recovery: lin.recoveryTime,
    reserve: null,
    recipientKey: lin.beneficiary.hash,
  };
}

/** Where the straight line a cliff's lock and its linear part share begins: atCliff = total × (cliff − start) / (end − start). */
function lineStart(atCliff: bigint, rest: bigint, cliff: number, end: number) {
  if (rest <= 0n) return cliff;
  return Math.round(end - Number((BigInt(end - cliff) * (atCliff + rest)) / rest));
}

export async function scheduleById(network: Network, slug: string, id: string) {
  const row = await projectRow(network, slug);
  if (!row) return null;
  const all = await schedulesOf(row);
  const f = all.found.find((x) => x.view.id === id) ?? null;
  return f ? { ...all, schedule: f } : { ...all, schedule: null };
}

export type VestingInput = {
  recipient: string;
  label: string;
  unit: string;
  amount: string;
  start: number;
  cliff: number | null;
  end: number;
  recovery: number;
  stoppable: boolean;
  signers: string[];
  reason: string;
};

function checkDates(i: VestingInput) {
  if (!(i.start < i.end))
    throw Object.assign(new Error("A vesting starts before it ends."), {
      label: "a vesting's dates",
    });
  if (i.cliff !== null && !(i.cliff > i.start && i.cliff < i.end)) throw Object.assign(new Error("The cliff falls between the start and the end."), { label: "a vesting's dates" });
  if (!i.stoppable && !(i.recovery > i.end))
    throw Object.assign(new Error("Recovery comes after the vesting ends."), {
      label: "a vesting's dates",
    });
}

/** A signer drafts a vesting: it goes through the payment flow, counted for its recipient. */
export async function draftVesting(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  i: VestingInput,
  payerInput: PayerInput,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  return draftPaymentItem(network, slug, drafter, { signers: i.signers }, payerInput, async (loaded, view) => {
    checkDates(i);
    const { vestingPayouts, streamPayout, credentialOfAddress, assetOfUnit } = await offchain();
    if (!view.payees.some((p) => p.address === i.recipient)) throw Object.assign(new Error("A schedule pays only the account's payees."), { label: "not a payee" });
    const credential = credentialOfAddress(i.recipient);
    const asset = assetOfUnit(i.unit);
    const amount = BigInt(i.amount);
    if (amount <= 0n)
      throw Object.assign(new Error("Each amount must be more than zero."), {
        label: "nothing to pay",
      });
    const payouts = i.stoppable
      ? [
          streamPayout(loaded, {
            recipient: credential,
            recipientAddress: i.recipient,
            assets: [{ asset, total: amount }],
            start: i.start,
            end: i.end,
            cliff: i.cliff ?? i.start,
            reserve: RESERVE,
          }),
        ]
      : vestingPayouts(loaded, {
          beneficiary: credential,
          amounts: [{ asset, total: amount }],
          start: i.start,
          end: i.end,
          recovery: i.recovery,
          cliff: i.cliff,
        });
    const address = i.stoppable ? loaded.scripts.addresses.stream : loaded.scripts.addresses.vesting;
    const check = [
      {
        address,
        unit: i.unit,
        amount: i.amount,
        payee: i.recipient,
        label: `Vesting for ${i.label}`,
      },
    ];
    if (i.stoppable)
      check.push({
        address,
        unit: "lovelace",
        amount: RESERVE.toString(),
        payee: i.recipient,
        label: "Stream reserve",
      });
    const words = `Vest ${money(i.unit, amount).text} to ${i.label}`;
    return {
      payouts,
      check,
      spec: {
        kind: "vesting",
        detail: { ...i, signers: undefined },
        reason: i.reason || words,
        ask: `a vesting to ${i.label}`,
      },
    };
  });
}

/** The signers stop a stoppable schedule: the earned part to its recipient, the rest home. */
export async function draftStop(network: Network, slug: string, drafter: { keyHash: string; address: string }, id: string, signers: string[], payerInput: PayerInput): Promise<PaymentRow> {
  const r = await scheduleById(network, slug, id);
  if (!r?.schedule?.stream) throw new Error("Only a schedule the account can stop is stopped.");
  const { loaded, view } = r;
  if (!loaded.signers.members.includes(drafter.keyHash)) throw new Error("Only the account's signers stop a schedule.");
  const picked = [...new Set([drafter.keyHash, ...signers])].filter((k) => loaded.signers.members.includes(k)).slice(0, loaded.signers.threshold);
  if (picked.length < loaded.signers.threshold) throw new Error(`Pick ${loaded.signers.threshold} signers, yourself among them.`);
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const ttl = stopWindow(chain.horizonMs);
  const { buildStreamStop } = await offchain();
  const s = r.schedule.stream;
  const built = await buildStreamStop(chain.builder, loaded, [s], picked, await payerFor(network, payerInput), from, ttl);
  const v = r.schedule.view;
  // The split, from the built bytes: the recipient's output (none when nothing has vested), and the
  // rest of what the schedule holds (its reserve too) comes home. The drafter's wallet pays the fee.
  const { readTx } = await import("../tx-read");
  const outs = readTx((built as unknown as { tx: string }).tx).outputs;
  const to = s.record.recipientAddress;
  const unitIn = (o: (typeof outs)[number]) => (v.unit === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === v.unit)?.quantity ?? 0n));
  const toRecipient = outs.filter((o) => o.address === to).reduce((x, o) => x + unitIn(o), 0n);
  const heldNow =
    v.unit === "lovelace"
      ? s.utxo.output.amount.reduce((x, a) => x + (a.unit === "lovelace" ? BigInt(a.quantity) : 0n), 0n)
      : BigInt(s.utxo.output.amount.find((a) => a.unit === v.unit)?.quantity ?? "0");
  const home = heldNow - toRecipient;
  const drafterName = view.members.find((m) => m.key === drafter.keyHash)?.label ?? "the drafter";
  return storeItem(
    network,
    slug,
    drafter,
    {
      kind: "stop",
      detail: {
        schedule: id,
        recipient: v.recipient.label,
        recipientAddress: to,
        unit: v.unit,
        total: v.total,
        until: from + ttl,
        toRecipient: toRecipient.toString(),
        home: home.toString(),
        feeBy: drafterName,
      },
      payouts: [],
      // A recipient with no name is an address: "the ₳ 300 vesting to addr…", never "addr…'s".
      reason: v.recipient.named ? `Stop ${possessive(v.recipient.label)} ${money(v.unit, v.total).text} vesting` : `Stop the ${money(v.unit, v.total).text} vesting to ${v.recipient.label}`,
      reads: ["wallet", "control", "signers", "terms"],
      extra: [{ ref: refOf(s.utxo), address: s.utxo.output.address }],
      ask: v.recipient.named ? `a stop of ${possessive(v.recipient.label)} vesting` : `a stop of the vesting to ${v.recipient.label}`,
    },
    asItem(built as never, from + ttl),
    loaded,
    view,
  );
}

/** One-signature actions on a schedule: claim (the recipient), push (anyone, streams), move (the recipient, streams). */
export async function buildScheduleTx(network: Network, slug: string, id: string, action: "claim" | "push" | "move", payerInput: PayerInput, me: string | null, to?: string) {
  const r = await scheduleById(network, slug, id);
  if (!r?.schedule) throw new Error("This schedule holds nothing now.");
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const payer = await payerFor(network, payerInput);
  const { buildVestingClaims, buildStreamClaim, buildStreamMove, credentialOfAddress } = await offchain();
  const f = r.schedule;
  if (f.stream) {
    if (action === "move") {
      if (!to) throw new Error("Give the new address.");
      if (me !== f.view.recipient.key) throw new Error("Only its recipient moves a schedule.");
      return buildStreamMove(chain.builder, r.loaded, f.stream, { recipient: credentialOfAddress(to) as never, address: to }, payer);
    }
    return withRelease(await buildStreamClaim(chain.builder, r.loaded, f.stream, payer, from), f, action);
  }
  if (action !== "claim") throw new Error("A vesting nobody can stop is claimed only by its recipient.");
  if (me !== f.view.recipient.key) throw new Error("Only its recipient claims this vesting.");
  return withRelease(await buildVestingClaims(chain.builder, f.vestings, payer, from), f, action);
}

export type ScheduleEffect = {
  area: "schedule";
  schedule: string;
  recipient: string;
  unit: string;
  released: string;
  adaReleased: string;
  destination: string;
  // Only populated when the output cannot include the signer's own change.
  receivedAda?: string;
  streamTopUp?: string;
  action: "claim" | "push";
};

// Recover the exact release from the inputs consumed and change left in the contract.
// A cliff and a linear vesting can unlock in different transactions.
async function withRelease<T extends { tx: string }>(built:T, f:Found, action:"claim"|"push") {
  const {readTx} = await import("../tx-read");
  const body = readTx(built.tx);
  const unit = f.view.unit;
  const parts = f.stream ? [f.stream.utxo] : f.vestings.map(v => v.utxo);
  const spent = parts.filter(u => body.inputs.some(i => i.txHash === u.input.txHash && i.index === u.input.outputIndex));
  const amount = spent.reduce((sum, u) => sum + BigInt(u.output.amount.find(a => a.unit === unit)?.quantity ?? "0"), 0n);
  const continuation = body.outputs.filter(o => spent.some(u => u.output.address === o.address));
  const retained = continuation.reduce((sum, o) => sum + (unit === "lovelace" ? o.value.lovelace : o.value.assets.find(a => a.unit === unit)?.quantity ?? 0n), 0n);
  if (amount <= retained) throw new Error("This transaction releases nothing from the schedule. Refresh it before claiming.");
  const adaReleased = spent.reduce((sum,u) => sum + BigInt(u.output.amount.find(a => a.unit === "lovelace")?.quantity ?? 0), 0n)
    - continuation.reduce((sum,o) => sum + o.value.lovelace, 0n);
  const payouts = body.outputs.filter(o => {
    const address = decodeAddress(o.address);
    return address?.keyPayment && address.paymentHash === f.view.recipient.key;
  });
  const target = payouts.find(o => (!f.stream || (o.address === f.stream.record.recipientAddress && o.inlineDatum !== null)) &&
    (unit === "lovelace" || o.value.assets.some(a => a.unit === unit && a.quantity > 0n)));
  if (!target) throw new Error("No payout to the recipient was found. Refresh this schedule and check the wallet.");
  const effect: ScheduleEffect = {
    area: "schedule", schedule: f.view.id, recipient: f.view.recipient.key, action,
    unit, released: String(amount - retained), adaReleased: String(adaReleased), destination: target.address,
    streamTopUp: f.stream && target.value.lovelace > adaReleased ? String(target.value.lovelace - adaReleased) : undefined,
    receivedAda: spent.length === body.inputs.length ? String(payouts.reduce((total,o) => total + o.value.lovelace, 0n)) : undefined,
  };
  return { ...built, effect };
}

// ---- how a schedule ended ---------------------------------------------------------------------------

type Amount = { unit: string; quantity: string };
type TxUtxos = {
  inputs: { address: string; amount: Amount[]; inline_datum?: string | null }[];
  outputs: {
    address: string;
    amount: Amount[];
    inline_datum?: string | null;
  }[];
};
export type ScheduleEnd = {
  tx: string;
  at: number;
  /**
   * "claimed": the last of it went to its recipient; "home": it came back to the account (recovered after
   * its date); "moved": its recipient moved it to a new wallet, and it goes on there as `next`.
   */
  how: "claimed" | "home" | "moved";
  /** A moved one's page now (its datum names the new wallet, so its id is new). */
  next?: string;
  /** Who got it (the recipient's address), and what went where, ada left out unless it is the schedule's own asset. */
  to: string | null;
  toRecipient: Amount[];
  home: Amount[];
  receivedAda?: string;
};

const ends = ((globalThis as unknown as { __ykVerifiedScheduleEnd?: Map<string, ScheduleEnd> }).__ykVerifiedScheduleEnd ??= new Map());
const froms = ((globalThis as unknown as { __ykFroms?: Map<string, string | null> }).__ykFroms ??= new Map());

/**
 * The schedule a moved one came from: a move spends the old schedule and puts the same terms back under the
 * new wallet, so the new one has no item of its own and its name lives on the one it was moved from.
 * Null for a schedule an item made (its first output came from the account's wallet, not the script).
 */
export async function movedFrom(row: ProjectRow, id: string): Promise<string | null> {
  const key = `${row.network}/${row.slug}/${id}`;
  if (froms.has(key)) return froms.get(key)!;
  const { loaded } = await loadProject(row);
  const chain = await getChain(row.network as Network);
  const script = loaded.scripts.addresses.stream;
  const listed = (await chain.provider.get(`addresses/${script}/transactions?order=desc&count=25`).catch(() => [])) as { tx_hash: string }[];
  for (const t of Array.isArray(listed) ? listed : []) {
    const u = (await chain.provider.get(`txs/${t.tx_hash}/utxos`).catch(() => null)) as TxUtxos | null;
    if (!u?.outputs?.some((o) => o.address === script && o.inline_datum && keyOf(o.inline_datum) === id)) continue;
    const ins = u.inputs.filter((i) => i.address === script && i.inline_datum);
    // A part claim puts the same schedule back: look further back for the transaction that first made it.
    if (ins.some((i) => keyOf(i.inline_datum!) === id)) continue;
    const prev = ins[0] ? keyOf(ins[0].inline_datum!) : null;
    froms.set(key, prev);
    return prev;
  }
  return null;
}

/**
 * The transaction that spent a schedule for the last time, read from its script's own history: a claim
 * never touches the account's wallet, so Activity can't say who emptied it. Ended is final, so it is kept.
 */
export async function scheduleEnd(row: ProjectRow, id: string): Promise<ScheduleEnd | null> {
  const network = row.network as Network;
  const key = `${network}/${row.slug}/${id}`;
  const hit = ends.get(key);
  if (hit) return hit;
  const { loaded, view } = await loadProject(row);
  const chain = await getChain(network);
  const wallet = view.addresses.wallet;
  // A busy contract can have many unrelated transactions after a release. Look up
  // the confirmed hash first, then verify its consumed datum and outputs on chain.
  const recorded = await (async (): Promise<ScheduleEnd | null> => {
    const { db } = await getDb();
    const [op] = await db.select({hash: operations.hash, effect: operations.effect}).from(operations)
      .where(and(eq(operations.network, network), eq(operations.project, row.slug), eq(operations.kind, "schedule"),
        eq(operations.state, "confirmed"), sql`${operations.effect}->>'schedule' = ${id}`))
      .orderBy(desc(operations.confirmedAt)).limit(1);
    const release = op?.effect as ScheduleEffect | undefined;
    if (!op || !release || release.area !== "schedule") return null;
    const [u,t] = await Promise.all([
      chain.provider.get(`txs/${op.hash}/utxos`) as Promise<TxUtxos>,
      chain.provider.get(`txs/${op.hash}`) as Promise<{block_time?:number}>
    ]);
    const here = (o:TxUtxos["inputs"][number]) =>
      (o.address === loaded.scripts.addresses.vesting || o.address === loaded.scripts.addresses.stream)
      && o.inline_datum && keyOf(o.inline_datum) === id;
    if (!t?.block_time || !u?.inputs?.some(here) || u.outputs.some(here)) return null;
    const dest = u.outputs.find(o => {
      const addr = decodeAddress(o.address);
      return addr?.keyPayment && addr.paymentHash === release.recipient &&
        o.amount.some(a => a.unit === release.unit && BigInt(a.quantity) > 0n);
    });
    if (!dest) return null;
    const allFromSchedule = u.inputs.every(i => i.address === loaded.scripts.addresses.vesting || i.address === loaded.scripts.addresses.stream);
    return {
      tx: op.hash, at: t.block_time * 1000, how: "claimed", to: dest.address, home: [],
      toRecipient: [{unit: release.unit, quantity: release.released}],
      receivedAda: allFromSchedule && u.outputs.length === 1 ? dest.amount.find(a => a.unit === "lovelace")?.quantity : undefined,
    };
  })().catch(() => null);
  if (recorded) {
    ends.set(key, recorded);
    return recorded;
  }
  for (const script of [loaded.scripts.addresses.vesting, loaded.scripts.addresses.stream]) {
    const listed = (await chain.provider.get(`addresses/${script}/transactions?order=desc&count=25`).catch(() => [])) as { tx_hash: string; block_time: number }[];
    if (!Array.isArray(listed)) continue;
    for (const t of listed) {
      const u = (await chain.provider.get(`txs/${t.tx_hash}/utxos`).catch(() => null)) as TxUtxos | null;
      if (!u?.inputs) continue;
      const spent = u.inputs.filter((i) => i.address === script && i.inline_datum && keyOf(i.inline_datum) === id);
      if (spent.length === 0) continue;
      // A claim that leaves some behind puts the same schedule back; the last one doesn't.
      if (u.outputs.some((o) => o.address === script && o.inline_datum && keyOf(o.inline_datum) === id)) return null;
      // A move puts it back under a new recipient: the same terms, a new datum, so a new id.
      const onward = script === loaded.scripts.addresses.stream ? u.outputs.find((o) => o.address === script && o.inline_datum && keyOf(o.inline_datum) !== id) : undefined;
      if (onward) {
        const { streamOf } = await offchain();
        let to: string | null = null;
        try {
          to = streamOf(onward.inline_datum!, loaded.scripts.settings.networkId).recipientAddress;
        } catch {}
        const moved: ScheduleEnd = { tx: t.tx_hash, at: t.block_time * 1000, how: "moved", to, next: keyOf(onward.inline_datum!), toRecipient: [], home: [] };
        ends.set(key, moved);
        return moved;
      }
      const heldUnits = new Set(spent.flatMap((i) => i.amount.map((a) => a.unit)));
      const sum = (outs: TxUtxos["outputs"]) => {
        const m = new Map<string, bigint>();
        for (const o of outs) for (const a of o.amount) if (heldUnits.has(a.unit)) m.set(a.unit, (m.get(a.unit) ?? 0n) + BigInt(a.quantity));
        return [...m].map(([unit, q]) => ({ unit, quantity: q.toString() }));
      };
      const toWallet = u.outputs.filter((o) => o.address === wallet);
      const others = u.outputs.filter((o) => o.address !== wallet && o.address !== script);
      // The schedule's own asset (a token if it holds one), and who got the most of it: the recipient on
      // a claim, the account on a recovery.
      const main = [...heldUnits].find((x) => x !== "lovelace") ?? "lovelace";
      const of = (outs: TxUtxos["outputs"]) => outs.reduce((n, o) => n + BigInt(o.amount.find((a) => a.unit === main)?.quantity ?? "0"), 0n);
      const byAddress = new Map<string, bigint>();
      for (const o of others) byAddress.set(o.address, (byAddress.get(o.address) ?? 0n) + of([o]));
      const [to, toQ] = [...byAddress].sort((a, b) => (b[1] > a[1] ? 1 : -1))[0] ?? [null, 0n];
      const how = of(toWallet) > toQ ? "home" : "claimed";
      const end: ScheduleEnd = {
        tx: t.tx_hash,
        at: t.block_time * 1000,
        how,
        to: how === "claimed" ? to : null,
        // What left the script less what came home: the claimer's own change shares their address.
        toRecipient:
          how === "claimed" && to
            ? [
                {
                  unit: main,
                  quantity: (spent.reduce((n, i) => n + BigInt(i.amount.find((a) => a.unit === main)?.quantity ?? "0"), 0n) - of(toWallet)).toString(),
                },
              ]
            : [],
        home: sum(toWallet),
        receivedAda: how === "claimed" && to && spent.length === u.inputs.length
          ? sum(others.filter(o => o.address === to)).find(a => a.unit === "lovelace")?.quantity : undefined,
      };
      ends.set(key, end);
      return end;
    }
  }
  return null;
}

/** A claim that left some behind: what it took out of the schedule, when, and its transaction. */
export type LastClaim = { tx: string; at: number; unit: string; quantity: string };
const claims = ((globalThis as unknown as { __ykClaims?: Map<string, LastClaim | null> }).__ykClaims ??= new Map());

/**
 * The schedule's latest claim, read from the chain: the transaction that made its current output.
 * When that transaction spent the schedule (not the account's wallet), it was a claim, and what it
 * took is what the script held before less what it holds now. Cached by hash: a hash never changes.
 */
export async function lastClaimOf(row: ProjectRow, view: ScheduleView): Promise<LastClaim | null> {
  const network = row.network as Network;
  const { loaded } = await loadProject(row);
  const chain = await getChain(network);
  const scripts = new Set([loaded.scripts.addresses.vesting, loaded.scripts.addresses.stream]);
  const { streamOf } = await offchain();
  // A partial claim leaves the stream reserve in place.
  const reserveOf = (x: { address: string; inline_datum?: string | null }) =>
    view.unit === "lovelace" && x.address === loaded.scripts.addresses.stream && x.inline_datum
      ? (() => {
          try {
            return streamOf(x.inline_datum!, loaded.scripts.settings.networkId).reserve;
          } catch {
            return 0n;
          }
        })()
      : 0n;
  const of = (xs: { address: string; amount: Amount[]; inline_datum?: string | null }[]) =>
    xs.filter((x) => scripts.has(x.address)).reduce((n, x) => n + BigInt(x.amount.find((a) => a.unit === view.unit)?.quantity ?? "0") - reserveOf(x), 0n);
  let best: LastClaim | null = null;
  for (const hash of new Set(view.refs.map((r) => r.split("#")[0]!))) {
    let hit = claims.get(hash);
    if (hit === undefined) {
      const u = (await chain.provider.get(`txs/${hash}/utxos`).catch(() => null)) as TxUtxos | null;
      if (!u?.inputs) continue;
      const took = of(u.inputs) - of(u.outputs);
      const t = took > 0n ? ((await chain.provider.get(`txs/${hash}`).catch(() => null)) as { block_time?: number } | null) : null;
      hit = took > 0n && t?.block_time ? { tx: hash, at: t.block_time * 1000, unit: view.unit, quantity: took.toString() } : null;
      // Keep only a final answer: a claim that just landed may not have its block time indexed yet, and
      // caching that miss would hide the claim for good.
      if (hit || took <= 0n) claims.set(hash, hit);
    }
    if (hit && (!best || hit.at > best.at)) best = hit;
  }
  return best;
}
