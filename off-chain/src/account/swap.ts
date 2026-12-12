// A terms change that touches the library's rules (new payees, a new fee cap,
// new deposit assets) changes those rules' script hashes. Once the change is
// applied, the wallet still runs the old ones and every payment is refused
// ("rules out of date: swap them first") until anyone swaps them: the wallet's
// `UpdatePermissions`, approved by `account_admin(A)` only when the new rule
// set is exactly the terms'. Removed rules unregister (their deposits come
// back); added ones register, each checking its own fresh entry.

import { type BuiltTx, certificate, mConStr0, output, type Payer, referenceInput, spend, type TxBuilder, withdrawal } from "@meshsdk/core";
import { fullRecipientAllowListScript, walletDatumToData, walletUpdatePermissionsRedeemer } from "@contracts-library/meshjs";

import { type AccountRef, fromStore, STORED } from "./create.js";
import { WALLET_TOKEN, toData } from "./data.js";
import { type AccountScripts, deriveAccount, named, scriptAddress, type Script, type ScriptSettings } from "./scripts.js";
import type {StoredScripts} from "./refs.js";
import type { Loaded } from "./state.js";

const UNIT = mConStr0([]);

/** The account as it will be once `settings` apply: the rule hashes a terms proposal must name. */
export function accountWith(ref: AccountRef, settings: Partial<ScriptSettings>): { ref: AccountRef; scripts: AccountScripts } {
  const next: AccountRef = { ...ref, settings: { ...ref.settings, ...settings } };
  return { ref: next, scripts: deriveAccount(next.seeds, next.settings) };
}

/**
 * A newly compiled system payee (e.g. the campaign script) changes the hash
 * of the allow list. The input still names the original rule. Resolve exactly
 * that witness from the account's control record, or stop before building.
 */
export function walletRules(loaded: Loaded) {
  if (!loaded.wallet) throw new Error("The account wallet is closed.");
  const current = loaded.scripts;
  const scripts = [...current.spenders, ...current.depositors];
  const { payees, networkId } = current.settings;
  const { parts } = loaded.control.record;
  if (payees && current.scripts.allowList && !loaded.wallet.datum.spenders.some((e) => e.scriptHash === current.scripts.allowList?.hash)) {
    const system = [parts.stream, parts.vesting, parts.milestone, parts.airdrop, parts.claims].map((hash) =>
      scriptAddress(hash, parts.stake, networkId),
    );
    scripts.push(
      named(
        fullRecipientAllowListScript({
          wallet: { kind: "script", hash: parts.wallet },
          walletTokenName: WALLET_TOKEN,
          allowed: [...new Set([...payees, ...system])],
        }),
        "full_recipient_allow_list",
      ),
    );
  }
  const resolve = (e: { scriptHash: string }) => {
    const rule = scripts.find((x) => x.hash === e.scriptHash);
    if (!rule)
      throw new Error(
        "The account uses an earlier rule (" +
          e.scriptHash.slice(0, 12) +
          "). Restore the matching contract build before changing its rules.",
      );
    return rule;
  };
  return { spenders: loaded.wallet.datum.spenders.map(resolve), depositors: loaded.wallet.datum.depositors.map(resolve) };
}

export async function buildRuleSwap(builder: TxBuilder, loaded: Loaded, next: AccountScripts, payer: Payer, stored?:StoredScripts): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Error("The account's wallet is closed or its script store is missing");
  const terms = loaded.terms.record;
  const wanted = (xs: Script[]) =>
    xs
      .map((x) => x.hash)
      .sort()
      .join();
  if (wanted(next.spenders) !== [...terms.rules].sort().join() || wanted(next.depositors) !== [...terms.depositors].sort().join())
    throw new Error("These rules are not the terms in force: apply the terms change first");

  const old = loaded.scripts;
  const has = (xs: Script[], x: Script) => xs.some((y) => y.hash === x.hash);
  const active = walletRules(loaded);
  const before = [...active.spenders, ...active.depositors];
  const after = [...next.spenders, ...next.depositors];
  const removed = before.filter((x) => !has(after, x));
  const added = after.filter((x) => !has(before, x));

  const witness = (x: Script) => {
    const key = STORED.find((k) => old.scripts[k].hash === x.hash);
    const ref = stored?.get(x.hash)?.input ?? (key ? loaded.stored[key] : undefined);
    return ref ? fromStore(x, ref) : { code: x.code, version: x.version };
  };
  const { spenders, depositors } = loaded.wallet.datum;
  const entry = (x: Script, previous: typeof spenders) => {
    const kept = previous.find((e) => e.scriptHash === x.hash);
    return { scriptHash: x.hash, data: kept ? toData(kept.data) : 0 };
  };
  const datum = walletDatumToData({
    spenders: next.spenders.map((x) => entry(x, spenders)),
    depositors: next.depositors.map((x) => entry(x, depositors)),
  });
  const { accountAdmin, wallet } = old.scripts;

  return builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      withdrawal.plutus({ script: { code: accountAdmin.code, version: accountAdmin.version }, redeemer: { data: UNIT }, amount: 0n }),
      // Unregistrations first: the ledger takes a re-registration only after.
      removed.map((x) =>
        certificate.stakeDeregistration({
          stake: { type: "SCRIPT", value: x.hash },
          witness: { plutus: witness(x), redeemer: { data: UNIT } },
        }),
      ),
      added.map((x) =>
        certificate.stakeRegistration({
          stake: { type: "SCRIPT", value: x.hash },
          witness: { plutus: witness(x), redeemer: { data: UNIT } },
        }),
      ),
      spend.plutus({
        utxo: loaded.wallet.utxo,
        script: fromStore(wallet, loaded.stored.wallet),
        redeemer: { data: (tx) => walletUpdatePermissionsRedeemer(tx.output("wallet")) },
      }),
      output({
        label: "wallet",
        address: loaded.wallet.utxo.output.address,
        value: loaded.wallet.utxo.output.amount,
        datum: { type: "inline", data: datum },
      }),
    ],
    { payer },
  );
}
