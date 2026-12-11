// Seasons (`claims(A)`): a reward campaign or the holders' revenue share. A
// season holds a budget and two Merkle Patricia Forestry roots: what each
// claimant is entitled to (cumulative, posted by the team with a dispute
// window) and what each has claimed. Anyone pushes a claim for a claimant;
// after the end, anyone sends what is left home.
//
// `revenue_in(A)` is the door revenue comes through: anyone sweeps it, the
// terms' share into the revenue season's pot and the rest into the wallet.

import type { Trie } from "@aiken-lang/merkle-patricia-forestry";
import { addressToData, vestingDatumToData } from "@contracts-library/meshjs";
import {
  type BuiltTx,
  collateral,
  type Data,
  type IFetcher,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  minCoin,
  mint,
  output,
  type PartEntry,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { ownCollateral } from "./collateral.js";
import { teamParts } from "./control.js";
import {
  type AssetClass,
  assetOf,
  assetToData,
  bytes,
  constr,
  decode,
  int,
  outRefToData,
  RECOVERY_AFTER,
  type Release,
  releaseOf,
  releaseToData,
  seedName,
  toData,
  unitOf,
  decodeEach,
  onlyTokenOf,
} from "./data.js";
import { homeParts } from "./deposit.js";
import { type ListEntry, keyOf, paymentCredentialOf, rootOf, treeOf, valueOfAmount } from "./keys.js";
import { type Payout, Refused } from "./pay.js";
import { batches, buildStoreScripts, byReference, type StoredScripts } from "./refs.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";

export type SeasonDatum = {
  asset: AssetClass;
  /** Root of what each claimant is entitled to, cumulative. */
  entitled: string;
  /** Root of what each has claimed. */
  claimed: string;
  /** When the current entitlement root was posted: claims wait `window` after it. */
  postedAt: number;
  window: number;
  /** After this, anyone sends what is left home. */
  ends: number;
  release: Release;
  /** Lovelace held only to keep the output alive. */
  reserve: bigint;
};

export const seasonToData = (d: SeasonDatum) =>
  mConStr0([assetToData(d.asset), d.entitled, d.claimed, d.postedAt, d.window, d.ends, releaseToData(d.release), d.reserve]);

export function seasonOf(cbor: string): SeasonDatum {
  const f = constr(decode(cbor), "season").fields;
  return {
    asset: assetOf(f[0]!),
    entitled: bytes(f[1]!),
    claimed: bytes(f[2]!),
    postedAt: Number(int(f[3]!)),
    window: Number(int(f[4]!)),
    ends: Number(int(f[5]!)),
    release: releaseOf(f[6]!),
    reserve: int(f[7]!),
  };
}

const EMPTY_ROOT = "00".repeat(32);
const Action = {
  post: (root: string) => mConStr0([root]),
  topUp: () => mConStr2([]),
  close: () => mConStr3([]),
};

/** The transactions that store the season and revenue scripts at the account's store, once (none when stored). */
export function seasonStoreSteps(loaded: Loaded, stored: StoredScripts) {
  const { claims, revenueIn } = loaded.scripts.scripts;
  return batches([claims, revenueIn].filter((s) => !stored.has(s.hash))).map((scripts) => ({
    name: `season store: ${scripts.map((x) => x.name).join(", ")}`,
    build: (builder: TxBuilder, payer: Payer) => buildStoreScripts(builder, loaded.scripts.addresses.store, scripts, payer),
  }));
}

export type SeasonTerms = {
  asset: AssetClass;
  /** The first entitlements (empty for a revenue season, which fills as revenue comes in). */
  entitled: ListEntry[];
  window: number;
  ends: number;
  release: Release;
  /** What the account puts in: the budget, in `asset`. */
  budget: bigint;
  reserve: bigint;
};

/**
 * The payouts and parts that open a season, for `buildPayment`: the season,
 * with its budget, its first root and its NFT (named from the wallet's own
 * UTxO, which the payment spends), signed by the team. `postedAt` must be the
 * payment's `until`: the first root gets a dispute window like any post.
 */
export async function seasonOpening(
  loaded: Loaded,
  stored: StoredScripts,
  terms: SeasonTerms,
  postedAt: number,
  signers: string[],
): Promise<{ payouts: Payout[]; parts: PartEntry; name: string; root: string }> {
  if (!loaded.wallet) throw new Error("The account is closed");
  if (!(terms.window > 0)) throw new Refused("a season's window", "Claims wait a while after each post, so a wrong list can be replaced.");
  if (terms.ends <= postedAt + terms.window) throw new Refused("a season's end", "A season ends after its first window.");
  if (terms.release.kind === "vested" && !(terms.release.start < terms.release.end)) throw new Refused("a vesting's dates", "A vesting starts before it ends.");
  const keys = new Set(terms.entitled.map((e) => keyOf(e.address).toString("hex")));
  if (keys.size !== terms.entitled.length) throw new Refused("a season's list", "An address appears twice: merge its entries.");
  const seed = { txHash: loaded.wallet.utxo.input.txHash, outputIndex: loaded.wallet.utxo.input.outputIndex };
  const name = seedName(seed);
  const script = loaded.scripts.scripts.claims;
  const root = rootOf(await treeOf(terms.entitled));
  const unit = unitOf(terms.asset);
  const assets: Record<string, bigint> = { lovelace: terms.reserve };
  assets[unit] = (assets[unit] ?? 0n) + terms.budget;
  const datum: SeasonDatum = {
    asset: terms.asset,
    entitled: root,
    claimed: EMPTY_ROOT,
    postedAt,
    window: terms.window,
    ends: terms.ends,
    release: terms.release,
    reserve: terms.reserve,
  };
  return {
    payouts: [
      {
        address: loaded.scripts.addresses.claims,
        assets,
        keeps: { [script.hash + name]: 1n },
        datum: { type: "inline", data: seasonToData(datum) },
      },
    ],
    parts: [
      teamParts(loaded, signers, "only the team opens a season"),
      byReference(
        mint.plutus({
          script: { code: script.code, version: script.version },
          redeemer: { data: mConStr0([outRefToData(seed.txHash, seed.outputIndex)]) },
          assets: { [name]: 1n },
        }),
        stored,
      ),
    ],
    name,
    root,
  };
}

export type Season = { utxo: UTxO; name: string; datum: SeasonDatum };

export async function loadSeasons(fetcher: IFetcher, loaded: Loaded): Promise<Season[]> {
  const policy = loaded.scripts.scripts.claims.hash;
  // A real season holds exactly its NFT, which only the team's opening mints.
  return decodeEach(await utxosAt(fetcher, loaded.scripts.addresses.claims), (u) => {
    const name = onlyTokenOf(u, policy);
    return name === null ? null : { utxo: u, name, datum: seasonOf(u.output.plutusData!) };
  });
}

function spendSeason(loaded: Loaded, stored: StoredScripts, season: Season, redeemer: Data): PartEntry {
  const script = loaded.scripts.scripts.claims;
  return byReference(spend.plutus({ utxo: season.utxo, script: { code: script.code, version: script.version }, redeemer: { data: redeemer } }), stored);
}

const slotStart = (builder: TxBuilder, t: number) => builder.timeAt(builder.slotAt(t));

/**
 * The team posts the full entitlement list again (cumulative: what each is
 * owed in all, not what is new). Claims wait the season's window after it;
 * posting again inside the window replaces a wrong list before it pays.
 */
export async function buildSeasonPost(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  season: Season,
  entitled: ListEntry[],
  signers: string[],
  payer: TxWallet,
  from: number,
): Promise<{ tx: BuiltTx; root: string; postedAt: number }> {
  const root = rootOf(await treeOf(entitled));
  const lower = slotStart(builder, from);
  const upper = slotStart(builder, lower + 4 * 60_000);
  const next = { ...season.datum, entitled: root, postedAt: upper };
  const col = await ownCollateral(payer);
  const tx = await builder.build(
    [
      teamParts(loaded, signers, "only the team posts a root"),
      spendSeason(loaded, stored, season, Action.post(root)),
      output({ address: season.utxo.output.address, value: Object.fromEntries(valueOf(season.utxo)), datum: { type: "inline", data: seasonToData(next) } }),
      validity({ from: lower, until: upper }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
  return { tx, root, postedAt: upper };
}

/**
 * A season's two lists and their trees, built once and kept in step with the
 * claims built from them: what each claimant is entitled to (as last posted)
 * and what each has claimed.
 */
export type SeasonBook = { entitled: Map<string, bigint>; claimed: Map<string, bigint>; entitledTree: Trie; claimedTree: Trie };

export async function seasonBook(entitled: ListEntry[], claimed: ListEntry[] = []): Promise<SeasonBook> {
  return {
    entitled: new Map(entitled.map((e) => [e.address, e.amount])),
    claimed: new Map(claimed.map((e) => [e.address, e.amount])),
    entitledTree: await treeOf(entitled),
    claimedTree: await treeOf(claimed),
  };
}

/** What a claimant can claim now: entitled minus claimed. */
export const dueTo = (book: SeasonBook, address: string) => (book.entitled.get(address) ?? 0n) - (book.claimed.get(address) ?? 0n);

/**
 * Pays `claimant` what they are due, straight to their address (tagged with
 * the season's output reference) or into a vesting for them, and records it
 * in the claimed tree. Anyone may submit; the submitter pads the minimum ada.
 */
export async function buildSeasonClaim(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  season: Season,
  book: SeasonBook,
  claimant: string,
  payer: TxWallet,
  from: number,
): Promise<{ tx: BuiltTx; paid: bigint }> {
  const d = season.datum;
  const lower = slotStart(builder, from);
  if (lower < d.postedAt + d.window)
    throw new Refused("the dispute window is open", `Claims open ${new Date(d.postedAt + d.window).toISOString()}, once the posted list has stood its window.`);
  if (lower >= d.ends) throw new Refused("the season has ended", "This season has ended: what is left goes home.");
  if (rootOf(book.entitledTree) !== d.entitled) throw new Error("This list isn't the one posted: load the season's latest list");
  if (rootOf(book.claimedTree) !== d.claimed) throw new Error("Someone claimed since: load what was claimed");
  const entitled = book.entitled.get(claimant);
  if (entitled === undefined) throw new Refused("not in the entitlement tree", `${claimant} isn't on this season's list.`);
  const claimed = book.claimed.get(claimant) ?? 0n;
  const due = entitled - claimed;
  if (due <= 0n) throw new Refused("nothing more to claim", "Everything this claimant is owed has been claimed.");
  const key = keyOf(claimant);
  const entitledProof = await book.entitledTree.prove(key);
  const claimedProof = await book.claimedTree.prove(key, claimed === 0n);
  if (claimed > 0n) await book.claimedTree.delete(key);
  await book.claimedTree.insert(key, valueOfAmount(entitled));
  try {
    const { params } = await builder.chain();
    const unit = unitOf(d.asset);
    const value: Record<string, bigint> = { [unit]: due };
    const [at, datum] =
      d.release.kind === "atOnce"
        ? [claimant, { type: "inline" as const, data: outRefToData(season.utxo.input.txHash, season.utxo.input.outputIndex) }]
        : [
            loaded.scripts.addresses.vesting,
            {
              type: "inline" as const,
              data: vestingDatumToData({
                beneficiary: paymentCredentialOf(claimant),
                locker: { kind: "script", hash: loaded.scripts.scripts.home.hash },
                vesting: [{ policyId: d.asset.policy, assetName: d.asset.name, total: due }],
                startTime: d.release.start,
                endTime: d.release.end,
                recoveryTime: d.release.end + RECOVERY_AFTER,
              }),
            },
          ];
    const min = minCoin(output({ address: at, value, datum }), params);
    if ((value.lovelace ?? 0n) < min) value.lovelace = min;
    const left = valueOf(season.utxo);
    left.set(unit, (left.get(unit) ?? 0n) - due);
    const redeemer = mConStr1([
      addressToData(claimant),
      entitled,
      claimed,
      toData(decode(entitledProof.toCBOR().toString("hex"))),
      toData(decode(claimedProof.toCBOR().toString("hex"))),
    ]);
    const col = await ownCollateral(payer);
    const tx = await builder.build(
      [
        referenceInput({ utxo: loaded.control.utxo }),
        spendSeason(loaded, stored, season, redeemer),
        output({ address: at, value, datum }),
        output({
          address: season.utxo.output.address,
          value: Object.fromEntries([...left].filter(([, q]) => q > 0n)),
          datum: { type: "inline", data: seasonToData({ ...d, claimed: rootOf(book.claimedTree) }) },
        }),
        // It must land by the end: its whole window sits before it.
        validity({ from: lower, until: slotStart(builder, Math.min(lower + 4 * 60_000, d.ends)) }),
        col.part,
      ],
      { payer, canSelect: col.canSelect },
    );
    book.claimed.set(claimant, entitled);
    return { tx, paid: due };
  } catch (e) {
    // Put the claimed tree back: the claim wasn't built.
    await book.claimedTree.delete(key);
    if (claimed > 0n) await book.claimedTree.insert(key, valueOfAmount(claimed));
    throw e;
  }
}

/** Anyone adds to a season's budget (a sponsor, or the account outside a payment). */
export async function buildSeasonTopUp(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  season: Season,
  add: Record<string, bigint>,
  payer: TxWallet,
): Promise<BuiltTx> {
  const value = valueOf(season.utxo);
  for (const [unit, q] of Object.entries(add)) value.set(unit, (value.get(unit) ?? 0n) + q);
  const col = await ownCollateral(payer);
  return builder.build(
    [
      spendSeason(loaded, stored, season, Action.topUp()),
      output({ address: season.utxo.output.address, value: Object.fromEntries(value), datum: { type: "inline", data: seasonToData(season.datum) } }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}

/** After the end, anyone sends what is left home; the season's NFT burns. */
export async function buildSeasonClose(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  season: Season,
  payer: TxWallet,
  from: number,
): Promise<BuiltTx> {
  const lower = slotStart(builder, from);
  if (lower < season.datum.ends) throw new Refused("the season is still running", "A season comes home only after it ends.");
  const script = loaded.scripts.scripts.claims;
  const left = valueOf(season.utxo);
  left.delete(script.hash + season.name);
  const col = await ownCollateral(payer);
  return builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      spendSeason(loaded, stored, season, Action.close()),
      byReference(
        mint.plutus({ script: { code: script.code, version: script.version }, redeemer: { data: mConStr1([]) }, assets: { [season.name]: -1n } }),
        stored,
      ),
      homeParts(loaded, left),
      validity({ from: lower, until: slotStart(builder, lower + 4 * 60_000) }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}

/** What waits at the revenue door. */
export const loadRevenue = (fetcher: IFetcher, loaded: Loaded) => utxosAt(fetcher, loaded.scripts.addresses.revenue);

/**
 * Anyone sweeps the revenue waiting at the door: the terms' share of the
 * revenue season's asset into its pot, everything else into the wallet.
 */
export async function buildRevenueSweep(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  waiting: UTxO[],
  pot: Season,
  payer: TxWallet,
): Promise<{ tx: BuiltTx; toPot: bigint; home: Map<string, bigint> }> {
  const revenue = loaded.terms.record.revenue;
  if (!revenue) throw new Refused("no revenue share", "This account doesn't share revenue.");
  if (pot.name !== revenue.season) throw new Error("That season isn't the one the terms name for revenue");
  if (waiting.length === 0) throw new Error("No revenue is waiting");
  const unit = unitOf(pot.datum.asset);
  const swept = new Map<string, bigint>();
  for (const u of waiting) for (const [k, q] of valueOf(u)) swept.set(k, (swept.get(k) ?? 0n) + q);
  const toPot = ((swept.get(unit) ?? 0n) * BigInt(revenue.share)) / 10_000n;
  const home = new Map(swept);
  home.set(unit, (home.get(unit) ?? 0n) - toPot);
  const into = valueOf(pot.utxo);
  into.set(unit, (into.get(unit) ?? 0n) + toPot);
  const door = loaded.scripts.scripts.revenueIn;
  const col = await ownCollateral(payer);
  const tx = await builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      byReference(
        waiting.map((u) => spend.plutus({ utxo: u, script: { code: door.code, version: door.version }, redeemer: { data: mConStr0([]) } })),
        stored,
      ),
      spendSeason(loaded, stored, pot, Action.topUp()),
      output({ address: pot.utxo.output.address, value: Object.fromEntries(into), datum: { type: "inline", data: seasonToData(pot.datum) } }),
      homeParts(loaded, home),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
  return { tx, toPot, home };
}
