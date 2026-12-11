// Airdrops (`airdrop(A)`): a list of claimants paid from K shards. The account
// opens an airdrop in one payment (the shards' NFTs minted beside them); anyone
// pushes a claim, or a batch, against one shard with Merkle Patricia Forestry
// proofs; after the end, anyone sends the shards home.
//
// A list entry is keyed by the claimant's full address (CIP-19 bytes, network
// nibble cleared) and valued by the amount (16 bytes, big-endian), exactly as
// `yakusoku/keys.ak` reads them. The list's fingerprint is the blake2b-256 of
// its canonical text, one `address,amount` line per entry, in list order.

import { Trie } from "@aiken-lang/merkle-patricia-forestry";
import {
  type BuiltTx,
  collateral,
  type IFetcher,
  mConStr0,
  mConStr1,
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
import { blake2b } from "@meshsdk/core-cst";
import { addressToData, vestingDatumToData } from "@contracts-library/meshjs";

import { ownCollateral } from "./collateral.js";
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
import { addressKey, amountValue, type ListEntry, paymentCredentialOf, rootOf, treeOf } from "./keys.js";
import { type Payout, Refused } from "./pay.js";
import { buildStoreScripts, byReference, type StoredScripts } from "./refs.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";

export type AirdropEntry = ListEntry;

export type AirdropTerms = {
  entries: AirdropEntry[];
  asset: AssetClass;
  /** Lovelace each claim's output carries beside the amount (a token's minimum ada; 0 for an ada airdrop). */
  adaEach: bigint;
  release: Release;
  /** Claims close at this time; after it, anyone sends the shards home. */
  endTime: number;
  /** How many shards (each takes one claim per block). */
  shards: number;
  /** Lovelace each shard keeps so it stays alive once every entry is claimed. */
  reserve: bigint;
};

export type AirdropDatum = {
  listHash: string;
  root: string;
  asset: AssetClass;
  adaEach: bigint;
  release: Release;
  endTime: number;
};

export const airdropToData = (d: AirdropDatum) =>
  mConStr0([d.listHash, d.root, assetToData(d.asset), d.adaEach, releaseToData(d.release), d.endTime]);

export function airdropOf(cbor: string): AirdropDatum {
  const f = constr(decode(cbor), "airdrop").fields;
  return {
    listHash: bytes(f[0]!),
    root: bytes(f[1]!),
    asset: assetOf(f[2]!),
    adaEach: int(f[3]!),
    release: releaseOf(f[4]!),
    endTime: Number(int(f[5]!)),
  };
}

/** The list's fingerprint: blake2b-256 of one `address,amount` line per entry, in order. */
export function listHash(entries: AirdropEntry[]): string {
  const text = entries.map((e) => `${e.address},${e.amount}`).join("\n");
  return blake2b.hash(Buffer.from(text, "utf8").toString("hex"), 32);
}

/** The list in `k` shards of consecutive entries, their sizes at most one apart. */
export function shardsOf(entries: AirdropEntry[], k: number): AirdropEntry[][] {
  const out: AirdropEntry[][] = [];
  for (let i = 0; i < k; i++) out.push(entries.slice(Math.floor((i * entries.length) / k), Math.floor(((i + 1) * entries.length) / k)));
  return out;
}

/** A shard NFT's name: the seed's name, then the shard's 2-byte index (`shard_name`). */
/**
 * The most shards one opening holds within mainnet's limits: 40 came to
 * 15,746 bytes and 14.3M memory on the devnet; 45 passes 16,384 bytes.
 */
export const MAX_SHARDS = 40;

export const shardName = (seed: { txHash: string; outputIndex: number }, index: number) => seedName(seed) + index.toString(16).padStart(4, "0");

/** One entry's value out of a shard: its amount and `adaEach`. */
function claimValue(d: { asset: AssetClass; adaEach: bigint }, amount: bigint): Map<string, bigint> {
  const m = new Map<string, bigint>([["lovelace", d.adaEach]]);
  const unit = unitOf(d.asset);
  m.set(unit, (m.get(unit) ?? 0n) + amount);
  return m;
}

const asValue = (m: Map<string, bigint>) => Object.fromEntries([...m].filter(([, q]) => q > 0n));
const add = (into: Map<string, bigint>, from: Map<string, bigint>, sign = 1n) => {
  for (const [unit, q] of from) into.set(unit, (into.get(unit) ?? 0n) + sign * q);
  return into;
};

/** Stores the airdrop script at the account's store, once, so openings and claims read it from there. */
export async function buildAirdropStore(builder: TxBuilder, loaded: Loaded, stored: StoredScripts, payer: Payer): Promise<BuiltTx | null> {
  const script = loaded.scripts.scripts.airdrop;
  if (stored.has(script.hash)) return null;
  return buildStoreScripts(builder, loaded.scripts.addresses.store, [script], payer);
}

export type AirdropOpening = {
  payouts: Payout[];
  parts: PartEntry;
  listHash: string;
  shards: { name: string; entries: AirdropEntry[]; root: string }[];
};

/**
 * The payouts and parts that open an airdrop, for `buildPayment`: K shards
 * from the wallet, each holding its entries (plus `adaEach` per entry and the
 * reserve) and its NFT, named from the wallet's own UTxO (spent by the
 * payment). The signers approve the list as a whole: its count, its total and
 * its fingerprint.
 */
export async function airdropOpening(loaded: Loaded, stored: StoredScripts, terms: AirdropTerms, from: number): Promise<AirdropOpening> {
  if (!loaded.wallet) throw new Error("The account is closed");
  const { entries, shards: k } = terms;
  if (entries.length === 0) throw new Refused("an airdrop's list", "The list is empty.");
  if (entries.some((e) => e.amount <= 0n)) throw new Refused("an airdrop's list", "Every entry pays something.");
  const keys = new Set(entries.map((e) => addressKey(e.address)));
  if (keys.size !== entries.length) throw new Refused("an airdrop's list", "An address appears twice: merge its entries.");
  if (!(k >= 1 && k <= entries.length && k <= 0xffff)) throw new Refused("an airdrop's shards", `Between 1 and ${Math.min(entries.length, 0xffff)} shards.`);
  if (terms.endTime <= from) throw new Refused("an airdrop's end", "An airdrop ends after it opens.");
  if (terms.release.kind === "vested" && !(terms.release.start < terms.release.end)) throw new Refused("a vesting's dates", "A vesting starts before it ends.");
  const seed = { txHash: loaded.wallet.utxo.input.txHash, outputIndex: loaded.wallet.utxo.input.outputIndex };
  const policy = loaded.scripts.scripts.airdrop.hash;
  const hash = listHash(entries);
  const shards = await Promise.all(
    shardsOf(entries, k).map(async (list, i) => ({ name: shardName(seed, i), entries: list, root: rootOf(await treeOf(list)) })),
  );
  const payouts: Payout[] = shards.map((s) => {
    const value = new Map<string, bigint>([["lovelace", terms.reserve]]);
    for (const e of s.entries) add(value, claimValue(terms, e.amount));
    return {
      address: loaded.scripts.addresses.airdrop,
      assets: asValue(value),
      keeps: { [policy + s.name]: 1n },
      datum: {
        type: "inline",
        data: airdropToData({ listHash: hash, root: s.root, asset: terms.asset, adaEach: terms.adaEach, release: terms.release, endTime: terms.endTime }),
      },
    };
  });
  const script = loaded.scripts.scripts.airdrop;
  const parts = byReference(
    mint.plutus({
      script: { code: script.code, version: script.version },
      redeemer: { data: mConStr0([outRefToData(seed.txHash, seed.outputIndex)]) },
      assets: Object.fromEntries(shards.map((s) => [s.name, 1n])),
    }),
    stored,
  );
  return { payouts, parts, listHash: hash, shards };
}

export type Shard = { utxo: UTxO; name: string; datum: AirdropDatum };

export async function loadShards(fetcher: IFetcher, loaded: Loaded): Promise<Shard[]> {
  const policy = loaded.scripts.scripts.airdrop.hash;
  // A real shard holds exactly its NFT, which only the account's opening mints.
  return decodeEach(await utxosAt(fetcher, loaded.scripts.addresses.airdrop), (u) => {
    const name = onlyTokenOf(u, policy);
    return name === null ? null : { utxo: u, name, datum: airdropOf(u.output.plutusData!) };
  });
}

/**
 * A shard's unclaimed entries and their tree, built once (a 100k-entry tree
 * takes seconds) and kept in step with the claims built from it.
 */
export type ShardList = { entries: Map<string, bigint>; tree: Trie };

export async function shardList(unclaimed: AirdropEntry[]): Promise<ShardList> {
  return { entries: new Map(unclaimed.map((e) => [e.address, e.amount])), tree: await treeOf(unclaimed) };
}

/**
 * Pays `claim` (addresses) from one shard, deleting each entry from its tree
 * in order. The list's tree must give the shard's root. Anyone may submit:
 * each entry fixes where its money goes. Once built, the list no longer holds
 * the claimed entries; if the claim is never submitted, load the list again.
 */
export async function buildAirdropClaim(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  shard: Shard,
  list: ShardList,
  claim: string[],
  payer: TxWallet,
  from: number,
): Promise<{ tx: BuiltTx; root: string }> {
  if (claim.length === 0) throw new Error("Nothing to claim");
  const d = shard.datum;
  const { tree } = list;
  if (rootOf(tree) !== d.root) throw new Error("This shard's unclaimed entries don't give its root: someone claimed since; reload what was claimed");
  const missing = claim.find((a) => !list.entries.has(a));
  if (missing) throw new Refused("not on the list", `${missing} has nothing to claim in this shard.`);
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const upper = builder.timeAt(builder.slotAt(Math.min(lower + 4 * 60_000, d.endTime)));
  if (upper <= lower) throw new Refused("the airdrop has ended", "This airdrop has ended: what is left can only go home.");
  const { params } = await builder.chain();

  const deleted: { key: Buffer; amount: bigint }[] = [];
  try {
    const entries = [];
    const payouts = [];
    const left = valueOf(shard.utxo);
    const tag = { type: "inline" as const, data: outRefToData(shard.utxo.input.txHash, shard.utxo.input.outputIndex) };
    for (const address of claim) {
      const amount = list.entries.get(address)!;
      const key = Buffer.from(addressKey(address), "hex");
      const proof = await tree.prove(key);
      await tree.delete(key);
      deleted.push({ key, amount });
      entries.push(mConStr0([addressToData(address), amount, toData(decode(proof.toCBOR().toString("hex")))]));
      const paid = claimValue(d, amount);
      add(left, paid, -1n);
      // The validator asks only that the output covers the entry: any ada its
      // output needs beyond that comes from the submitter.
      const value = asValue(paid);
      const [at, datum] =
        d.release.kind === "atOnce"
          ? [address, tag]
          : [
              loaded.scripts.addresses.vesting,
              {
                type: "inline" as const,
                data: vestingDatumToData({
                  beneficiary: paymentCredentialOf(address),
                  locker: { kind: "script", hash: loaded.scripts.scripts.home.hash },
                  vesting: [{ policyId: d.asset.policy, assetName: d.asset.name, total: amount }],
                  startTime: d.release.start,
                  endTime: d.release.end,
                  recoveryTime: d.release.end + RECOVERY_AFTER,
                }),
              },
            ];
      const min = minCoin(output({ address: at, value, datum }), params);
      if ((value.lovelace ?? 0n) < min) value.lovelace = min;
      payouts.push(output({ address: at, value, datum }));
    }
    const root = rootOf(tree);
    const script = loaded.scripts.scripts.airdrop;
    const col = await ownCollateral(payer);
    const tx = await builder.build(
      [
        referenceInput({ utxo: loaded.control.utxo }),
        byReference(
          spend.plutus({ utxo: shard.utxo, script: { code: script.code, version: script.version }, redeemer: { data: mConStr0([entries]) } }),
          stored,
        ),
        payouts,
        output({ address: shard.utxo.output.address, value: asValue(left), datum: { type: "inline", data: airdropToData({ ...d, root }) } }),
        validity({ from: lower, until: upper }),
        col.part,
      ],
      { payer, canSelect: col.canSelect },
    );
    for (const address of claim) list.entries.delete(address);
    return { tx, root };
  } catch (e) {
    // Put the tree back as it was: the claim wasn't built.
    for (const { key, amount } of deleted.reverse()) await tree.insert(key, Buffer.from(amountValue(amount), "hex"));
    throw e;
  }
}

/** After the end, anyone sends the shards home; their NFTs burn. */
export async function buildAirdropReturn(
  builder: TxBuilder,
  loaded: Loaded,
  stored: StoredScripts,
  shards: Shard[],
  payer: TxWallet,
  from: number,
): Promise<BuiltTx> {
  if (shards.length === 0) throw new Error("No shard to return");
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  if (shards.some((s) => lower <= s.datum.endTime)) throw new Refused("the airdrop is still open", "Shards come home only after the airdrop ends.");
  const policy = loaded.scripts.scripts.airdrop.hash;
  const total = new Map<string, bigint>();
  for (const s of shards) add(total, valueOf(s.utxo));
  for (const s of shards) total.delete(policy + s.name);
  const script = loaded.scripts.scripts.airdrop;
  const plutus = { code: script.code, version: script.version };
  const col = await ownCollateral(payer);
  return builder.build(
    [
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      byReference(
        [
          shards.map((s) => spend.plutus({ utxo: s.utxo, script: plutus, redeemer: { data: mConStr1([]) } })),
          mint.plutus({ script: plutus, redeemer: { data: mConStr1([]) }, assets: Object.fromEntries(shards.map((s) => [s.name, -1n])) }),
        ],
        stored,
      ),
      homeParts(loaded, total),
      validity({ from: lower, until: builder.timeAt(builder.slotAt(lower + 4 * 60_000)) }),
      col.part,
    ],
    { payer, canSelect: col.canSelect },
  );
}
