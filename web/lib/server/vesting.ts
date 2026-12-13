// Vesting and locks (VEST-01, VEST-05; flows/schedules.md). A schedule is read from the chain alone:
// "nobody can stop it" is the library's vesting (with a cliff, a lock maturing on the cliff beside the
// linear part), "the account can stop it" is our stream. Follow each original output by reference.

import "server-only";
import { cliffLabel, planStart, validShare } from "../cliff";
import { signedMetadata } from "../payment-evidence";
import { legacyId, scheduleLedger, type ScheduleEnd } from "./schedule-ledger";
import { splitStops, stopLines, type StopSelection } from "../stream-stop";
import { streamTag, schedulePattern, type Point } from "../schedule-path";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { operations } from "../db/schema";
import type { Loaded, Stream, Vesting } from "yakusoku-off-chain";
import { addressProblem, decodeAddress, shortAddress } from "../address";
import { money, possessive } from "../format";
import type { Network } from "../networks";
import { type AccountView, loadProject, projectRow, type ProjectRow } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { offchain, offchainServer } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { draftPaymentItem, listPayments, type PaymentRow, type Refusal, storeItem } from "./payments";
import { asItem } from "./changes";

const refOf = (u: { input: { txHash: string; outputIndex: number } }) => `${u.input.txHash}#${u.input.outputIndex}`;
const RESERVE = 2_000_000n;

export type ScheduleView = {
  id: string;
  legacyIds: string[];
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
  /** The calendar has reached an unlock but the latest indexed block has not. */
  waitingForBlock?: boolean;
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

function singleAssetValue(value: Map<string, bigint>, unit: string) {
  if (unit !== "lovelace" && !/^[0-9a-f]{56}(?:[0-9a-f]{2}){0,32}$/.test(unit)) throw new Error("Unknown asset unit.");
  if ([...value.keys()].some((key) => key !== "lovelace" && key !== unit)) throw new Error("An additional asset is held in this output.");
  const balance = value.get(unit) ?? 0n;
  if (balance <= 0n) throw new Error("Missing scheduled balance.");
  return balance;
}

/** skipped counts live outputs whose terms or history we cannot safely display. */
export async function schedulesOf(
  row: ProjectRow,
  at?: number,
  fresh = false,
): Promise<{ loaded: Loaded; view: AccountView; found: Found[]; skipped: number; asOf: number }> {
  const network = row.network as Network;
  const { loaded, view } = await loadProject(row, { fresh });
  const chain = await getChain(network);
  const { loadVestings, loadStreams, vestedAt, earned, valueOf, unitOf, vestingClaimFloor } = await offchain();
  const [vs, ss] = await Promise.all([loadVestings(chain.provider, loaded), loadStreams(chain.provider, loaded)]);
  // buildFrom uses the last indexed block to open a claim's validity interval.
  // Use the same clock for live balances. An explicit snapshot stays deterministic.
  const now = at ?? (vs.length || ss.length ? await chainNow(network) : Date.now());
  const wallClock = at ?? Date.now();
  const label = (key: string, address: string | null) =>
    view.payees.find((p) => p.key === key)?.label ??
    view.members.find((m) => m.key === key)?.label ??
    (address ? shortAddress(address) : key.slice(0, 10) + "…");
  const named = (key: string) => Boolean(view.payees.find((p) => p.key === key)?.label ?? view.members.find((m) => m.key === key)?.label);
  const addressOf = (key: string) => view.payees.find((p) => p.key === key)?.address ?? null;

  const found: Found[] = [];
  let skipped = 0;
  let protocol: ReturnType<typeof chain.builder.chain> | undefined;
  const ledger = await scheduleLedger(network, row.slug, loaded);
  const identify = (v: Vesting | Stream) =>
    ledger.origin({
      tx_hash: v.utxo.input.txHash,
      output_index: v.utxo.input.outputIndex,
      address: v.utxo.output.address,
      inline_datum: v.utxo.output.plutusData,
      amount: v.utxo.output.amount,
    });
  const groups = new Map<string, { identity: Awaited<ReturnType<typeof identify>>; parts: Vesting[] }>();
  for (const v of vs) {
    if (v.record.vesting.length !== 1) {
      skipped++;
      continue;
    }
    const identity = await identify(v).catch(() => null);
    if (!identity) {
      skipped++;
      continue;
    }
    const group = groups.get(identity.id) ?? { identity, parts: [] };
    group.parts.push(v);
    groups.set(identity.id, group);
  }
  async function addVesting({ identity, parts }: { identity: Awaited<ReturnType<typeof identify>>; parts: Vesting[] }) {
    const { id, legacyIds } = identity;
    const v = ledger.vestingOf(identity.primary);
    const lock = identity.parts.length === 2 ? ledger.vestingOf(identity.parts[0]) : null;
    const unit = vestingUnit(parts[0]);
    const timed = !lock && v.endTime - v.startTime <= 1000;
    const original = [...(lock ? [lock] : []), v];
    if (
      original.some(
        (r) =>
          r.vesting.length !== 1 ||
          r.vesting[0].total <= 0n ||
          ![r.startTime, r.endTime, r.recoveryTime].every(Number.isSafeInteger) ||
          !(r.startTime < r.endTime && r.endTime < r.recoveryTime),
      )
    )
      throw new Error("Invalid vesting terms.");
    const total = original.reduce((s, r) => s + r.vesting[0].total, 0n);
    const vested = original.reduce((s, record) => s + (vestedAt({ record, utxo: parts[0].utxo }, now).get(unit) ?? 0n), 0n);
    // Each surviving leg has its own continuing output. A completed cliff can
    // release everything even when the linear remainder is at its minimum.
    let claimed = total,
      claimable = 0n;
    for (const part of parts) {
      const principal = part.record.vesting[0].total;
      const balance = singleAssetValue(valueOf(part.utxo), unit);
      if (balance > principal && unit !== "lovelace") throw new Error("Unexpected token balance.");
      // Older locks could have extra minimum ADA attached at funding.
      const outstanding = balance < principal ? balance : principal;
      claimed -= outstanding;
      const due = (vestedAt(part, now).get(unit) ?? 0n) - (principal - outstanding);
      if (due <= 0n) continue;
      const floor =
        unit === "lovelace" && now < part.record.endTime
          ? vestingClaimFloor(part, now, (await (protocol ??= chain.builder.chain())).params)
          : 0n;
      const available = balance > floor ? balance - floor : 0n;
      claimable += due < available ? due : available;
    }
    if (claimed < 0n) throw new Error("Unexpected vesting balance.");
    const realStart = lock
      ? await recordedStart(identity.primary.tx_hash, lock.vesting[0].total, v.vesting[0].total, lock.endTime, v.endTime)
      : v.startTime;
    const cliff = lock?.endTime ?? (timed ? v.endTime : null);
    const end = v.endTime;
    const pendingUnlock = [cliff ?? realStart + 1, end].find((t) => now < t && t <= wallClock);
    const waitingForBlock = claimable === 0n && pendingUnlock !== undefined;
    const key = v.beneficiary.hash;
    const returnsHome=v.beneficiary.kind==="script"&&key===loaded.scripts.scripts.home.hash;
    const state: ScheduleView["state"] =
      !timed && now < realStart
        ? "scheduled"
        : cliff !== null && now < cliff
          ? "cliff"
          : now < end
            ? "releasing"
            : now >= v.recoveryTime
              ? "recoverable"
              : "released";
    found.push({
      vestings: parts,
      stream: null,
      view: {
        id,
        legacyIds,
        kind: "vesting",
        stoppable: false,
        recipient: {
          key,
          address: addressOf(key),
          label: returnsHome?view.name+" treasury":label(key, addressOf(key)),
          named: returnsHome||named(key),
        },
        unit,
        total: total.toString(),
        vested: vested.toString(),
        claimed: claimed.toString(),
        claimable: claimable.toString(),
        waitingForBlock,
        // The schedule's own start: where its straight line begins (the cliff lock's accrual counts from it).
        start: realStart,
        cliff,
        atCliff: lock ? lock.vesting[0].total.toString() : timed ? total.toString() : null,
        end,
        recovery: v.recoveryTime,
        state,
        refs: parts.map((p) => refOf(p.utxo)),
        next: waitingForBlock ? pendingUnlock! : state === "scheduled" ? realStart : state === "cliff" ? cliff : state === "releasing" ? now + 60_000 : null,
        reserve: null,
        stopNow: null,
      },
    });
  }
  async function recordedStart(hash: string, locked: bigint, rest: bigint, cliff: number, end: number) {
    const entries = (await chain.provider.get("txs/" + hash + "/metadata")) as { label: string | number; json_metadata: unknown }[];
    if (!Array.isArray(entries)) throw new Error("Could not verify the vesting plan.");
    const plans = entries.filter((row) => Number(row.label) === cliffLabel);
    if (!plans.length) return lineStart(locked, rest, cliff, end);
    const start = planStart(plans[0].json_metadata, locked, rest, cliff, end);
    if (plans.length !== 1 || start === null) throw new Error("The plan and funding outputs disagree.");
    return start;
  }
  for (const group of groups.values()) {
    try {
      await addVesting(group);
    } catch {
      skipped += group.parts.length;
    }
  }
  async function addStream(s: Stream) {
    const { assets, start, cliff: unlock, end, reserve } = s.record;
    if (
      assets.length !== 1 ||
      assets[0].total <= 0n ||
      reserve < 0n ||
      ![start, unlock, end].every(Number.isSafeInteger) ||
      !(start < end && start <= unlock && unlock <= end)
    )
      throw new Error("Invalid stream terms.");
    const { id, legacyIds } = await identify(s);
    const a = s.record.assets[0]!;
    const unit = unitOf(a.asset);
    const value = valueOf(s.utxo);
    const held = singleAssetValue(value, unit) - (unit === "lovelace" ? s.record.reserve : 0n);
    if (held < 0n || held > a.total || (value.get("lovelace") ?? 0n) < reserve) throw new Error("Invalid stream balance.");
    const vested = earned(a.total, s.record.start, s.record.end, s.record.cliff, now);
    const claimed = a.total - held;
    const claimable = vested - claimed > 0n ? vested - claimed : 0n;
    const key = s.record.recipient.hash;
    const cliff = s.record.cliff > s.record.start ? s.record.cliff : null;
    const state: ScheduleView["state"] =
      now < s.record.start ? "scheduled" : cliff !== null && now < cliff ? "cliff" : now < s.record.end ? "releasing" : "released";
    const by = now + stopWindow(chain.horizonMs);
    const owed = earned(a.total, s.record.start, s.record.end, s.record.cliff, by) - claimed;
    const toRecipient = owed < 0n ? 0n : owed > held ? held : owed;
    found.push({
      vestings: [],
      stream: s,
      view: {
        id,
        legacyIds,
        kind: "stream",
        stoppable: true,
        recipient: {
          key,
          address: s.record.recipientAddress,
          label: label(key, s.record.recipientAddress),
          named: named(key),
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
        stopNow: {
          by,
          toRecipient: toRecipient.toString(),
          home: (held - toRecipient + (unit === "lovelace" ? s.record.reserve : 0n)).toString(),
        },
      },
    });
  }
  for (const stream of ss) {
    try {
      await addStream(stream);
    } catch {
      skipped++;
    }
  }
  found.sort((x, y) => x.view.end - y.view.end);
  return { loaded, view, found, skipped, asOf: now };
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

/** These bytes can be read from an approval before the chain index has caught up. */
async function fundingOutput(loaded: Loaded, txCbor: string) {
  const { readTx } = await import("../tx-read");
  const outs = readTx(txCbor).outputs;
  const stream = outs.find((o) => o.address === loaded.scripts.addresses.stream && o.inlineDatum);
  if (stream) return stream;
  const vs = outs.filter((o) => o.address === loaded.scripts.addresses.vesting && o.inlineDatum);
  if (vs.length < 2) return vs[0];
  const { vestingOf } = await offchain();
  return vs.find((o) => vestingOf(o.inlineDatum!).endTime === Math.max(...vs.map((v) => vestingOf(v.inlineDatum!).endTime)));
}
export async function legacyScheduleIdOfTx(loaded: Loaded, txCbor: string) {
  const o = await fundingOutput(loaded, txCbor);
  return o?.inlineDatum ? legacyId(o.inlineDatum) : null;
}
export async function scheduleIdOfTx(loaded: Loaded, txCbor: string) {
  const o = await fundingOutput(loaded, txCbor);
  if (!o) return null;
  return (await offchainServer()).resolveTxHash(txCbor) + "-" + o.index;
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
  const vs = tx.outputs
    .filter((o) => o.address === loaded.scripts.addresses.vesting && o.inlineDatum)
    .map((o) => vestingOf(o.inlineDatum!));
  if (!vs.length) return null;
  const lock = vs.length > 1 ? vs.find((v) => v.endTime - v.startTime <= 1_000) : undefined;
  const lin = vs.find((v) => v !== lock)!;
  const a = lin.vesting[0]!;
  const unit = a.policyId === "" ? "lovelace" : a.policyId + a.assetName;
  const atCliff = lock ? lock.vesting[0]!.total : null;
  const plan = lock ? signedMetadata(txCbor, cliffLabel) : null;
  const start = plan == null ? null : planStart(plan, atCliff!, a.total, lock!.endTime, lin.endTime);
  if (plan != null && start === null) return null;
  return {
    stoppable: false,
    unit,
    total: (a.total + (atCliff ?? 0n)).toString(),
    start: lock ? (start ?? lineStart(atCliff!, a.total, lock.endTime, lin.endTime)) : lin.startTime,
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

export function fundsSchedule(p: { kind: string; detail: unknown }) {
  return p.kind==="pool"||p.kind === "vesting" || (p.kind === "release" && (p.detail as { vested?: boolean })?.vested === true);
}

export async function scheduleById(network: Network, slug: string, id: string) {
  const row = await projectRow(network, slug);
  if (!row) return null;
  const all = await schedulesOf(row);
  const matches = new Set<string>();
  if (schedulePattern.test(id)) matches.add(id);
  else if (/^[a-f0-9]{16}$/.test(id)) {
    for (const item of all.found) if (item.view.legacyIds.includes(id)) matches.add(item.view.id);
    for (const p of await listPayments(network, slug)) {
      if (!fundsSchedule(p) || p.state !== "confirmed" || !p.tx) continue;
      if ((await legacyScheduleIdOfTx(all.loaded, p.tx)) !== id) continue;
      const canonical = await scheduleIdOfTx(all.loaded, p.tx);
      if (canonical) matches.add(canonical);
    }
    if (!matches.size) {
      // Older links made after a change of recipient can name an already
      // spent continuation, rather than the original funding transaction.
      const ledger = await scheduleLedger(network, slug, all.loaded);
      for (const choice of await ledger.resolveLegacy(id)) matches.add(choice);
    }
  }
  const canonical = matches.size === 1 ? [...matches][0] : null;
  return { ...all, canonical, choices: [...matches], schedule: all.found.find((x) => x.view.id === canonical) ?? null };
}

export type VestingInput = {
  scheduleBatch?: { id: string; index: number; count: number };
  recipient: string;
  label: string;
  unit: string;
  amount: string;
  start: number;
  cliff: number | null;
  cliffBps?: number;
  end: number;
  recovery: number;
  stoppable: boolean;
  signers: string[];
  reason: string;
};

function checkDates(i: VestingInput) {
  const dates = [i.start, i.end, ...(i.cliff === null ? [] : [i.cliff]), ...(i.stoppable ? [] : [i.recovery])];
  if (!dates.every((date) => Number.isSafeInteger(date) && date > 0 && date <= 253402300799999))
    throw new Error("Choose valid schedule dates.");
  if (!validShare(i)) throw new Error("Choose a first unlock between 0.01% and 99.99% on a schedule nobody can stop.");
  if (!(i.start < i.end))
    throw Object.assign(new Error("A vesting starts before it ends."), {
      label: "a vesting's dates",
    });
  if (i.cliff !== null && !(i.cliff > i.start && i.cliff < i.end))
    throw Object.assign(new Error("The cliff falls between the start and the end."), { label: "a vesting's dates" });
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
  contract?: FormData,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  return draftPaymentItem(network, slug, drafter, { signers: i.signers }, payerInput, async (loaded, view) => {
    checkDates(i);
    const { takes } = await offchain();
    if (!takes(loaded, i.unit))
      throw new Error("This account cannot take the asset back. Add it to the deposit list before funding a schedule.");
    const { vestingPayouts, vestingPlanPart, streamPayout, credentialOfAddress, assetOfUnit, scheduleOutputMinimum } = await offchain();
    if (!view.payees.some((p) => p.address === i.recipient))
      throw Object.assign(new Error("A schedule pays only the account's payees."), { label: "not a payee" });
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
          cliffBps: i.cliffBps,
        });
    // buildPayment would otherwise raise an undersized output above the
    // approved amount. A split cliff needs enough ADA in each leg separately.
    if (i.unit === "lovelace") {
      const { params } = await (await getChain(network)).builder.chain();
      for (const [index, payout] of payouts.entries()) {
        const minimum = scheduleOutputMinimum(payout, params);
        if (payout.assets.lovelace >= minimum) continue;
        const leg = payouts.length === 1 ? "This schedule" : index === 0 ? "The cliff payment" : "The amount after the cliff";
        const fix =
          payouts.length === 1
            ? "Increase the amount."
            : i.cliffBps === undefined
              ? "Change the amount or the cliff date."
              : "Change the amount or the first unlock percentage.";
        throw Object.assign(new Error(`${leg} needs at least ${money("lovelace", minimum).text}. ${fix}`), { label: "minimum ADA" });
      }
    }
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
    const document = contract ? await (await import("./work-requests")).privateContract(contract, i.recipient) : undefined;
    const parts = i.cliffBps === undefined ? [] : [vestingPlanPart(i.start, i.cliffBps)];
    if (document) parts.push((await offchain()).paymentEvidencePart({kind: "file", sha256: document.fingerprint}));
    const words = `Vest ${money(i.unit, amount).text} to ${i.label}`;
    return {
      payouts,
      parts,
      check,
      spec: {
        kind: "vesting",
        document,
        detail: { ...i, signers: undefined, contractId: document?.id, contract: document?.fingerprint },
        reason: i.reason || words,
        ask: `a vesting to ${i.label}`,
      },
    };
  });
}

export async function checkPendingSchedule(network: Network, slug: string, id: string) {
  const { db } = await getDb();
  const [pending] = await db
    .select({ hash: operations.hash })
    .from(operations)
    .where(
      and(
        eq(operations.network, network),
        eq(operations.project, slug),
        eq(operations.kind, "schedule"),
        eq(operations.state, "pending"),
        sql`${operations.effect}->>'schedule' = ${id}`,
      ),
    )
    .limit(1);
  if (pending) throw new Error("A transaction on this schedule is awaiting confirmation. Check " + pending.hash + " before trying again.");
}

/** The signers stop a stoppable schedule: the earned part to its recipient, the rest home. */
export async function draftStop(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  selection: string | StopSelection[],
  signers: string[],
  payerInput: PayerInput,
): Promise<PaymentRow> {
  const chosen = typeof selection === "string" ? [{ id: selection, input: null }] : selection;
  if (
    !Array.isArray(chosen) ||
    !chosen.length ||
    chosen.some((x) => !x || !schedulePattern.test(x.id) || (typeof selection !== "string" && typeof x.input !== "string")) ||
    new Set(chosen.map((x) => x.id)).size !== chosen.length
  )
    throw Error("Select each current stream once.");
  const row = await projectRow(network, slug);
  if (!row) throw Error("Open the current account before stopping pay.");
  const { loaded, view, found } = await schedulesOf(row, undefined, true);
  if (!loaded.signers.members.includes(drafter.keyHash) || view.paused || view.closed || view.mode === "community")
    throw new Error("Only active account signers can stop continuous pay.");
  const items = chosen.map(({ id, input }) => {
    const item = found.find((x) => x.view.id === id);
    if (!item?.stream || (input !== null && input !== refOf(item.stream.utxo)))
      throw Error("A selected stream changed or ended. Reload and review the current recipients and amounts.");
    return { stream: item.stream, view: item.view };
  });
  const busy = (await listPayments(network, slug)).find(
    (p) =>
      p.kind === "stop" &&
      ["collecting", "ready", "sending"].includes(p.state) &&
      stopLines(p.detail).some((l) => chosen.some((x) => x.id === l.schedule)),
  );
  if (busy)
    throw Error("A selected stream already has a stop awaiting approval or confirmation. Open Stop " + busy.number + " in Vesting.");
  for (const x of chosen) await checkPendingSchedule(network, slug, x.id);
  const picked = [...new Set([drafter.keyHash, ...signers])]
    .filter((k) => loaded.signers.members.includes(k))
    .slice(0, loaded.signers.threshold);
  if (picked.length < loaded.signers.threshold) throw new Error(`Pick ${loaded.signers.threshold} signers, yourself among them.`);
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const ttl = stopWindow(chain.horizonMs);
  const { buildStreamStop, dueAt } = await offchain();
  const built = await buildStreamStop(
    chain.builder,
    loaded,
    items.map((x) => x.stream),
    picked,
    await payerFor(network, payerInput),
    from,
    ttl,
  );
  const { readTx } = await import("../tx-read");
  const { inputs, outputs: outs, validUntil } = readTx(built.tx);
  if (validUntil === null || !loaded.wallet) throw new Error("The stop has no signing deadline or treasury.");
  const until = chain.builder.timeAt(validUntil);
  const asPoint = (u: Stream["utxo"]): Point => {
    if (!inputs.some((i) => i.txHash === u.input.txHash && i.index === u.input.outputIndex))
      throw Error("A selected input is missing from the stop.");
    return { address: u.output.address, tx_hash: u.input.txHash, output_index: u.input.outputIndex, amount: u.output.amount };
  };
  const splits = splitStops(
    items.map(({ stream: s, view: v }) => ({
      point: asPoint(s.utxo),
      unit: v.unit,
      due: dueAt(s, until).get(v.unit) ?? 0n,
      reserve: s.record.reserve,
      address: s.record.recipientAddress,
    })),
    outs.map((o) => ({
      tx_hash: "",
      output_index: o.index,
      inline_datum: o.inlineDatum,
      address: o.address,
      amount: [
        { unit: "lovelace", quantity: String(o.value.lovelace) },
        ...o.value.assets.map((a) => ({ unit: a.unit, quantity: String(a.quantity) })),
      ],
    })),
    asPoint(loaded.wallet.utxo),
  );
  const stops = items.map(({ stream: s, view: v }) => {
    const split = splits.get(refOf(s.utxo))!;
    const back = (unit: string) => split.home.find((a) => a.unit === unit)?.quantity ?? "0";
    return {
      schedule: v.id,
      recipient: v.recipient.label,
      recipientAddress: s.record.recipientAddress,
      unit: v.unit,
      total: v.total,
      until,
      toRecipient: String(split.paid),
      home: back(v.unit),
      homeAda: back("lovelace"),
      topUp: String(split.topUp),
      earned: String(split.earned),
      output: split.target?.output_index,
    };
  });
  const feeBy = view.members.find((m) => m.key === drafter.keyHash)?.label ?? "the drafter";
  const single = stops.length === 1;
  return storeItem(
    network,
    slug,
    drafter,
    {
      kind: "stop",
      detail: single ? { ...stops[0], feeBy } : { stops, until, feeBy, recipient: stops.length + " streams" },
      payouts: [],
      reason: single ? "Stop continuous pay to " + stops[0].recipient : "Stop " + stops.length + " continuous payments",
      reads: ["wallet", "control", "signers", "terms"],
      extra: items.map(({ stream: s }) => ({ ref: refOf(s.utxo), address: s.utxo.output.address })),
      ask: single ? "a stop of " + possessive(stops[0].recipient) + " continuous pay" : "a stop for " + stops.length + " streams",
    },
    { ...asItem(built, from), until },
    loaded,
    view,
  );
}

/** One-signature actions on a schedule: claim (the recipient), push (anyone, streams), move (the recipient, streams). */
export async function buildScheduleTx(
  network: Network,
  slug: string,
  id: string,
  action: "claim" | "push" | "move" | "recover",
  payerInput: PayerInput,
  me: string | null,
  to?: string,
) {
  const r = await scheduleById(network, slug, id);
  if (!r?.schedule) throw new Error("This schedule holds nothing now.");
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const payer = await payerFor(network, payerInput);
  const { buildVestingClaims, buildStreamClaim, buildStreamMove, credentialOfAddress } = await offchain();
  const f = r.schedule;
  if (!schedulePattern.test(id)) throw new Error("Open the current agreement before signing.");
  await checkPendingSchedule(network, slug, id);
  if (action === "recover") {
    if (f.stream || f.view.recovery === null || from < f.view.recovery) throw new Error("Recovery is not open for this schedule.");
    const { buildVestingRecover, valueOf } = await offchain();
    const { readTx } = await import("../tx-read");
    const wallet = r.loaded.wallet?.utxo;
    if (!wallet) throw new Error("This account is closed.");
    const built = await buildVestingRecover(chain.builder, r.loaded, f.vestings, payer, from);
    const body = readTx(built.tx);
    const account = body.outputs.filter((o) => o.address === wallet.output.address);
    const inputs = [wallet, ...f.vestings.map((v) => v.utxo)];
    if (
      account.length !== 1 ||
      !inputs.every((u) => body.inputs.some((i) => i.txHash === u.input.txHash && i.index === u.input.outputIndex))
    )
      throw new Error("We couldn’t verify the inputs for this return.");
    const increase = (unit: string) => {
      const q = unit === "lovelace" ? account[0].value.lovelace : (account[0].value.assets.find((a) => a.unit === unit)?.quantity ?? 0n);
      return q - (valueOf(wallet).get(unit) ?? 0n);
    };
    const units = new Set(inputs.flatMap((u) => u.output.amount.map((a) => a.unit)));
    for (const unit of units)
      if (increase(unit) !== f.vestings.reduce((n, v) => n + (valueOf(v.utxo).get(unit) ?? 0n), 0n))
        throw new Error("The full remaining balance must return to the account.");
    const effect: ScheduleChange = {
      area: "schedule-change",
      schedule: id,
      action,
      previousRecipient: f.view.recipient.key,
      unit: f.view.unit,
      amount: String(increase(f.view.unit)),
      ada: String(increase("lovelace")),
      destination: account[0].address,
      account: r.view.name,
    };
    return { ...built, effect };
  }
  if (f.stream) {
    if (action === "move") {
      if (me !== f.view.recipient.key) throw new Error("Only its recipient moves a schedule.");
      const problem = addressProblem(to ?? "", network, { who: "The new wallet" });
      if (!to || problem || to === f.stream.record.recipientAddress) throw new Error(problem ?? "Choose a different wallet.");
      const built = await buildStreamMove(
        chain.builder,
        r.loaded,
        f.stream,
        { recipient: credentialOfAddress(to) as never, address: to },
        payer,
      );
      const { readTx } = await import("../tx-read");
      const out = readTx(built.tx).outputs.find((o) => o.address === f.stream!.utxo.output.address);
      const { streamOf } = await offchain();
      if (!out?.inlineDatum || streamOf(out.inlineDatum, r.loaded.scripts.settings.networkId).recipientAddress !== to)
        throw new Error("The new recipient could not be verified.");
      const effect: ScheduleChange = {
        area: "schedule-change",
        schedule: id,
        action,
        previousRecipient: f.view.recipient.key,
        unit: f.view.unit,
        amount: String(BigInt(f.view.total) - BigInt(f.view.claimed)),
        ada: String(out.value.lovelace),
        destination: to,
        account: r.view.name,
      };
      return { ...built, effect };
    }
    if (action !== "claim" && action !== "push") throw new Error("Choose how to collect this release.");
    if (action === "claim" && me !== f.view.recipient.key)
      throw new Error("Use the receiving wallet to claim, or send to its current recipient.");
    return withRelease(await buildStreamClaim(chain.builder, r.loaded, f.stream, payer, from), f, action);
  }
  if (action !== "claim") throw new Error("A vesting nobody can stop is claimed only by its recipient.");
  if (me !== f.view.recipient.key) throw new Error("Only its recipient claims this vesting.");
  const unlock = f.view.cliff ?? f.view.start + 1;
  if ((from < unlock && Date.now() >= unlock) || (f.view.waitingForBlock && f.view.next && from < f.view.next)) {
    throw new Error("Waiting for a Cardano block after the unlock time. Try again shortly.");
  }
  return withRelease(await buildVestingClaims(chain.builder, f.vestings, payer, from), f, action);
}

export type ScheduleChange = {
  area: "schedule-change";
  schedule: string;
  action: "move" | "recover";
  previousRecipient?: string;
  unit: string;
  amount: string;
  ada: string;
  destination: string;
  account: string;
};
export type ScheduleEffect = {
  automatic?: boolean;
  output?: number;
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
export async function withRelease<T extends { tx: string }>(built: T, f: Found, action: "claim" | "push") {
  const { readTx } = await import("../tx-read");
  const body = readTx(built.tx);
  const unit = f.view.unit;
  const parts = f.stream ? [f.stream.utxo] : f.vestings.map((v) => v.utxo);
  const spent = parts.filter((u) => body.inputs.some((i) => i.txHash === u.input.txHash && i.index === u.input.outputIndex));
  const amount = spent.reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n);
  const continuation = body.outputs.filter((o) => spent.some((u) => u.output.address === o.address));
  const retained = continuation.reduce(
    (sum, o) => sum + (unit === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === unit)?.quantity ?? 0n)),
    0n,
  );
  if (amount <= retained) throw new Error("This transaction releases nothing from the schedule. Refresh it before claiming.");
  const adaReleased =
    spent.reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n) -
    continuation.reduce((sum, o) => sum + o.value.lovelace, 0n);
  const payouts = body.outputs.filter((o) => {
    const address = decodeAddress(o.address);
    return address?.keyPayment && address.paymentHash === f.view.recipient.key;
  });
  const target = payouts.find(
    (o) =>
      (!f.stream ||
        (o.address === f.stream.record.recipientAddress &&
          streamTag(o.inlineDatum, f.stream.utxo.input.txHash, f.stream.utxo.input.outputIndex))) &&
      (unit === "lovelace" || o.value.assets.some((a) => a.unit === unit && a.quantity > 0n)),
  );
  if (!target) throw new Error("No payout to the recipient was found. Refresh this schedule and check the wallet.");
  const effect: ScheduleEffect = {
    area: "schedule",
    output: target.index,
    schedule: f.view.id,
    recipient: f.view.recipient.key,
    action,
    unit,
    released: String(amount - retained),
    adaReleased: String(adaReleased),
    destination: target.address,
    streamTopUp: f.stream && target.value.lovelace > adaReleased ? String(target.value.lovelace - adaReleased) : undefined,
    receivedAda: spent.length === body.inputs.length ? String(payouts.reduce((total, o) => total + o.value.lovelace, 0n)) : undefined,
  };
  return { ...built, effect };
}

export async function scheduleEnd(row: ProjectRow, id: string): Promise<ScheduleEnd | null> {
  const { loaded } = await loadProject(row);
  const ledger = await scheduleLedger(row.network as Network, row.slug, loaded);
  const events = await ledger.history(id);
  const last = events.at(-1);
  return last ? { ...last, events } : null;
}
