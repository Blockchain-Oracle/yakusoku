// Money in: anyone may deposit what the deposit allow list takes. The wallet
// keeps its datum; only the depositor rules run.

import {
  type BuiltTx,
  collateral,
  mConStr0,
  output,
  type Payer,
  spend,
  type TxBuilder,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";
import { walletDatumToData, walletDepositRedeemer } from "@contracts-library/meshjs";

import { fromStore, ruleScript } from "./create.js";
import { rulesStateToData, tokenLabel } from "./data.js";
import { Refused } from "./pay.js";
import type { Loaded } from "./state.js";
import { valueOf } from "./state.js";

const UNIT = mConStr0([]);

/** Whether the deposit list takes `unit` (ada always; a policy with no names: any of its tokens). */
export function takes(loaded: Loaded, unit: string): boolean {
  if (unit === "lovelace") return true;
  const [policy, name] = [unit.slice(0, 56), unit.slice(56)];
  return loaded.scripts.settings.deposits.some(([p, names]) => p === policy && (names.length === 0 || names.includes(name)));
}

const depositList = (loaded: Loaded) =>
  loaded.scripts.settings.deposits.map(([p, names]) => `, ${names.length === 0 ? `any token of policy ${p.slice(0, 8)}…` : names.map((n) => tokenLabel(p + n)).join(", ")}`).join("");

/**
 * The wallet takes `value` in by `Deposit` (its depositor rules run): the parts
 * that bring a stream's, a grant's or a shard's leftovers home.
 */
export function homeParts(loaded: Loaded, value: Map<string, bigint>) {
  if (!loaded.wallet) throw new Refused("closed", "The account is closed: it takes nothing in.");
  if (!loaded.stored.wallet) throw new Error("The account's script store is missing the wallet");
  const refused = [...value].find(([unit, q]) => q > 0n && !takes(loaded, unit));
  if (refused) throw new Refused("asset not allowed", `This account doesn't take ${tokenLabel(refused[0])}: its deposit list takes ada${depositList(loaded)}.`);
  const { scripts } = loaded;
  const home = valueOf(loaded.wallet.utxo);
  for (const [unit, q] of value) if (q > 0n) home.set(unit, (home.get(unit) ?? 0n) + q);
  return [
    scripts.depositors.map((rule) => withdrawal.plutus({ script: ruleScript(loaded, rule), redeemer: { data: UNIT }, amount: 0n })),
    spend.plutus({
      utxo: loaded.wallet.utxo,
      script: fromStore(scripts.scripts.wallet, loaded.stored.wallet),
      redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
    }),
    output({
      label: "wallet",
      address: loaded.wallet.utxo.output.address,
      value: Object.fromEntries([...home].filter(([, q]) => q > 0n)),
      datum: { type: "inline", data: sameDatum(loaded) },
    }),
  ];
}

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
  options: { collateral?: UTxO } = {},
): Promise<BuiltTx> {
  const parts = [homeParts(loaded, new Map(Object.entries(deposit)))];
  const c = options.collateral?.input;
  if (!c) return builder.build(parts, { payer });
  // Eternl refuses a body whose collateral is also one of its inputs: the
  // collateral is put up as given and kept out of selection.
  return builder.build([...parts, collateral({ utxo: options.collateral! })], {
    payer,
    canSelect: (u) => !(u.txHash === c.txHash && u.outputIndex === c.outputIndex),
  });
}
