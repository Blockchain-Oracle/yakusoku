// A membership season as a bond on a CIP-113 core: the account issues it
// (opens its record, stores its scripts, registers its policy in the core's
// registry), funds its vault from a payment, and joins as a member from a
// payment too. The core is the Cardano Foundation's on preprod and mainnet
// (src/account/core.ts), or one of the network's own from `--core <file>`.

import { readFileSync } from "node:fs";

import { type CoreDeployment, nodeAddress } from "@contracts-library/meshjs";

import {
  type AccountBond,
  bondRecord,
  bondStoreSteps,
  type BondRef,
  buildBondOpen,
  buildBondRegister,
  deriveBond,
  joinParts,
  vaultParts,
  withBondScripts,
} from "../account/bond.js";
import { officialCore } from "../account/core.js";
import { membershipCovering, buildMembership, readMembership, type MembershipAction } from "../account/membership.js";
import { buildPayment } from "../account/pay.js";
import type { Loaded } from "../account/state.js";
import { finish, load, lovelace, now, parse, parseDuration, readFile, type Session, signers, writeFile } from "./kit.js";

const fail = (m: string): never => {
  throw new Error(m);
};

/** The network's official core, or a core of its own (`--core <file>`, a CoreDeployment: the devnet's). */
async function core(s: Session, path: string | undefined): Promise<CoreDeployment> {
  if (!path) return officialCore(s.provider, s.env.network);
  return JSON.parse(readFileSync(path, "utf8")) as CoreDeployment;
}

async function bondOf(s: Session, loaded: Loaded, name: string, deployment: CoreDeployment): Promise<AccountBond> {
  const ref = readFile<BondRef>(name, "bond") ?? fail(`${name} has no bond here: open one with bond-open`);
  return withBondScripts(s.provider, loaded, deriveBond(loaded.scripts, deployment, ref));
}

const registered = async (s: Session, deployment: CoreDeployment, bond: AccountBond) =>
  (await s.provider.fetchAddressUTxOs(nodeAddress(deployment))).some((u) =>
    u.output.amount.some((a) => a.unit === deployment.core.registryNodeCs + bond.bond.cipPolicy),
  );

export async function bondCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name] = pos;
  switch (command) {
    case "member-status":
    case "member-join":
    case "member-collect":
    case "member-retire":
    case "member-redeem": {
      if (!name) fail("Choose the issuing account.");
      const deployment = await core(s, flags.core);
      const loaded = await load(s, name!);
      const bond = await bondOf(s, loaded, name!, deployment);
      await bondRecord(s.provider, bond);
      const at = await now(s);
      if (command === "member-status") {
        const state = await readMembership(s.provider, deployment, bond, s.address);
        const config = bond.bond.config;
        console.log(
          JSON.stringify(
            {
              network: s.env.provider.kind === "yaci" ? "devnet" : s.env.network,
              address: s.address,
              registered: !!state.node,
              policy: bond.bond.cipPolicy,
              principalLovelace: String(config.principal),
              intervalMs: config.interval,
              rewardsLovelace: config.amounts.map(String),
              reserveLovelace: String(bond.ref.terms.reserve),
              vaults: state.vaults.map((v) => ({ ref: v.ref, balanceLovelace: String(v.balance) })),
              certificates: state.certificates.map((c) => ({
                ref: c.ref,
                step: c.step,
                opens: new Date(c.due).toISOString(),
                action: at < c.due ? "wait" : c.mature ? "retire" : "collect",
                voucherLovelace: String(c.amount),
              })),
              vouchers: state.coupons.map((c) => ({ ref: c.ref, redeemableLovelace: String(c.amount) })),
            },
            null,
            2,
          ),
        );
        return true;
      }
      const vault = () => flags.vault ?? fail("Use --vault txHash#index from member-status.");
      const certificate = () => flags.certificate ?? fail("Use --certificate txHash#index from member-status.");
      const action: MembershipAction =
        command === "member-join"
          ? { kind: "join", vault: vault() }
          : command === "member-redeem"
            ? {
                kind: "redeem",
                vault: vault(),
                coupons: (flags.vouchers ?? fail("Choose --vouchers txHash#index,... from member-status.")).split(","),
              }
            : { kind: command === "member-collect" ? "advance" : "retire", certificate: certificate() };
      const { tx, amount } = await buildMembership(s.builder, s.provider, deployment, bond, s.address, s.wallet, action, at);
      console.log(command, String(amount), "lovelace", "· network fee", String(tx.fee), "lovelace");
      const hash = await finish(s, tx, command);
      if (hash && action.kind === "retire") console.log("Deposit voucher issued. Redeem it to receive ADA.");
      if (hash) console.log("Run member-status to read the next step from the chain.");
      return true;
    }
    case "bond-open": {
      // Resumable: the record, then its scripts at the store, then the
      // registry. Run it again after the others sign a step.
      const deployment = await core(s, flags.core);
      const loaded = await load(s, name!);
      if (!readFile<BondRef>(name!, "bond")) {
        const seed =
          (await s.wallet.getUtxos()).find((u) => u.output.amount.length === 1) ?? fail("This wallet needs a UTxO holding only ada");
        const terms = {
          principal: Number(
            lovelace(flags.principal ?? fail("bond-open <account> --principal <ada> --every <30d> --coupons <ada,…> [--reserve 5]")),
          ),
          interval: parseDuration(flags.every ?? "30d"),
          amounts: (flags.coupons ?? fail("A bond needs --coupons: each period's coupon, in ada"))
            .split(",")
            .map((x) => Number(lovelace(x.trim()))),
          reserve: lovelace(flags.reserve ?? "5"),
        };
        const opening = await buildBondOpen(s.builder, loaded, deployment, seed, terms, signers(s, sign), s.wallet, undefined, {get:path=>s.provider.get(path),devnet:s.env.provider.kind==="yaci"});
        writeFile(name!, "bond", opening.bond.ref);
        if (!(await finish(s, opening.tx, "open the bond's record"))) return true;
      }
      let bond = await bondOf(s, loaded, name!, deployment);
      for (const step of bondStoreSteps(bond, loaded.scripts.addresses.store))
        await finish(s, await step.build(s.builder, s.wallet), step.name);
      bond = await withBondScripts(s.provider, loaded, bond);
      if (await registered(s, deployment, bond)) {
        console.log(`The bond is registered: policy ${bond.bond.cipPolicy}`);
        return true;
      }
      // The node whose key comes before the policy and whose next comes after.
      const policy = bond.bond.cipPolicy;
      const covering = await membershipCovering(s.provider, deployment, policy);
      if (
        await finish(
          s,
          await buildBondRegister(
            s.builder,
            loaded,
            deployment,
            bond,
            await bondRecord(s.provider, bond),
            covering,
            signers(s, sign),
            s.wallet,
          ),
          "register the bond",
        )
      )
        console.log(
          `To fund its vault and join, the payees must include ${bond.vaultAddress} and ${bond.memberAddress}: propose-terms ${name} with {"addPayees": [...]}, apply, swap.`,
        );
      return true;
    }
    case "bond-vault": {
      const deployment = await core(s, flags.core);
      const loaded = await load(s, name!);
      const bond = await bondOf(s, loaded, name!, deployment);
      const vault = vaultParts(
        loaded,
        deployment,
        bond,
        await bondRecord(s.provider, bond),
        lovelace(pos[1] ?? fail("bond-vault <account> <ada>: the coupons' pot")),
      );
      const plan = await buildPayment({
        builder: s.builder,
        loaded,
        payouts: [vault.payout],
        parts: vault.parts,
        signers: signers(s, sign),
        payer: s.wallet,
        from: await now(s),
        ttlMs: s.ttlMs,
      });
      await finish(s, plan.tx, "open the vault");
      return true;
    }
    case "bond-join": {
      const deployment = await core(s, flags.core);
      const loaded = await load(s, name!);
      const bond = await bondOf(s, loaded, name!, deployment);
      const [vault] = await s.provider.fetchAddressUTxOs(bond.vaultAddress);
      const node =
        (await s.provider.fetchAddressUTxOs(nodeAddress(deployment))).find((u) =>
          u.output.amount.some((a) => a.unit === deployment.core.registryNodeCs + bond.bond.cipPolicy),
        ) ?? fail("The bond is not registered yet: finish bond-open");
      const from = await now(s);
      const start = s.builder.timeAt(s.builder.slotAt(from + Math.min(5 * 60_000, s.ttlMs - 60_000)));
      const join = joinParts(deployment, bond, node, vault ?? fail("The bond has no vault yet: bond-vault first"), start);
      const plan = await buildPayment({
        builder: s.builder,
        loaded,
        payouts: join.payouts,
        parts: join.parts,
        signers: signers(s, sign),
        payer: s.wallet,
        from,
        until: start,
      });
      await finish(s, plan.tx, "join the bond");
      return true;
    }
    default:
      return false;
  }
}
