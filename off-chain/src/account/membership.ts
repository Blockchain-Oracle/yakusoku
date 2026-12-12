// A personal wallet signs its own steps. A fresh chain read, independent of
// any local session, identifies the certificate, coupons and available vault.
import {
  bondDepositParts,
  claimOwnerParts,
  couponName,
  decodeCouponName,
  graduateOwnerParts,
  nodeAddress,
  plbAddress,
  redeemParts,
  stepOfName,
  vaultDatumToData,
  type CertificateDatum,
  type CoreDeployment,
  type RegistryNode,
} from "@contracts-library/meshjs";
import { minCoin, output, deserializeAddress, type TxBuilder, type TxWallet, type UTxO } from "@meshsdk/core";
import { type AccountBond } from "./bond.js";
import { ownCollateral } from "./collateral.js";
import { bytes, constr, credentialOf, decode, decodeEach, int } from "./data.js";
import { Refused } from "./pay.js";
import { byReference } from "./refs.js";

type Fetcher = { fetchAddressUTxOs(address: string): Promise<UTxO[]> };
const ref = (u: UTxO) => u.input.txHash + "#" + u.input.outputIndex;
const ada = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const has = (u: UTxO, unit: string) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1");
const keyOf = (address: string) => {
  const key = deserializeAddress(address).pubKeyHash;
  if (!key) throw new Refused("wallet required", "Choose a wallet with a payment key to receive membership payments.");
  return key;
};

/** Two address reads identify candidate seasons independently of which app
 * minted or transferred a member's certificate and vouchers. */
export async function membershipPolicies(fetcher: Fetcher, deployment: CoreDeployment, address: string) {
  const held = plbAddress(deployment, keyOf(address), false);
  const rows = await Promise.all([held, address].map((a) => fetcher.fetchAddressUTxOs(a)));
  return new Set(rows.flat().flatMap((u) => u.output.amount.filter((a) => a.unit !== "lovelace").map((a) => a.unit.slice(0, 56))));
}

export async function readMembership(fetcher: Fetcher, deployment: CoreDeployment, season: AccountBond, address: string) {
  const { bond } = season;
  const key = address ? keyOf(address) : "";
  const holder = key ? plbAddress(deployment, key, false) : "";
  const [nodes, vaultRows, held, wallet] = await Promise.all(
    [nodeAddress(deployment), season.vaultAddress, holder, address].map((a) => (a ? fetcher.fetchAddressUTxOs(a) : Promise.resolve([]))),
  );
  const node = nodes!.find((u) => has(u, deployment.core.registryNodeCs + bond.cipPolicy));
  const vaults = decodeEach(vaultRows!, (u) => {
    const nft = u.output.amount.find((a) => a.unit.startsWith(bond.vaultNftCs) && a.quantity === "1");
    if (!nft || bytes(constr(decode(u.output.plutusData!)).fields[0]!) !== bond.cntPolicy) return null;
    return { utxo: u, id: nft.unit, ref: ref(u), balance: ada(u) };
  });
  const certificates = decodeEach(held!, (u) => {
    const token = u.output.amount.find((a) => a.unit.startsWith(bond.cipPolicy) && a.quantity === "1");
    if (!token) return null;
    const step = stepOfName(token.unit.slice(56));
    if (step === null || !Number.isInteger(step) || step > bond.config.amounts.length) return null;
    const [s, commit, cnt] = constr(decode(u.output.plutusData!)).fields;
    const start = Number(int(s!));
    if (!Number.isSafeInteger(start) || bytes(cnt!) !== bond.cntPolicy) return null;
    const owner = constr(commit!);
    const datum: CertificateDatum = { start, commit: owner.index === 0 ? credentialOf(owner.fields[0]!) : null, cntPolicy: bond.cntPolicy };
    const mature = step === bond.config.amounts.length;
    const due = start + (mature ? step : step + 1) * bond.config.interval;
    const amount = BigInt(mature ? bond.config.principal : bond.config.amounts[step]!);
    return { utxo: u, ref: ref(u), step, datum, due, mature, amount };
  });
  const coupons = wallet!.flatMap((u) => {
    let amount = 0n;
    for (const a of u.output.amount)
      if (a.unit.startsWith(bond.cntPolicy)) {
        const name = a.unit.slice(56);
        const face = decodeCouponName(name);
        if (!Number.isSafeInteger(face) || face <= 0 || couponName(face) !== name) throw new Error("Unrecognized voucher amount.");
        amount += BigInt(face) * BigInt(a.quantity);
      }
    return amount > 0n ? [{ utxo: u, ref: ref(u), amount }] : [];
  });
  return { key, address, node, vaults, certificates, coupons };
}

/** The opening reserve is a budget constraint. For a redemption the vault must
 * keep the protocol minimum for its actual continuing output, including its NFT. */
export function vaultAvailable(vault: UTxO, season: AccountBond, params: Parameters<typeof minCoin>[1]) {
  const value = Object.fromEntries(vault.output.amount.filter((a) => a.unit !== "lovelace").map((a) => [a.unit, BigInt(a.quantity)]));
  const minimum = minCoin(
    output({
      address: vault.output.address,
      value,
      datum: { type: "inline", data: vaultDatumToData({ cntPolicy: season.bond.cntPolicy }) },
    }),
    params,
  );
  const available = ada(vault) - minimum;
  return available > 0n ? available : 0n;
}

export type MembershipAction =
  | { kind: "join"; vault: string }
  | { kind: "advance" | "retire"; certificate: string }
  | { kind: "redeem"; vault: string; coupons: string[] };

export async function buildMembership(
  builder: TxBuilder,
  fetcher: Fetcher,
  deployment: CoreDeployment,
  season: AccountBond,
  address: string,
  payer: TxWallet,
  action: MembershipAction,
  now: number,
) {
  const { bond } = season;
  if (!address) throw new Error("A receiving wallet is required.");
  const state = await readMembership(fetcher, deployment, season, address);
  const { node, key } = state;
  const { params } = await builder.chain();
  const from = builder.timeAt(builder.slotAt(now));
  function prepare() {
    if (action.kind === "advance" || action.kind === "retire") {
      const pass = state.certificates.find((c) => c.ref === action.certificate);
      if (!pass || !node) throw new Refused("membership changed", "Refresh this membership to find the current certificate.");
      if ((action.kind === "retire") !== pass.mature)
        throw new Refused("wrong step", "Collect each scheduled reward before requesting the deposit back.");
      if (from < pass.due) throw new Refused("not due", "The next membership step opens " + new Date(pass.due).toISOString() + ".");
      const args = { deployment, bond, node, certificate: pass.utxo, couponAddress: address, holderStakeHash: key, validFrom: from };
      const parts = pass.mature
        ? graduateOwnerParts({ ...args, step: pass.step })
        : claimOwnerParts({ ...args, step: pass.step + 1, datum: pass.datum });
      return { parts, amount: pass.amount };
    }
    const vault = state.vaults.find((v) => "vault" in action && v.ref === action.vault);
    if (!vault) throw new Refused("vault changed", "The vault changed. Check its balance again before signing.");
    if (action.kind === "join") {
      if (!node) throw new Refused("season not open", "The issuer needs to register this membership first.");
      const start = builder.timeAt(builder.slotAt(now + 90_000));
      return {
        parts: bondDepositParts({ deployment, bond, node, vault: vault.utxo, depositorStakeHash: key, start }),
        amount: BigInt(bond.config.principal),
      };
    }
    if (action.kind !== "redeem") throw new Error("Choose a membership action.");
    const chosen = state.coupons.filter((c) => action.coupons.includes(c.ref));
    if (!chosen.length || chosen.length !== action.coupons.length)
      throw new Refused("voucher changed", "Refresh before redeeming. Some vouchers are missing or have already been used.");
    const amount = chosen.reduce((sum, c) => sum + c.amount, 0n);
    if (amount > vaultAvailable(vault.utxo, season, params))
      throw new Refused("funding needed", "The vault needs more ADA. You still hold your vouchers.");
    return {
      parts: redeemParts({ deployment, bond, vault: vault.utxo, coupons: chosen.map((c) => c.utxo), payouts: [{ address, amount }] }),
      amount,
    };
  }
  const { parts, amount } = prepare();
  const col = await ownCollateral(payer);
  const tx = await builder.build([byReference(parts, season.stored), col.part], { payer, canSelect: col.canSelect });
  return { tx, amount };
}

/** A registry node's datum, read back. */
function nodeOf(u: UTxO): RegistryNode {
  const f = constr(decode(u.output.plutusData!)).fields;
  return {
    key: bytes(f[0]!),
    next: bytes(f[1]!),
    mintingLogic: credentialOf(f[2]!),
    transferLogic: credentialOf(f[3]!),
    thirdPartyLogic: credentialOf(f[4]!),
    unfrackingLogic: credentialOf(f[5]!),
    globalStateCs: bytes(f[6]!),
  };
}

export async function membershipCovering(fetcher: Fetcher, deployment: CoreDeployment, policy: string) {
  const nodes = await fetcher.fetchAddressUTxOs(nodeAddress(deployment));
  const found = decodeEach(nodes, (utxo) => {
    const node = nodeOf(utxo);
    return has(utxo, deployment.core.registryNodeCs + node.key) && node.key < policy && policy < node.next ? { node, utxo } : null;
  });
  if (found.length !== 1) throw new Error("The registry changed. Check the policy and try again.");
  return found[0]!;
}
