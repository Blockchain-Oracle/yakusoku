// Vesting: the library's linear vesting, made from a payment out of the
// wallet. Its locker is always `return_to_account(A)`, so what is recovered
// after the recovery date can only come home; the beneficiary claims with the
// library's own parts.

import {
  type BuiltTx,
  collateral,
  type IFetcher,
  mConStr0,
  output,
  referenceInput,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";
import {
  cancelParts,
  claimParts,
  sortVestingBundle,
  type VestingDatum,
  vestingDatumToData,
  walletDepositRedeemer,
} from "@contracts-library/meshjs";
import type { Credential } from "@contracts-library/meshjs";

import { pickCollateral } from "./collateral.js";
import { fromStore, ruleScript } from "./create.js";
import { assetOf, bytes, constr, credentialOf, decode, int, list, unitOf, type AssetClass } from "./data.js";
import { sameDatum } from "./deposit.js";
import { type Payout, Refused } from "./pay.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";

const UNIT = mConStr0([]);

export type Vesting = { utxo: UTxO; record: VestingDatum };

export type VestingTerms = {
  beneficiary: Credential;
  amounts: { asset: AssetClass; total: bigint }[];
  start: number;
  end: number;
  /** When the account may take back what was never claimed; after `end`. */
  recovery: number;
};

export function vestingOf(cbor: string): VestingDatum {
  const f = constr(decode(cbor), "vesting").fields;
  return {
    beneficiary: credentialOf(f[0]!),
    locker: credentialOf(f[1]!),
    vesting: list(f[2]!).map((a) => {
      const g = constr(a).fields;
      return { policyId: bytes(g[0]!), assetName: bytes(g[1]!), total: int(g[2]!) };
    }),
    startTime: Number(int(f[3]!)),
    endTime: Number(int(f[4]!)),
    recoveryTime: Number(int(f[5]!)),
  };
}

/** The payout that locks a vesting, for `buildPayment`, counted for its beneficiary. */
export function vestingPayout(loaded: Loaded, t: VestingTerms): Payout {
  if (!(t.start < t.end)) throw new Refused("a vesting's dates", "A vesting starts before it ends.");
  if (!(t.recovery > t.end)) throw new Refused("a vesting's dates", "Recovery comes after the vesting ends.");
  const record: VestingDatum = {
    beneficiary: t.beneficiary,
    locker: { kind: "script", hash: loaded.scripts.scripts.home.hash },
    vesting: sortVestingBundle(t.amounts.map((a) => ({ policyId: a.asset.policy, assetName: a.asset.name, total: a.total }))),
    startTime: t.start,
    endTime: t.end,
    recoveryTime: t.recovery,
  };
  const assets: Record<string, bigint> = {};
  for (const a of t.amounts) assets[unitOf(a.asset)] = a.total;
  return {
    address: loaded.scripts.addresses.vesting,
    assets,
    payee: t.beneficiary,
    datum: { type: "inline", data: vestingDatumToData(record) },
  };
}

/** Every vesting the account made that still holds something. */
export async function loadVestings(fetcher: IFetcher, loaded: Loaded): Promise<Vesting[]> {
  const home = loaded.scripts.scripts.home.hash;
  return (await utxosAt(fetcher, loaded.scripts.addresses.vesting))
    .filter((u) => u.output.plutusData)
    .map((u) => ({ utxo: u, record: vestingOf(u.output.plutusData!) }))
    .filter((v) => v.record.locker.kind === "script" && v.record.locker.hash === home);
}

/** The beneficiary takes what has vested; the rest stays locked. */
export async function buildVestingClaim(builder: TxBuilder, v: Vesting, beneficiary: TxWallet, from: number): Promise<BuiltTx> {
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  if (validFrom <= v.record.startTime) throw new Refused("nothing vested yet", "This vesting has not started.");
  return builder.build(
    [claimParts({ vestingUtxo: v.utxo, datum: v.record, validFrom }), collateral({ utxo: await pickCollateral(beneficiary) })],
    { payer: beneficiary },
  );
}

/** After the recovery date, anyone sends what is left of these vestings home. */
export async function buildVestingRecover(
  builder: TxBuilder,
  loaded: Loaded,
  vestings: Vesting[],
  payer: TxWallet,
  from: number,
): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Error("The account's wallet is closed or its script store is missing");
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const late = vestings.find((v) => validFrom < v.record.recoveryTime);
  if (late) throw new Refused("not recoverable yet", `Recovery opens at ${new Date(late.record.recoveryTime).toISOString()}.`);
  const home = loaded.scripts.scripts.home;
  const value = valueOf(loaded.wallet.utxo);
  for (const v of vestings) for (const [unit, q] of valueOf(v.utxo)) value.set(unit, (value.get(unit) ?? 0n) + q);
  const { scripts } = loaded;
  return builder.build(
    [
      vestings.map((v, i) =>
        cancelParts({
          vestingUtxo: v.utxo,
          datum: v.record,
          validFrom,
          // One withdrawal of the locker covers every vesting it recovers.
          authorizer: i === 0 ? { scriptCbor: home.code, version: "V3" } : { manual: true },
        }),
      ),
      referenceInput({ utxo: loaded.control.utxo }),
      scripts.depositors.map((rule) => withdrawal.plutus({ script: ruleScript(loaded, rule), redeemer: { data: UNIT }, amount: 0n })),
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
      collateral({ utxo: await pickCollateral(payer) }),
    ],
    { payer },
  );
}
