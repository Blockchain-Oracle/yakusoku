// A terms change that touches the library's rules (new payees, a new fee cap,
// new deposit assets) changes those rules' script hashes. Once the change is
// applied, the wallet still runs the old ones and every payment is refused
// ("rules out of date: swap them first") until anyone swaps them: the wallet's
// `UpdatePermissions`, approved by `account_admin(A)` only when the new rule
// set is exactly the terms'. Removed rules unregister (their deposits come
// back); added ones register, each checking its own fresh entry.

import {
  type BuiltTx,
  certificate,
  mConStr0,
  output,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  withdrawal,
} from "@meshsdk/core";
import { walletDatumToData, walletUpdatePermissionsRedeemer } from "@contracts-library/meshjs";

import { type AccountRef, fromStore, STORED } from "./create.js";
import { rulesStateToData } from "./data.js";
import { type AccountScripts, deriveAccount, type Script, type ScriptSettings } from "./scripts.js";
import type { Loaded } from "./state.js";

const UNIT = mConStr0([]);

/** The account as it will be once `settings` apply: the rule hashes a terms proposal must name. */
export function accountWith(ref: AccountRef, settings: Partial<ScriptSettings>): { ref: AccountRef; scripts: AccountScripts } {
  const next: AccountRef = { ...ref, settings: { ...ref.settings, ...settings } };
  return { ref: next, scripts: deriveAccount(next.seeds, next.settings) };
}

export async function buildRuleSwap(builder: TxBuilder, loaded: Loaded, next: AccountScripts, payer: Payer): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Error("The account's wallet is closed or its script store is missing");
  const terms = loaded.terms.record;
  const wanted = (xs: Script[]) => xs.map((x) => x.hash).sort().join();
  if (wanted(next.spenders) !== [...terms.rules].sort().join() || wanted(next.depositors) !== [...terms.depositors].sort().join())
    throw new Error("These rules are not the terms in force: apply the terms change first");

  const old = loaded.scripts;
  const has = (xs: Script[], x: Script) => xs.some((y) => y.hash === x.hash);
  const removed = [...old.spenders, ...old.depositors].filter((x) => !has([...next.spenders, ...next.depositors], x));
  const added = [...next.spenders, ...next.depositors].filter((x) => !has([...old.spenders, ...old.depositors], x));

  const witness = (x: Script) => {
    const key = STORED.find((k) => old.scripts[k].hash === x.hash);
    const ref = key ? loaded.stored[key] : undefined;
    return ref ? fromStore(x, ref) : { code: x.code, version: x.version };
  };
  const rules = old.scripts.accountRules.hash;
  const datum = walletDatumToData({
    spenders: next.spenders.map((x) => ({ scriptHash: x.hash, data: x.hash === rules ? rulesStateToData(loaded.wallet!.rules) : 0 })),
    depositors: next.depositors.map((x) => ({ scriptHash: x.hash, data: 0 })),
  });
  const { accountAdmin, wallet } = old.scripts;

  return builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      withdrawal.plutus({ script: { code: accountAdmin.code, version: accountAdmin.version }, redeemer: { data: UNIT }, amount: 0n }),
      // Unregistrations first: the ledger takes a re-registration only after.
      removed.map((x) =>
        certificate.stakeDeregistration({ stake: { type: "SCRIPT", value: x.hash }, witness: { plutus: witness(x), redeemer: { data: UNIT } } }),
      ),
      added.map((x) =>
        certificate.stakeRegistration({ stake: { type: "SCRIPT", value: x.hash }, witness: { plutus: witness(x), redeemer: { data: UNIT } } }),
      ),
      spend.plutus({
        utxo: loaded.wallet.utxo,
        script: fromStore(wallet, loaded.stored.wallet),
        redeemer: { data: (tx) => walletUpdatePermissionsRedeemer(tx.output("wallet")) },
      }),
      output({ label: "wallet", address: loaded.wallet.utxo.output.address, value: loaded.wallet.utxo.output.amount, datum: { type: "inline", data: datum } }),
    ],
    { payer },
  );
}
