// Closing the account: the wallet NFT burns, every rule script is unregistered
// (the library's wallet requires it, and their deposits come back), and all
// the wallet held goes to the return address, or, for a treasury-funded
// account, its ada to the Cardano treasury. The control record stays, marked
// closed, so whatever comes home later still knows where to go.
//
// Mirrors `account_admin(A)`'s close branch: after the end date anyone may
// close; before it, the signers' threshold (and the overseers', if any).

import {
  type BuiltTx,
  certificate,
  donation,
  guard,
  type IFetcher,
  mConStr0,
  minCoin,
  mint,
  output,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  validity,
  withdrawal,
} from "@meshsdk/core";
import { walletBurnRedeemer, walletCloseRedeemer } from "@contracts-library/meshjs";

import { fromStore, STORED } from "./create.js";
import { ControlSpend, controlToData, WALLET_TOKEN } from "./data.js";
import { Refused } from "./pay.js";
import type { Script } from "./scripts.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";
import { networkPart } from "./collateral.js";

const UNIT = mConStr0([]);

export async function buildClose(
  builder: TxBuilder,
  loaded: Loaded,
  signers: string[],
  payer: Payer,
  from: number,
): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Refused("closed", "The account is already closed.");
  const { scripts } = loaded;
  const terms = loaded.terms.record;
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const upper = builder.timeAt(builder.slotAt(lower + 4 * 60_000));
  const ended = terms.endDate !== null && lower >= terms.endDate;
  if (!ended) {
    const members = loaded.signers.members.filter((k) => signers.includes(k)).length;
    const overseers = loaded.control.record.overseers.filter((k) => signers.includes(k)).length;
    if (members < loaded.signers.threshold || overseers < loaded.control.record.overseerThreshold)
      throw new Refused("not ended, not agreed", "Before its end date, closing needs the signers' threshold (and the overseers').");
  }

  const { params } = await builder.chain();
  const returnAddress = terms.returnAddress;
  const held = valueOf(loaded.wallet.utxo);
  held.delete(scripts.scripts.wallet.hash + WALLET_TOKEN);
  const tokens = Object.fromEntries([...held].filter(([unit]) => unit !== "lovelace"));
  // Every rule script is unregistered, and each refund of its stake deposit
  // goes home with the rest (the validator counts each at `key_deposit`).
  const rules = [...scripts.spenders, ...scripts.depositors];
  const lovelace = (held.get("lovelace") ?? 0n) + KEY_DEPOSIT * BigInt(rules.length);

  // What goes home: everything, or (treasury-funded) the tokens with their minimum ada.
  let home: Record<string, bigint>;
  let donated = 0n;
  if (terms.treasuryFunded) {
    home = { ...tokens };
    const count = Object.keys(tokens).length;
    const min = count > 0 ? minCoin(output({ address: returnAddress, value: home }), params) : 0n;
    if (min > tokenReserve(count))
      throw new Refused("close must go home", `Its ${count} tokens need ${min} lovelace to go back, more than a treasury-funded close may return; send some out first.`);
    if (min > 0n) home.lovelace = min;
    donated = lovelace - min;
  } else {
    home = { ...tokens, lovelace };
  }

  const stored = loaded.stored;
  const walletRef = stored.wallet!;
  const unregister = (rule: Script) => {
    const key = STORED.find((k) => scripts.scripts[k].hash === rule.hash);
    const ref = key ? stored[key] : undefined;
    return certificate.stakeDeregistration({
      stake: { type: "SCRIPT", value: rule.hash },
      witness: { plutus: ref ? fromStore(rule, ref) : { code: rule.code, version: rule.version }, redeemer: { data: UNIT } },
    });
  };

  const control = loaded.control;
  const next = { ...control.record, closed: true };
  const { account, wallet, accountAdmin } = scripts.scripts;
  return builder.build(
    [
      ended ? [] : signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      withdrawal.plutus({ script: { code: accountAdmin.code, version: accountAdmin.version }, redeemer: { data: UNIT }, amount: 0n }),
      rules.map(unregister),
      spend.plutus({ utxo: loaded.wallet.utxo, script: fromStore(wallet, walletRef), redeemer: { data: walletCloseRedeemer() } }),
      mint.plutus({ script: fromStore(wallet, walletRef), redeemer: { data: walletBurnRedeemer() }, assets: { [WALLET_TOKEN]: -1n } }),
      spend.plutus({
        utxo: control.utxo,
        script: stored.account ? fromStore(account, stored.account) : { code: account.code, version: account.version },
        redeemer: { data: ControlSpend.close() },
      }),
      output({ address: control.utxo.output.address, value: Object.fromEntries(valueOf(control.utxo)), datum: { type: "inline", data: controlToData(next) } }),
      Object.keys(home).length > 0 ? output({ address: returnAddress, value: home }) : [],
      donated > 0n ? donation({ amount: donated }) : [],
      validity({ from: lower, until: upper }),
    ],
    { payer },
  );
}

/** The stake deposit each account script registered with (`key_deposit` on chain). */
const KEY_DEPOSIT = 2_000_000n;

/** The most ada a treasury-funded close sends back beside `tokens` tokens (`token_reserve`). */
export const tokenReserve = (tokens: number): bigint => (tokens === 0 ? 0n : 1_500_000n + 500_000n * BigInt(tokens));

/**
 * After the close, the store's reference scripts go home too: every output at
 * the store (the account's own scripts and each card's) is spent and its ada
 * sent to the return address. Mirrors `script_store(A)`: the team approves,
 * and what leaves goes home (the submitter keeps at most `max_home_fee`).
 * Kept apart from the close because the close reads these same outputs as
 * reference scripts, and a transaction may not both spend and read one.
 */
export async function buildStoreSweep(
  builder: TxBuilder,
  fetcher: IFetcher,
  loaded: Loaded,
  signers: string[],
  payer: Payer,
): Promise<BuiltTx> {
  if (!loaded.control.record.closed) throw new Refused("not closed", "The store is swept only after the account closes.");
  const members = loaded.signers.members.filter((k) => signers.includes(k)).length;
  if (members < loaded.signers.threshold) throw new Refused("only the team removes a reference script", "Sweeping the store needs the signers' threshold.");
  const { scripts } = loaded;
  const held = await utxosAt(fetcher, scripts.addresses.store);
  if (held.length === 0) throw new Refused("nothing stored", "The store is already empty.");
  const total = new Map<string, bigint>();
  for (const u of held) for (const [unit, q] of valueOf(u)) total.set(unit, (total.get(unit) ?? 0n) + q);
  const store = scripts.scripts.store;
  return builder.build(
    [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      // One script for every input: the witness set holds it once.
      held.map((utxo) => spend.plutus({ utxo, script: { code: store.code, version: store.version }, redeemer: { data: UNIT } })),
      output({ address: loaded.terms.record.returnAddress, value: Object.fromEntries(total) }),
    ],
    { payer },
  );
}
