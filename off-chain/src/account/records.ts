// Changing who signs and what the terms say: a proposal by the team (its
// threshold, through `team_auth`), applied after the notice by the overseers,
// or by anyone when the account has none (through `apply_no_close`).

import {
  type BuiltTx,
  guard,
  mConStr0,
  minCoin,
  output,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  applyParts,
  proposalTiming,
  proposeRedeemer,
  type SettingsDatum,
  settingsDatumToData,
  walletConfigToData,
} from "@contracts-library/meshjs";

import { settingsOf, type Terms, termsProblem, termsToData, toData } from "./data.js";
import { Refused } from "./pay.js";
import type { Loaded } from "./state.js";
import { networkPart } from "./collateral.js";

export type Which = "signers" | "terms";

function record(loaded: Loaded, which: Which) {
  const utxo = loaded[which].utxo;
  const s = settingsOf(utxo.output.plutusData!);
  const datum: SettingsDatum = {
    current: toData(s.current),
    next: s.next ? toData(s.next) : null,
    nextApply: s.nextApply,
  };
  const script = loaded.scripts.scripts[which];
  return { utxo, datum, script: { code: script.code, version: script.version } };
}

export async function buildProposal(
  builder: TxBuilder,
  loaded: Loaded,
  change: { which: "signers"; members: string[]; threshold: number } | { which: "terms"; terms: Terms },
  signers: string[],
  payer: Payer,
  from: number,
  ttlMs = 180_000,
): Promise<BuiltTx> {
  if (change.which === "terms") {
    const problem = termsProblem(change.terms);
    if (problem) throw new Refused("malformed change", problem);
  }
  const { utxo, datum, script } = record(loaded, change.which);
  const { teamAuth } = loaded.scripts.scripts;
  const newValue =
    change.which === "signers"
      ? walletConfigToData({ members: change.members, threshold: change.threshold })
      : termsToData(change.terms);
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const timing = proposalTiming({ validFrom, applyDelay: loaded.scripts.settings.noticeMs, ttlMs });
  const next = settingsDatumToData({ current: datum.current, next: newValue, nextApply: timing.nextApply });

  // A waiting change makes the record bigger: the validator lets its ada
  // grow, so it is topped up to the new minimum here.
  const value: Record<string, bigint> = {};
  for (const a of utxo.output.amount) value[a.unit] = BigInt(a.quantity);
  const { params } = await builder.chain();
  const min = minCoin(output({ address: utxo.output.address, value, datum: { type: "inline", data: next } }), params);
  if ((value.lovelace ?? 0n) < min) value.lovelace = min;

  return builder.build(
    [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: change.which === "signers" ? loaded.terms.utxo : loaded.signers.utxo }),
      withdrawal.plutus({ script: { code: teamAuth.code, version: teamAuth.version }, redeemer: { data: mConStr0([]) }, amount: 0n }),
      spend.plutus({ utxo, script, redeemer: { data: (tx) => proposeRedeemer(tx.output("settings")) } }),
      output({ label: "settings", address: utxo.output.address, value, datum: { type: "inline", data: next } }),
      validity({ from: validFrom, until: timing.untilMs }),
    ],
    { payer },
  );
}

/** Applies a pending change once its notice has passed; overseers sign when the account has them. */
export async function buildApply(
  builder: TxBuilder,
  loaded: Loaded,
  which: Which,
  overseers: string[],
  payer: Payer,
  from: number,
): Promise<BuiltTx> {
  const { utxo, datum, script } = record(loaded, which);
  if (datum.nextApply === null) throw new Error(`No change to the ${which} is waiting`);
  const validFrom = builder.timeAt(builder.slotAt(Math.max(from, datum.nextApply), "up"));
  const { applyNoClose } = loaded.scripts.scripts;
  return builder.build(
    [
      overseers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      applyParts({
        script,
        settingsUtxo: utxo,
        datum,
        validFrom,
        applyAuth: { kind: "script", hash: applyNoClose.hash },
        authorizer: { scriptCbor: applyNoClose.code },
      }),
    ],
    { payer },
  );
}
