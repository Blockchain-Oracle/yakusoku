// Changes to the control record: pause and resume, card freezes, overseers.
// The record's script reads the signers and terms records, so both ride as
// reference inputs; the signer's wallet pays the fee.

import {
  type BuiltTx,
  guard,
  mConStr0,
  minCoin,
  output,
  type PartEntry,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
} from "@meshsdk/core";

import { type Control, ControlSpend, controlToData } from "./data.js";
import { fromStore } from "./create.js";
import { Refused } from "./pay.js";
import type { Loaded } from "./state.js";
import { networkPart } from "./collateral.js";

/** The account's three records, as reference inputs: what its scripts read. */
export function accountReads(loaded: Loaded): PartEntry[] {
  return [
    referenceInput({ utxo: loaded.control.utxo }),
    referenceInput({ utxo: loaded.signers.utxo }),
    referenceInput({ utxo: loaded.terms.utxo }),
  ];
}

/**
 * What `team_approves(A)` reads: the team's signatures (at least the
 * threshold of its members) and the account's records. `label` is the refusal
 * the validator gives without them.
 */
export function requireTeam(loaded: Loaded, signers: string[], label: string) {
  const { members, threshold } = loaded.signers;
  const count = new Set(signers.filter((k) => members.includes(k))).size;
  if (count < threshold)
    throw new Refused(label, `This needs ${threshold} of the account's ${members.length} signers; ${count} of those named are signers.`);
}

export function teamParts(loaded: Loaded, signers: string[], label: string): PartEntry[] {
  requireTeam(loaded, signers, label);
  return [signers.map((keyHash) => guard.pubKey({ keyHash })), networkPart(loaded.scripts.settings.networkId), ...accountReads(loaded)];
}

export type ControlChange =
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "freeze"; card: string }
  | { kind: "unfreeze"; card: string }
  | { kind: "overseers"; overseers: string[]; threshold: number };

/** The record after the change, and the redeemer that asks for it. */
export function changed(old: Control, c: ControlChange) {
  switch (c.kind) {
    case "pause":
      return { next: { ...old, paused: true }, redeemer: ControlSpend.pause() };
    case "resume":
      return { next: { ...old, paused: false }, redeemer: ControlSpend.resume() };
    case "freeze":
      if (old.frozen.includes(c.card)) throw new Error("That card is already frozen");
      return { next: { ...old, frozen: [c.card, ...old.frozen] }, redeemer: ControlSpend.freeze(c.card) };
    case "unfreeze":
      if (!old.frozen.includes(c.card)) throw new Error("That card is not frozen");
      return { next: { ...old, frozen: old.frozen.filter((x) => x !== c.card) }, redeemer: ControlSpend.unfreeze(c.card) };
    case "overseers":
      return {
        next: { ...old, overseers: c.overseers, overseerThreshold: c.threshold },
        redeemer: ControlSpend.changeOverseers(),
      };
  }
}

export async function buildControlChange(
  builder: TxBuilder,
  loaded: Loaded,
  change: ControlChange,
  signers: string[],
  payer: Payer,
): Promise<BuiltTx> {
  const { next, redeemer } = changed(loaded.control.record, change);
  const { account } = loaded.scripts.scripts;
  const { params } = await builder.chain();
  const value: Record<string, bigint> = {};
  for (const a of loaded.control.utxo.output.amount) value[a.unit] = BigInt(a.quantity);
  const continuation = output({
    address: loaded.control.utxo.output.address,
    value,
    datum: { type: "inline", data: controlToData(next) },
  });
  // The record may grow (a frozen card): top it up to its new minimum.
  const min = minCoin(continuation, params);
  if ((value.lovelace ?? 0n) < min) value.lovelace = min;

  return builder.build(
    [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      spend.plutus({
        utxo: loaded.control.utxo,
        script: loaded.stored.account ? fromStore(account, loaded.stored.account) : { code: account.code, version: account.version },
        redeemer: { data: redeemer },
      }),
      output({ address: loaded.control.utxo.output.address, value, datum: { type: "inline", data: controlToData(next) } }),
    ],
    { payer },
  );
}

export const UNIT = mConStr0([]);
