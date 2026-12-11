// Milestone grants (`milestone(A)`): a payee's grant paid in tranches as the
// work is delivered. The account funds the whole grant in one payment; enough
// reviewers (or the arbiter) release each tranche against the evidence's
// fingerprint; after the deadline anyone sends what is left home.

import {
  type BuiltTx,
  collateral,
  guard,
  type IFetcher,
  mConStr0,
  mConStr1,
  minCoin,
  output,
  referenceInput,
  serializeAddressObj,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { addressToData, type Credential, credentialToData, sortVestingBundle, vestingDatumToData } from "@contracts-library/meshjs";

import { ownCollateral, networkPart } from "./collateral.js";
import {
  type AssetClass,
  assetOf,
  assetToData,
  bytes,
  constr,
  credentialOf,
  decode,
  int,
  list,
  optionOf,
  outRefToData,
  type PlutusJson,
  RECOVERY_AFTER,
  type Release,
  releaseOf,
  releaseToData,
  toData,
  unitOf,
  decodeEach,
} from "./data.js";
import { homeParts } from "./deposit.js";
import { credentialOfAddress, type Payout, Refused } from "./pay.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";

export type Tranche = { amounts: { asset: AssetClass; total: bigint }[]; release: Release };

export type MilestoneTerms = {
  payee: Credential;
  /** Bech32. */
  payeeAddress: string;
  reviewers: string[];
  reviewersNeeded: number;
  arbiter: string | null;
  /** In order; each tranche's assets in the library's bundle order (ada first). */
  tranches: Tranche[];
  deadline: number;
  reserve: bigint;
};

export const milestoneToData = (m: MilestoneTerms) =>
  mConStr0([
    credentialToData(m.payee),
    addressToData(m.payeeAddress),
    m.reviewers,
    m.reviewersNeeded,
    m.arbiter === null ? mConStr1([]) : mConStr0([m.arbiter]),
    m.tranches.map((t) => mConStr0([t.amounts.map((a) => mConStr0([assetToData(a.asset), a.total])), releaseToData(t.release)])),
    m.deadline,
    m.reserve,
  ]);

export function milestoneOf(cbor: string, networkId: 0 | 1): MilestoneTerms {
  const f = constr(decode(cbor), "milestone").fields;
  return {
    payee: credentialOf(f[0]!),
    payeeAddress: serializeAddressObj(f[1] as Parameters<typeof serializeAddressObj>[0], networkId),
    reviewers: list(f[2]!).map(bytes),
    reviewersNeeded: Number(int(f[3]!)),
    arbiter: optionOf(f[4]!, bytes),
    tranches: list(f[5]!).map((t) => {
      const g = constr(t, "tranche").fields;
      return {
        amounts: list(g[0]!).map((a) => {
          const h = constr(a).fields;
          return { asset: assetOf(h[0]!), total: int(h[1]!) };
        }),
        release: releaseOf(g[1]!),
      };
    }),
    deadline: Number(int(f[6]!)),
    reserve: int(f[7]!),
  };
}

export type Grant = { utxo: UTxO; terms: MilestoneTerms };

export async function loadGrants(fetcher: IFetcher, loaded: Loaded): Promise<Grant[]> {
  const utxos = await utxosAt(fetcher, loaded.scripts.addresses.milestone);
  return decodeEach(utxos, (u) => ({ utxo: u, terms: milestoneOf(u.output.plutusData!, loaded.scripts.settings.networkId) }));
}

/** The library's bundle order for one tranche's assets (byte-wise by policy, then name; ada first). */
function sorted(amounts: Tranche["amounts"]): Tranche["amounts"] {
  return sortVestingBundle(amounts.map((a) => ({ policyId: a.asset.policy, assetName: a.asset.name, total: a.total }))).map((v) => ({
    asset: { policy: v.policyId, name: v.assetName },
    total: v.total,
  }));
}

/**
 * The payout that funds a grant, for `buildPayment`: every tranche plus the
 * reserve, counted for the payee. Refuses what the rules would refuse.
 */
export function milestonePayout(loaded: Loaded, m: MilestoneTerms): Payout {
  if (m.tranches.length === 0) throw new Refused("a grant needs tranches", "A grant pays at least one tranche.");
  const at = credentialOfAddress(m.payeeAddress);
  if (at.kind !== m.payee.kind || at.hash !== m.payee.hash)
    throw new Refused("a grant pays its payee", "A grant pays the person it names, at an address of theirs.");
  if (m.tranches.some((t) => t.amounts.length === 0 || t.amounts.some((a) => a.total <= 0n)))
    throw new Refused("a grant needs tranches", "Each tranche pays something.");
  const reviewers = new Set(m.reviewers);
  if (m.reviewersNeeded <= 0 || m.reviewersNeeded > reviewers.size)
    throw new Refused("reviewers needed", `A grant needs between 1 and ${reviewers.size} reviewers to release a tranche.`);
  if (m.tranches.some((t) => t.release.kind === "vested" && !(t.release.start < t.release.end)))
    throw new Refused("a vesting's dates", "A vested tranche starts before it ends.");
  const terms = { ...m, tranches: m.tranches.map((t) => ({ ...t, amounts: sorted(t.amounts) })) };
  const assets: Record<string, bigint> = {};
  for (const t of terms.tranches) for (const a of t.amounts) assets[unitOf(a.asset)] = (assets[unitOf(a.asset)] ?? 0n) + a.total;
  assets.lovelace = (assets.lovelace ?? 0n) + m.reserve;
  return {
    address: loaded.scripts.addresses.milestone,
    assets,
    payee: m.payee,
    datum: { type: "inline", data: milestoneToData(terms) },
  };
}

const MilestoneAction = {
  release: (evidence: string) => mConStr0([evidence]),
  return: () => mConStr1([]),
};

function trancheValue(t: Tranche): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const a of t.amounts) m.set(unitOf(a.asset), (m.get(unitOf(a.asset)) ?? 0n) + a.total);
  return m;
}

const asValue = (m: Map<string, bigint>) => Object.fromEntries([...m].filter(([, q]) => q > 0n));

/** The grant's record minus its first tranche, kept exactly as on chain otherwise. */
function nextRecord(g: Grant) {
  const j = decode(g.utxo.output.plutusData!) as { constructor: number; fields: PlutusJson[] };
  const tranches = (j.fields[5] as { list: PlutusJson[] }).list.slice(1);
  return toData({ ...j, fields: j.fields.map((f, i) => (i === 5 ? { list: tranches } : f)) } as PlutusJson);
}

/**
 * Releases the grant's next tranche: signed by enough reviewers, or the
 * arbiter. `evidence` is the fingerprint of what was delivered (it is in the
 * redeemer, on chain). The last tranche sends the reserve home.
 */
export async function buildMilestoneRelease(
  builder: TxBuilder,
  loaded: Loaded,
  g: Grant,
  evidence: string,
  signers: string[],
  payer: TxWallet,
  from: number,
): Promise<BuiltTx> {
  const [tranche, ...rest] = g.terms.tranches;
  if (!tranche) throw new Error("This grant has no tranche left");
  const t = g.terms;
  const reviewers = new Set(t.reviewers);
  const arbiter = t.arbiter !== null && signers.includes(t.arbiter);
  if (!arbiter && new Set(signers.filter((k) => reviewers.has(k))).size < t.reviewersNeeded)
    throw new Refused("needs the reviewers or the arbiter", `This tranche needs ${t.reviewersNeeded} of the grant's reviewers, or its arbiter.`);
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const upper = builder.timeAt(builder.slotAt(Math.min(lower + 4 * 60_000, t.deadline)));
  if (upper <= lower) throw new Refused("past the deadline", "The grant's deadline has passed: what is left can only go home.");
  const { params } = await builder.chain();
  const paid = trancheValue(tranche);
  const left = valueOf(g.utxo);
  for (const [unit, q] of paid) left.set(unit, (left.get(unit) ?? 0n) - q);

  // The tranche: at the payee's address tagged with this grant, or into a
  // library vesting for the payee that recovers home.
  let payout;
  if (tranche.release.kind === "atOnce") {
    const value = asValue(paid);
    const tag = { type: "inline" as const, data: outRefToData(g.utxo.input.txHash, g.utxo.input.outputIndex) };
    // The validator asks only that the payout covers the tranche, and that the
    // grant keeps the rest: a token-only tranche's ada comes from the submitter.
    const min = minCoin(output({ address: t.payeeAddress, value, datum: tag }), params);
    if ((value.lovelace ?? 0n) < min) value.lovelace = min;
    payout = output({ address: t.payeeAddress, value, datum: tag });
  } else {
    const record = vestingDatumToData({
      beneficiary: t.payee,
      locker: { kind: "script", hash: loaded.scripts.scripts.home.hash },
      vesting: tranche.amounts.map((a) => ({ policyId: a.asset.policy, assetName: a.asset.name, total: a.total })),
      startTime: tranche.release.start,
      endTime: tranche.release.end,
      recoveryTime: tranche.release.end + RECOVERY_AFTER,
    });
    const value = asValue(paid);
    const min = minCoin(output({ address: loaded.scripts.addresses.vesting, value, datum: { type: "inline", data: record } }), params);
    if ((value.lovelace ?? 0n) < min) value.lovelace = min;
    payout = output({ address: loaded.scripts.addresses.vesting, value, datum: { type: "inline", data: record } });
  }

  const script = loaded.scripts.scripts.milestone;
  const col = await ownCollateral(payer);
  const parts = [
    signers.map((keyHash) => guard.pubKey({ keyHash })),
    networkPart(loaded.scripts.settings.networkId),
    referenceInput({ utxo: loaded.control.utxo }),
    referenceInput({ utxo: loaded.terms.utxo }),
    spend.plutus({ utxo: g.utxo, script: { code: script.code, version: script.version }, redeemer: { data: MilestoneAction.release(evidence) } }),
    payout,
    validity({ from: lower, until: upper }),
    col.part,
  ];
  if (rest.length > 0) {
    return builder.build(
      [...parts, output({ address: g.utxo.output.address, value: asValue(left), datum: { type: "inline", data: nextRecord(g) } })],
      { payer, canSelect: col.canSelect },
    );
  }
  return builder.build([...parts, homeParts(loaded, left)], { payer, canSelect: col.canSelect });
}

/** After the deadline, anyone sends what is left of the grants home. */
export async function buildMilestoneReturn(builder: TxBuilder, loaded: Loaded, grants: Grant[], payer: TxWallet, from: number): Promise<BuiltTx> {
  if (grants.length === 0) throw new Error("No grant to return");
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  if (grants.some((g) => lower <= g.terms.deadline)) throw new Refused("before the deadline", "A grant comes home only after its deadline.");
  const total = new Map<string, bigint>();
  for (const g of grants) for (const [unit, q] of valueOf(g.utxo)) total.set(unit, (total.get(unit) ?? 0n) + q);
  const script = loaded.scripts.scripts.milestone;
  const col = await ownCollateral(payer);
  return builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      grants.map((g) => spend.plutus({ utxo: g.utxo, script: { code: script.code, version: script.version }, redeemer: { data: MilestoneAction.return() } })),
      homeParts(loaded, total),
      validity({ from: lower, until: builder.timeAt(builder.slotAt(lower + 4 * 60_000)) }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}
