// Money in: anyone may deposit what the deposit allow list takes. The wallet
// keeps its datum; only the depositor rules run.

import {
  type BuiltTx,
  mConStr0,
  output,
  type Payer,
  spend,
  type TxBuilder,
  withdrawal,
} from "@meshsdk/core";
import { walletDatumToData, walletDepositRedeemer } from "@contracts-library/meshjs";

import { fromStore } from "./create.js";
import { rulesStateToData } from "./data.js";
import type { Loaded } from "./state.js";
import { valueOf } from "./state.js";

const UNIT = mConStr0([]);

/** The wallet's datum as it stands, re-encoded (the rules' state unchanged). */
export function sameDatum(loaded: Loaded) {
  const w = loaded.wallet!;
  const rules = loaded.scripts.scripts.accountRules.hash;
  return walletDatumToData({
    spenders: w.datum.spenders.map((e) => ({ scriptHash: e.scriptHash, data: e.scriptHash === rules ? rulesStateToData(w.rules) : 0 })),
    depositors: w.datum.depositors.map((e) => ({ scriptHash: e.scriptHash, data: 0 })),
  });
}

export async function buildDeposit(
  builder: TxBuilder,
  loaded: Loaded,
  deposit: Record<string, bigint>,
  payer: Payer,
): Promise<BuiltTx> {
  if (!loaded.wallet) throw new Error("The account is closed");
  if (!loaded.stored.wallet) throw new Error("The account's script store is missing the wallet");
  const value = valueOf(loaded.wallet.utxo);
  for (const [unit, q] of Object.entries(deposit)) value.set(unit, (value.get(unit) ?? 0n) + q);
  const { scripts } = loaded;

  return builder.build(
    [
      scripts.depositors.map((rule) =>
        withdrawal.plutus({ script: { code: rule.code, version: rule.version }, redeemer: { data: UNIT }, amount: 0n }),
      ),
      spend.plutus({
        utxo: loaded.wallet.utxo,
        script: fromStore(scripts.scripts.wallet, loaded.stored.wallet),
        redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
      }),
      output({
        label: "wallet",
        address: loaded.wallet.utxo.output.address,
        value: Object.fromEntries(value),
        datum: { type: "inline", data: sameDatum(loaded) },
      }),
    ],
    { payer },
  );
}
