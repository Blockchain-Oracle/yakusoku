// Vesting: the library's linear vesting, made from a payment out of the
// wallet. Its locker is always `return_to_account(A)`, so what is recovered
// after the recovery date can only come home; the beneficiary claims with the
// library's own parts.

import {
  type BuiltTx,
  collateral,
  type IFetcher,
  mConStr0,
  metadata,
  minCoin,
  output,
  type PartEntry,
  referenceInput,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  cancelParts,
  claimParts,
  requiredRemainder,
  sortVestingBundle,
  type VestingDatum,
  vestingDatumToData,
  walletDepositRedeemer,
} from "@contracts-library/meshjs";
import type { Credential } from "@contracts-library/meshjs";

import { ownCollateral } from "./collateral.js";
import { fromStore, ruleScript } from "./create.js";
import { assetOf, bytes, constr, credentialOf, decode, decodeEach, int, list, unitOf, type AssetClass } from "./data.js";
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

/** A custom cliff breaks the relationship between elapsed time and the
 * locked amount. Retain the plan start and requested share in the signed
 * record. Both amounts and unlock times are enforced by the outputs. */
export function vestingPlanPart(start: number, cliffBps: number) {
  return metadata({ metadataLabel: 0x594b5643, value: ["yakusoku-cliff-v1", String(start), String(cliffBps)] });
}

/** Round each first unlock down to whole base units. The linear output
 * always holds the exact remainder. Without a custom share use elapsed time. */
export function vestingPayouts(loaded: Loaded, t: VestingTerms & { cliff?: number | null; cliffBps?: number }): Payout[] {
  const cliff = t.cliff ?? null;
  const share = t.cliffBps;
  if (
    share !== undefined &&
    (cliff === null ||
      ![t.start, cliff, t.end, t.recovery].every(Number.isSafeInteger) ||
      t.start <= 0 ||
      cliff < t.start + 1000 ||
      t.end - cliff <= 1000 ||
      !Number.isInteger(share) ||
      share < 1 ||
      share > 9999)
  )
    throw new Refused("a vesting's dates", "Choose a valid cliff and an unlock between 0.01% and 99.99%.");
  if (cliff === null || cliff <= t.start) return [vestingPayout(loaded, t)];
  if (!(cliff < t.end)) throw new Refused("a vesting's dates", "The cliff comes before the end.");
  const numerator = share === undefined ? BigInt(cliff - t.start) : BigInt(share);
  const denominator = share === undefined ? BigInt(t.end - t.start) : 10_000n;
  const atCliff = t.amounts.map((a) => ({ asset: a.asset, total: (a.total * numerator) / denominator }));
  if (share !== undefined && atCliff.some((a) => a.total < 1n))
    throw new Refused("nothing to pay", "The first unlock must release at least one base unit of each asset.");
  const rest = t.amounts.map((a, i) => ({ asset: a.asset, total: a.total - atCliff[i]!.total }));
  const out: Payout[] = [];
  if (atCliff.some((a) => a.total > 0n))
    out.push(vestingPayout(loaded, { ...t, amounts: atCliff.filter((a) => a.total > 0n), start: cliff - 1_000, end: cliff }));
  out.push(vestingPayout(loaded, { ...t, amounts: rest, start: cliff }));
  return out;
}

/** Every vesting the account made that still holds something. */
export async function loadVestings(fetcher: IFetcher, loaded: Loaded): Promise<Vesting[]> {
  const home = loaded.scripts.scripts.home.hash;
  return decodeEach(await utxosAt(fetcher, loaded.scripts.addresses.vesting), (u) => ({ utxo: u, record: vestingOf(u.output.plutusData!) })).filter(
    (v) => v.record.locker.kind === "script" && v.record.locker.hash === home,
  );
}

/**
 * Several library vestings in one transaction: each of the library's claim or
 * cancel parts carries its own `validity({ from })`, and a transaction holds
 * one interval. Their own intervals go and one from `validFrom` stays.
 */
function oneInterval(parts: PartEntry[], validFrom: number): PartEntry[] {
  const flat = (p: PartEntry): PartEntry[] => (Array.isArray(p) ? p.flatMap(flat) : [p]);
  const isValidity = (p: PartEntry) => !!p && typeof p === "object" && (p as { kind?: string }).kind === "validity";
  return [...parts.flatMap(flat).filter((p) => !isValidity(p)), validity({ from: validFrom })];
}

type MinimumParams = Parameters<typeof minCoin>[1];

/** Use the same output shape and network parameters as buildPayment. */
export function scheduleOutputMinimum(payout: Payout, params: MinimumParams): bigint {
  return minCoin(output({ address: payout.address, value: payout.assets, datum: payout.datum }), params);
}

/** The library defaults to 1.5 ADA. An inline datum with tokens can need
 * more. A completed part has no continuing output and keeps nothing. */
export function vestingClaimFloor(v: Vesting, validFrom: number, params: MinimumParams): bigint {
  const remainder = requiredRemainder(v.record, validFrom);
  if (remainder.length === 0) return 0n;
  const assets = Object.fromEntries(remainder.map(a => [a.policyId + a.assetName || "lovelace", a.total]));
  const minimum = scheduleOutputMinimum({
    address: v.utxo.output.address,
    assets,
    datum: { type: "inline", data: vestingDatumToData(v.record) },
  }, params);
  return minimum > 1_500_000n ? minimum : 1_500_000n;
}

function vestingClaimParts(v: Vesting, validFrom: number, params: MinimumParams) {
  const floor = vestingClaimFloor(v, validFrom, params);
  return claimParts({ vestingUtxo: v.utxo, datum: v.record, validFrom, minUtxoLovelace: floor });
}

/** The beneficiary takes what has vested; the rest stays locked. */
export async function buildVestingClaim(builder: TxBuilder, v: Vesting, beneficiary: TxWallet, from: number): Promise<BuiltTx> {
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  if (validFrom <= v.record.startTime) throw new Refused("nothing vested yet", "This vesting has not started.");
  const col = await ownCollateral(beneficiary);
  const { params } = await builder.chain();
  return builder.build(
    [vestingClaimParts(v, validFrom, params), col.part],
    { payer: beneficiary, canSelect: col.canSelect },
  );
}

/** The beneficiary takes what has vested from several parts at once (a cliff's lock and its linear part). */
export async function buildVestingClaims(builder: TxBuilder, vs: Vesting[], beneficiary: TxWallet, from: number): Promise<BuiltTx> {
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const open = vs.filter((v) => validFrom > v.record.startTime);
  if (open.length === 0) throw new Refused("nothing vested yet", "This vesting has not started.");
  const col = await ownCollateral(beneficiary);
  const { params } = await builder.chain();
  return builder.build(
    [oneInterval(open.map((v) => vestingClaimParts(v, validFrom, params)), validFrom), col.part],
    { payer: beneficiary, canSelect: col.canSelect },
  );
}

/** What of a vesting part has vested at `time`, per unit, by the library's straight line. */
export function vestedAt(v: Vesting, time: number): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const { startTime: s, endTime: e } = v.record;
  for (const a of v.record.vesting) {
    const unit = a.policyId === "" ? "lovelace" : a.policyId + a.assetName;
    const q = time <= s ? 0n : time >= e ? a.total : (a.total * BigInt(time - s)) / BigInt(e - s);
    out.set(unit, q);
  }
  return out;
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
  const col = await ownCollateral(payer);
  return builder.build(
    [
      oneInterval(
        vestings.map((v, i) =>
          cancelParts({
            vestingUtxo: v.utxo,
            datum: v.record,
            validFrom,
            // One withdrawal of the locker covers every vesting it recovers.
            authorizer: i === 0 ? { scriptCbor: home.code, version: "V3" } : { manual: true },
          }),
        ),
        validFrom,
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
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}
