// Streams: pay that vests by the second and can be stopped. A stream is made
// by a payment out of the wallet (its payout carries the stream's record);
// anyone then pushes claims to the recipient, the team stops it (earned pay
// to the recipient, the rest home), and the recipient may move it.
//
// Mirrors `stream(A)` in on-chain/validators/schedules.ak: the record never
// changes, and what was paid is the total minus what the UTxO still holds.

import {
  type BuiltTx,
  collateral,
  guard,
  type IFetcher,
  type Payer,
  referenceInput,
  serializeAddressObj,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  output,
  minCoin,
} from "@meshsdk/core";

import {
  assetOf,
  constr,
  credentialOf,
  decode,
  int,
  list,
  outRefToData,
  type PlutusJson,
  StreamAction,
  type StreamDatum,
  streamToData,
  toData,
  unitOf,
  decodeEach,
} from "./data.js";
import { credentialOfAddress, type Payout, Refused } from "./pay.js";

/** `address` pays to `who`'s own payment credential. */
const ownAddress = (who: { kind: string; hash: string }, address: string) => {
  const c = credentialOfAddress(address);
  return c.kind === who.kind && c.hash === who.hash;
};
import { ownCollateral, networkPart } from "./collateral.js";
import { homeParts } from "./deposit.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";


export type Stream = { utxo: UTxO; record: StreamDatum };

/** What has vested by `time`: nothing before the cliff, all of it at the end. */
export function earned(total: bigint, start: number, end: number, cliff: number, time: number): bigint {
  if (time < cliff || time <= start) return 0n;
  if (time >= end) return total;
  return (total * BigInt(time - start)) / BigInt(end - start);
}

/** What is due at `time`: earned minus already paid (the total less what the stream still holds). */
export function dueAt(s: Stream, time: number): Map<string, bigint> {
  const held = valueOf(s.utxo);
  const due = new Map<string, bigint>();
  for (const item of s.record.assets) {
    const unit = unitOf(item.asset);
    const remaining = (held.get(unit) ?? 0n) - (unit === "lovelace" ? s.record.reserve : 0n);
    const paid = item.total - remaining;
    const d = earned(item.total, s.record.start, s.record.end, s.record.cliff, time) - paid;
    if (d > 0n) due.set(unit, d);
  }
  return due;
}

export function streamOf(cbor: string, networkId: 0 | 1): StreamDatum {
  const f = constr(decode(cbor), "stream").fields;
  return {
    recipient: credentialOf(f[0]!),
    recipientAddress: serializeAddressObj(f[1] as Parameters<typeof serializeAddressObj>[0], networkId),
    assets: list(f[2]!).map((a) => {
      const g = constr(a).fields;
      return { asset: assetOf(g[0]!), total: int(g[1]!) };
    }),
    start: Number(int(f[3]!)),
    end: Number(int(f[4]!)),
    cliff: Number(int(f[5]!)),
    reserve: int(f[6]!),
  };
}

/** Every stream of the account still holding money. */
export async function loadStreams(fetcher: IFetcher, loaded: Loaded): Promise<Stream[]> {
  const utxos = await utxosAt(fetcher, loaded.scripts.addresses.stream);
  return decodeEach(utxos, (u) => ({ utxo: u, record: streamOf(u.output.plutusData!, loaded.scripts.settings.networkId) }));
}

/** The payout that opens a stream, for `buildPayment`: its totals plus the reserve, counted for the recipient. */
export function streamPayout(loaded: Loaded, record: StreamDatum): Payout {
  if (!(record.start < record.end && record.cliff >= record.start && record.cliff <= record.end))
    throw new Refused("a stream's dates", "A stream starts before it ends, with its cliff between.");
  if (!ownAddress(record.recipient, record.recipientAddress))
    throw new Refused("payouts go to the recipient's own address", "A stream pays the person it names, at an address of theirs.");
  const assets: Record<string, bigint> = {};
  for (const a of record.assets) assets[unitOf(a.asset)] = a.total;
  assets.lovelace = (assets.lovelace ?? 0n) + record.reserve;
  return {
    address: loaded.scripts.addresses.stream,
    assets,
    payee: record.recipient,
    datum: { type: "inline", data: streamToData(record) },
  };
}

const tag = (s: Stream) => ({ type: "inline" as const, data: outRefToData(s.utxo.input.txHash, s.utxo.input.outputIndex) });
const record = (s: Stream) => ({ type: "inline" as const, data: toData(decode(s.utxo.output.plutusData!)) });
const asValue = (m: Map<string, bigint>) => Object.fromEntries([...m].filter(([, q]) => q > 0n));

/**
 * The payout to the recipient: what is due, its ada raised to the output's
 * minimum. The validator asks only that the payout covers what is due, so the
 * submitter adds the difference (the recipient, when they claim their own).
 */
async function payoutTo(builder: TxBuilder, s: Stream, due: Map<string, bigint>) {
  const { params } = await builder.chain();
  const value = asValue(due);
  const min = minCoin(output({ address: s.record.recipientAddress, value, datum: tag(s) }), params);
  if ((value.lovelace ?? 0n) < min) value.lovelace = min;
  return output({ address: s.record.recipientAddress, value, datum: tag(s) });
}

function minus(a: Map<string, bigint>, b: Map<string, bigint>): Map<string, bigint> {
  const out = new Map(a);
  for (const [unit, q] of b) out.set(unit, (out.get(unit) ?? 0n) - q);
  return out;
}

/**
 * Anyone pushes what is due to the recipient. Once the stream has ended, the
 * last claim pays everything, the reserve too, and the stream is gone.
 */
export async function buildStreamClaim(
  builder: TxBuilder,
  loaded: Loaded,
  s: Stream,
  payer: TxWallet,
  from: number,
): Promise<BuiltTx> {
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const upper = builder.timeAt(builder.slotAt(lower + 4 * 60_000));
  const due = dueAt(s, lower);
  if (due.size === 0) throw new Refused("nothing due yet", "Nothing has vested since the last claim.");
  const finished = lower >= s.record.end;
  const held = valueOf(s.utxo);
  const script = loaded.scripts.scripts.stream;
  const col = await ownCollateral(payer);
  return builder.build(
    [
      spend.plutus({ utxo: s.utxo, script: { code: script.code, version: script.version }, redeemer: { data: StreamAction.claim() } }),
      await payoutTo(builder, s, finished ? held : due),
      finished ? [] : output({ address: s.utxo.output.address, value: asValue(minus(held, due)), datum: record(s) }),
      validity({ from: lower, until: upper }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}

/**
 * The team stops streams: earned pay (judged at the latest moment the stop can
 * land) to each recipient, the rest into the wallet.
 */
export async function buildStreamStop(
  builder: TxBuilder,
  loaded: Loaded,
  streams: Stream[],
  signers: string[],
  payer: TxWallet,
  from: number,
  /** How long the signers have to sign; the recipient is paid what is earned at its end. */
  ttlMs = 4 * 60_000,
): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Error("The account's wallet is closed or its script store is missing");
  if (streams.length === 0) throw new Error("No stream to stop");
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const upper = builder.timeAt(builder.slotAt(lower + ttlMs));
  const script = loaded.scripts.scripts.stream;
  const back = new Map<string, bigint>();
  const payouts = await Promise.all(
    streams.map(async (s) => {
      const due = dueAt(s, upper);
      for (const [unit, q] of minus(valueOf(s.utxo), due)) back.set(unit, (back.get(unit) ?? 0n) + q);
      return due.size === 0 ? [] : payoutTo(builder, s, due);
    }),
  );
  const col = await ownCollateral(payer);
  return builder.build(
    [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      streams.map((s) =>
        spend.plutus({ utxo: s.utxo, script: { code: script.code, version: script.version }, redeemer: { data: StreamAction.stop() } }),
      ),
      payouts,
      homeParts(loaded, back),
      validity({ from: lower, until: upper }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}

/** The recipient points the stream at a new address (theirs to choose: a new wallet, a vault). */
export async function buildStreamMove(
  builder: TxBuilder,
  loaded: Loaded,
  s: Stream,
  to: { recipient: StreamDatum["recipient"]; address: string },
  payer: TxWallet,
): Promise<BuiltTx> {
  if (s.record.recipient.kind !== "key") throw new Error("A script recipient moves its stream through its own script");
  if (!ownAddress(to.recipient, to.address))
    throw new Refused("payouts go to the recipient's own address", "A stream moves to an address of the person it then names.");
  const script = loaded.scripts.scripts.stream;
  const moved = { ...s.record, recipient: to.recipient, recipientAddress: to.address };
  const col = await ownCollateral(payer);
  return builder.build(
    [
      guard.pubKey({ keyHash: s.record.recipient.hash }),
      spend.plutus({
        utxo: s.utxo,
        script: { code: script.code, version: script.version },
        redeemer: { data: StreamAction.move(to.recipient, to.address) },
      }),
      output({ address: s.utxo.output.address, value: asValue(valueOf(s.utxo)), datum: { type: "inline", data: streamToData(moved) } }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}

export type { PlutusJson };
