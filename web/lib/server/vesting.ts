// Vesting and locks (VEST-01, VEST-05; flows/schedules.md). A schedule is read from the chain alone:
// "nobody can stop it" is the library's vesting (with a cliff, a lock maturing on the cliff beside the
// linear part), "the account can stop it" is our stream. Each schedule's page is keyed by its record's
// datum hash, which a claim never changes, so the page survives a fresh database.

import "server-only";
import { createHash } from "node:crypto";
import type { Loaded, Stream, Vesting } from "yakusoku-off-chain";
import { shortAddress } from "../address";
import { money } from "../format";
import type { Network } from "../networks";
import { type AccountView, loadProject, projectRow, type ProjectRow } from "./accounts";
import { chainNow, getChain } from "./chain";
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
  recipient: { key: string; address: string | null; label: string };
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
};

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
  const [vs, ss] = await Promise.all([loadVestings(chain.provider, loaded).catch(() => []), loadStreams(chain.provider, loaded).catch(() => [])]);
  const now = at ?? Date.now();
  const label = (key: string, address: string | null) =>
    view.payees.find((p) => p.key === key)?.label ?? view.members.find((m) => m.key === key)?.label ?? (address ? shortAddress(address) : key.slice(0, 10) + "…");
  const addressOf = (key: string) => view.payees.find((p) => p.key === key)?.address ?? null;

  const found: Found[] = [];
  // A cliff's lock (a one-second vesting) sits beside the linear part that starts where it ends.
  const locks = vs.filter((v) => v.record.endTime - v.record.startTime <= 1_000);
  const used = new Set<string>();
  for (const v of vs) {
    if (locks.includes(v)) continue;
    const unit = vestingUnit(v);
    const lock = locks.find(
      (l) => !used.has(refOf(l.utxo)) && l.record.beneficiary.hash === v.record.beneficiary.hash && l.record.endTime === v.record.startTime && vestingUnit(l) === unit,
    );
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
    const state: ScheduleView["state"] =
      now < realStart ? "scheduled" : cliff !== null && now < cliff ? "cliff" : now < end ? "releasing" : now >= v.record.recoveryTime ? "recoverable" : "released";
    found.push({
      vestings: parts,
      stream: null,
      view: {
        id: keyOf(v.utxo.output.plutusData!),
        kind: "vesting",
        stoppable: false,
        recipient: { key, address: addressOf(key), label: label(key, addressOf(key)) },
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
    found.push({
      vestings: [],
      stream: s,
      view: {
        id: keyOf(s.utxo.output.plutusData!),
        kind: "stream",
        stoppable: true,
        recipient: { key, address: s.record.recipientAddress, label: label(key, s.record.recipientAddress) },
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
      },
    });
  }
  found.sort((x, y) => x.view.end - y.view.end);
  return { loaded, view, found };
}

/** The straight line a cliff lock and its linear part share starts where the lock's accrual began. */
function cliffStart(lock: Vesting, v: Vesting): number {
  // atCliff = total × (cliff − start) / (end − start); solve for start.
  const a = lock.record.vesting[0]!.total;
  const rest = v.record.vesting[0]!.total;
  const total = a + rest;
  const cliff = lock.record.endTime;
  const end = v.record.endTime;
  if (rest <= 0n) return cliff;
  const span = Number((BigInt(end - cliff) * total) / rest);
  return Math.round(end - span);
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
  if (!(i.start < i.end)) throw Object.assign(new Error("A vesting starts before it ends."), { label: "a vesting's dates" });
  if (i.cliff !== null && !(i.cliff > i.start && i.cliff < i.end)) throw Object.assign(new Error("The cliff falls between the start and the end."), { label: "a vesting's dates" });
  if (!i.stoppable && !(i.recovery > i.end)) throw Object.assign(new Error("Recovery comes after the vesting ends."), { label: "a vesting's dates" });
}

/** A signer drafts a vesting: it goes through the payment flow, counted for its recipient. */
export async function draftVesting(network: Network, slug: string, drafter: { keyHash: string; address: string }, i: VestingInput, payerInput: PayerInput): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  return draftPaymentItem(network, slug, drafter, { signers: i.signers }, payerInput, async (loaded, view) => {
    checkDates(i);
    const { vestingPayouts, streamPayout, credentialOfAddress, assetOfUnit } = await offchain();
    if (!view.payees.some((p) => p.address === i.recipient))
      throw Object.assign(new Error("A schedule pays only the account's payees."), { label: "not a payee" });
    const credential = credentialOfAddress(i.recipient);
    const asset = assetOfUnit(i.unit);
    const amount = BigInt(i.amount);
    if (amount <= 0n) throw Object.assign(new Error("Each amount must be more than zero."), { label: "nothing to pay" });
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
      : vestingPayouts(loaded, { beneficiary: credential, amounts: [{ asset, total: amount }], start: i.start, end: i.end, recovery: i.recovery, cliff: i.cliff });
    const address = i.stoppable ? loaded.scripts.addresses.stream : loaded.scripts.addresses.vesting;
    const check = [{ address, unit: i.unit, amount: i.amount, payee: i.recipient, label: `${i.label}'s schedule` }];
    if (i.stoppable) check.push({ address, unit: "lovelace", amount: RESERVE.toString(), payee: i.recipient, label: "its fee reserve (comes back)" });
    const words = `${i.stoppable ? "Stream" : "Vest"} ${money(i.unit, amount).text} to ${i.label}`;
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
  const from = await chainNow(network);
  const ttl = Math.min(chain.horizonMs, 2 * 3_600_000);
  const { buildStreamStop } = await offchain();
  const s = r.schedule.stream;
  const built = await buildStreamStop(chain.builder, loaded, [s], picked, await payerFor(network, payerInput), from, ttl);
  const v = r.schedule.view;
  return storeItem(
    network,
    slug,
    drafter,
    {
      kind: "stop",
      detail: { schedule: id, recipient: v.recipient.label, unit: v.unit, total: v.total, until: from + ttl },
      payouts: [],
      reason: `Stop ${v.recipient.label}'s ${money(v.unit, v.total).text} stream`,
      reads: ["wallet", "control", "signers", "terms"],
      extra: [{ ref: refOf(s.utxo), address: s.utxo.output.address }],
      ask: `a stop of ${v.recipient.label}'s stream`,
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
  const from = await chainNow(network);
  const payer = await payerFor(network, payerInput);
  const { buildVestingClaims, buildStreamClaim, buildStreamMove, credentialOfAddress } = await offchain();
  const f = r.schedule;
  if (f.stream) {
    if (action === "move") {
      if (!to) throw new Error("Give the new address.");
      if (me !== f.view.recipient.key) throw new Error("Only its recipient moves a schedule.");
      return buildStreamMove(chain.builder, r.loaded, f.stream, { recipient: credentialOfAddress(to) as never, address: to }, payer);
    }
    return buildStreamClaim(chain.builder, r.loaded, f.stream, payer, from);
  }
  if (action !== "claim") throw new Error("A vesting nobody can stop is claimed only by its recipient.");
  if (me !== f.view.recipient.key) throw new Error("Only its recipient claims this vesting.");
  return buildVestingClaims(chain.builder, f.vestings, payer, from);
}
