// Membership seasons: the account as the issuer of the library's
// event-triggered bond on a CIP-113 core, and the account as a member.
//
// - `bond_admin(A)` is the bond's issuer and vault authority. Each bond's ids
//   (vault NFT policy, vault, coupon policy, the core's registry and
//   certificate address) are written once, with the team's approval, into a
//   record named from a seed; every issuer action names its record.
// - Opening a vault is an account payment: the wallet funds the vault, and the
//   vault NFT is named from the wallet's own UTxO, which the payment spends.
// - Joining is an account payment too: the wallet pays the principal into a
//   vault and the certificate lands at the core's certificate address, owned
//   by `team_auth(A)`, so moving or claiming it takes the team's signatures.

import {
  applyBond,
  type Bond,
  bondDepositParts,
  certificateDatumToData,
  type CoreDeployment,
  createVaultParts,
  plbAddress,
  registerParts,
  type RegistryNode,
  scriptHashOf,
  stepName,
  vaultAddress,
  vaultDatumToData,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  certificate,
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
  type UTxO, validity,
} from "@meshsdk/core";

import { registeredModules } from "./registration.js";
import { teamParts } from "./control.js";
import { outRefToData, seedName } from "./data.js";
import { type Payout, Refused } from "./pay.js";
import { batches, buildStoreScripts, byReference, type StoredScripts, storedScripts } from "./refs.js";
import { type AccountScripts, named, type OutRef, type Script, scriptAddress } from "./scripts.js";
import type { Loaded } from "./state.js";

/** A season's terms: the refundable joining price, the step length, the points per step. */
export type BondTerms = { principal: number; interval: number; amounts: number[]; reserve: bigint };

/** What re-derives a bond: its record's seed and its terms. */
export type BondRef = { seed: OutRef; terms: BondTerms };

export function deriveBond(account: AccountScripts, deployment: CoreDeployment, ref: BondRef) {
  const admin = account.scripts.bondAdmin;
  const bond = applyBond(deployment, {
    principal: ref.terms.principal,
    interval: ref.terms.interval,
    amounts: ref.terms.amounts,
    issuer: { kind: "script", hash: admin.hash },
    // Each vault is named from its own seed when it opens (see `vaultParts`);
    // the library wants a name here, so the record's stands in.
    vaultNftName: seedName(ref.seed),
  });
  const name = seedName(ref.seed);
  return {
    ref,
    bond,
    name,
    recordUnit: admin.hash + name,
    recordAddress: scriptAddress(admin.hash, null, account.settings.networkId),
    vaultAddress: vaultAddress(bond),
    /** The stake credential that owns the account's own certificates: `team_auth(A)`. */
    memberStake: account.scripts.teamAuth.hash,
    /** Where the account's own certificates sit: the core's address, staked to `team_auth(A)`. */
    memberAddress: plbAddress(deployment, account.scripts.teamAuth.hash, true),
    /** The bond's scripts the account's store holds (see `bondStoreSteps`). */
    stored: new Map() as StoredScripts,
  };
}

export type AccountBond = ReturnType<typeof deriveBond>;

/**
 * The bond's own scripts. The account, as issuer, publishes them once at its
 * store: every join (ours or any member's) and the registration read them from
 * there, which keeps a join inside an account payment well under 16 KB.
 */
export function bondStoredScripts(b: AccountBond): Script[] {
  const x = b.bond;
  return [
    named(x.vault, "vault"),
    named(x.issuanceMint, "certificates"),
    named(x.issuance, "issuance"),
    named(x.couponPolicy, "coupons"),
    named(x.vaultNft, "vault NFT"),
  ];
}

export function bondStoreSteps(b: AccountBond, store: string) {
  return batches(bondStoredScripts(b)).map((scripts) => ({
    name: `bond store: ${scripts.map((s) => s.name).join(", ")}`,
    build: (builder: TxBuilder, payer: Payer) => buildStoreScripts(builder, store, scripts, payer),
  }));
}

/** The bond with what sits at the account's store. */
export async function withBondScripts(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, loaded: Loaded, b: AccountBond): Promise<AccountBond> {
  const all = await storedScripts(fetcher, loaded.scripts.addresses.store);
  const mine = new Set(bondStoredScripts(b).map((s) => s.hash));
  return { ...b, stored: new Map([...all].filter(([hash]) => mine.has(hash))) };
}

const plutus = (s: { code: string; version: "V1" | "V2" | "V3" }) => ({ code: s.code, version: s.version });

function recordToData(b: Bond, d: CoreDeployment, reserve: bigint) {
  return mConStr0([b.vaultNftCs, b.vaultHash, b.cntPolicy, d.core.registryNodeCs, d.core.programmableLogicBaseCred.hash, reserve]);
}

const BondAction = {
  register: (name: string) => mConStr0([name]),
  createVault: (name: string, seed: OutRef) => mConStr1([name, outRefToData(seed.txHash, seed.outputIndex)]),
};

/**
 * Opens a season's bond: its record (minted by `bond_admin(A)`, named from the
 * seed, which is spent here), and the stake credentials the bond's modules
 * run as. Signed by the team.
 */
export async function buildBondOpen(
  builder: TxBuilder,
  loaded: Loaded,
  deployment: CoreDeployment,
  seed: UTxO,
  terms: BondTerms,
  signers: string[],
  payer: Payer,
  window?:{from:number;until:number},
  registry?:Parameters<typeof registeredModules>[0],
): Promise<{ tx: BuiltTx; bond: AccountBond }> {
  const admin = loaded.scripts.scripts.bondAdmin;
  const bond = deriveBond(loaded.scripts, deployment, { seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex }, terms });
  const credentials = [...new Set(bond.bond.withdrawCredentials.map(s=>scriptHashOf(s)))];
  const active = registry ? await registeredModules(registry, credentials, loaded.scripts.addresses.wallet.startsWith("addr_test")?0:1) : new Set<string>();
  const tx = await builder.build(
    [
      window ? validity(window) : [],
      teamParts(loaded, signers, "only the team opens a bond"),
      spend.pubKey({ utxo: seed }),
      mint.plutus({
        script: plutus(admin),
        redeemer: { data: mConStr0([outRefToData(seed.input.txHash, seed.input.outputIndex)]) },
        assets: { [bond.name]: 1n },
      }),
      output({
        address: bond.recordAddress,
        value: { [bond.recordUnit]: 1n },
        datum: { type: "inline", data: recordToData(bond.bond, deployment, terms.reserve) },
      }),
      credentials.filter(hash=>!active.has(hash)).map(hash =>
        certificate.legacyStakeRegistration({ stake: { type: "SCRIPT", value: hash } }),
      ),
    ],
    { payer },
  );
  return { tx, bond };
}

/** The bond's record UTxO. */
export async function bondRecord(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, bond: AccountBond): Promise<UTxO> {
  const u = (await fetcher.fetchAddressUTxOs(bond.recordAddress)).find((x) => x.output.amount.some((a) => a.unit === bond.recordUnit));
  if (!u) throw new Error("The bond's record is not on chain");
  return u;
}

/** Inserts the bond's certificate policy into the core's registry, as its issuer. Signed by the team. */
export async function buildBondRegister(
  builder: TxBuilder,
  loaded: Loaded,
  deployment: CoreDeployment,
  bond: AccountBond,
  record: UTxO,
  covering: { utxo: UTxO; node: RegistryNode },
  signers: string[],
  payer: Payer,
  window?:{from:number;until:number},
): Promise<BuiltTx> {
  // A register insertion also rewrites the predecessor. A populated next
  // pointer can make either inline datum too large for the SDK's fixed 2 ADA.
  const { params } = await builder.chain();
  function fundNodes(part: PartEntry): PartEntry {
    if (Array.isArray(part)) return part.map(fundNodes);
    if (!part || typeof part !== "object" || !("kind" in part) || part.kind !== "output") return part;
    const minimum = minCoin(part, params);
    const { amount } = part.output;
    if (BigInt(amount.coin ?? 0) >= minimum) return part;
    return { ...part, output: { ...part.output, amount: { ...amount, coin: minimum.toString() } } };
  }
  const admin = loaded.scripts.scripts.bondAdmin;
  return builder.build(
    [
      window ? validity(window) : [],
      teamParts(loaded, signers, "only the team opens a bond"),
      referenceInput({ utxo: record }),
      byReference(
        fundNodes(registerParts({
          deployment,
          bond: bond.bond,
          covering: covering.utxo,
          coveringNode: covering.node,
          authorizer: { scriptCbor: admin.code, redeemer: BondAction.register(bond.name) },
        })),
        bond.stored,
      ),
    ],
    { payer },
  );
}

/** Parts without the outputs a payout makes instead, and without a validity interval (the payment sets it). */
function except(parts: PartEntry, drop: (p: { kind: string; output?: { address?: string } }) => boolean): PartEntry {
  if (Array.isArray(parts)) return parts.map((p) => except(p, drop)).filter((p) => p !== null) as PartEntry;
  if (parts && typeof parts === "object" && "kind" in parts && drop(parts as never)) return null as unknown as PartEntry;
  return parts;
}

/**
 * A vault opened from the wallet, for `buildPayment`: the wallet funds the
 * vault (`vaultAda`), the vault NFT is named from the wallet's UTxO (spent by
 * the same payment), and `bond_admin(A)` authorises as the vault authority.
 */
export function vaultParts(loaded: Loaded, deployment: CoreDeployment, bond: AccountBond, record: UTxO, vaultAda: bigint) {
  const wallet = loaded.wallet!.utxo;
  const seed = { txHash: wallet.input.txHash, outputIndex: wallet.input.outputIndex };
  const nftName = seedName(seed);
  const view: Bond = { ...bond.bond, config: { ...bond.bond.config, vaultNftName: nftName } };
  const admin = loaded.scripts.scripts.bondAdmin;
  const payout: Payout = {
    address: bond.vaultAddress,
    assets: { lovelace: vaultAda },
    keeps: { [bond.bond.vaultNftCs + nftName]: 1n },
    datum: { type: "inline", data: vaultDatumToData({ cntPolicy: bond.bond.cntPolicy }) },
    label: "vault",
  };
  const parts: PartEntry[] = [
    referenceInput({ utxo: record }),
    byReference(
      except(
        createVaultParts({
          deployment,
          bond: view,
          vaultAda,
          authorizer: { scriptCbor: admin.code, redeemer: BondAction.createVault(bond.name, seed) },
        }),
        (p) => p.kind === "output",
      ),
      bond.stored,
    ),
  ];
  return { payout, parts, nftName };
}

/**
 * The account joins a season, for `buildPayment` with `until: start`: the
 * wallet pays the principal into the vault and the certificate's ada; the
 * certificate (step 0) lands at the member address, owned by `team_auth(A)`.
 * `start` is the certificate's timeline origin and must be the payment's
 * upper validity bound, at a slot start.
 */
export function joinParts(deployment: CoreDeployment, bond: AccountBond, node: UTxO, vault: UTxO, start: number) {
  const certificateUnit = bond.bond.cipPolicy + stepName(0);
  const vaultValue = Object.fromEntries(vault.output.amount.map((a) => [a.unit, BigInt(a.quantity)]));
  const payouts: Payout[] = [
    {
      address: vault.output.address,
      assets: { lovelace: BigInt(bond.bond.config.principal) },
      keeps: vaultValue,
      datum: { type: "inline", data: vaultDatumToData({ cntPolicy: bond.bond.cntPolicy }) },
      label: "vault",
    },
    {
      address: bond.memberAddress,
      assets: { lovelace: 2_000_000n },
      keeps: { [certificateUnit]: 1n },
      datum: { type: "inline", data: certificateDatumToData({ start, commit: null, cntPolicy: bond.bond.cntPolicy }) },
      label: "certificate",
    },
  ];
  const parts = except(
    bondDepositParts({ deployment, bond: bond.bond, node, vault, depositorStakeHash: bond.memberStake, depositorIsScript: true, start }),
    (p) => p.kind === "output" || p.kind === "validity",
  );
  return { payouts, parts: [byReference(parts, bond.stored)], certificateUnit };
}
