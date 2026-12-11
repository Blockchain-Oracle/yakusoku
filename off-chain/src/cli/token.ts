// A token project's account: launch the token once (the whole supply into the
// wallet), open the holders' DAO, and hand spending to their vote. Then a
// payment is a proposal: staked holders draft it, vote, tally, and the payment
// executes in the transaction that ends the vote.

import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";

import { bytes, constr, credentialOf, decode, int } from "../account/data.js";
import {
  buildAccept,
  buildDaoOpen,
  buildEndVoting,
  buildPropose,
  buildStake,
  buildTally,
  buildVote,
  type Dao,
  type DaoRef,
  daoSettingsUtxo,
  daoStoreSteps,
  deriveDao,
  executionParts,
  type Payload,
  type ProposalState,
  withStoredScripts,
} from "../account/dao.js";
import { buildLaunch, deriveToken, type LaunchRef, launchSeedOutput, tokenDeposit, type TokenTerms, tokenUnits } from "../account/launch.js";
import { buildPayment } from "../account/pay.js";
import type { Loaded } from "../account/state.js";
import { amount, date, finish, load, now, parse, parseDuration, readFile, type Session, signers, writeFile } from "./kit.js";

type TokenFile = { launch: LaunchRef; terms: TokenTerms };
type Proposal = { id: string; payload: Payload; datum: ProposalState["datum"] };
type DaoFile = { ref: DaoRef; proposals: Proposal[] };

const fail = (m: string): never => {
  throw new Error(m);
};

async function daoOf(s: Session, loaded: Loaded, name: string): Promise<{ dao: Dao; file: DaoFile }> {
  const file = readFile<DaoFile>(name, "dao") ?? fail(`${name} has no DAO here: open one with dao-open`);
  return { dao: await withStoredScripts(s.provider, loaded, deriveDao(loaded.scripts, file.ref)), file };
}

/** The proposal as it stands on chain, with the payload and datum kept here. */
async function proposalOf(s: Session, dao: Dao, file: DaoFile, id: string | undefined): Promise<ProposalState> {
  const p = file.proposals.find((x) => x.id.startsWith(id ?? "")) ?? fail(`No proposal "${id ?? ""}"; proposals: ${file.proposals.map((x) => x.id.slice(0, 10)).join(", ") || "none"}`);
  const utxo = (await s.provider.fetchAddressUTxOs(dao.addresses.proposal)).find((u) => u.output.amount.some((a) => a.unit.endsWith(p.id))) ?? fail("That proposal is finished or not landed");
  return { utxo, datum: p.datum, id: p.id, payload: p.payload };
}

function keep(name: string, file: DaoFile, p: { id: string; datum: ProposalState["datum"]; payload?: Payload }) {
  const others = file.proposals.filter((x) => x.id !== p.id);
  const old = file.proposals.find((x) => x.id === p.id);
  writeFile(name, "dao", { ...file, proposals: [...others, { id: p.id, payload: p.payload ?? old!.payload, datum: p.datum }] });
}

/** This wallet's stake position in the DAO. */
async function myStake(s: Session, dao: Dao) {
  return (await s.provider.fetchAddressUTxOs(dao.addresses.stake)).find((u) => u.output.plutusData?.includes(s.key)) ?? fail("You have no stake in this DAO: dao-stake first");
}

export async function tokenCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name] = pos;
  switch (command) {
    case "launch": {
      // Three moments, one command: the seed, then (after the terms take the
      // token in) the mint. Run it again to move on.
      const loaded = await load(s, name!);
      let file = readFile<TokenFile>(name!, "token");
      if (!file) {
        const [, ticker, title, supply] = pos;
        if (!ticker || !title || !supply) throw new Error('launch <account> <TICKER> "<name>" <supply> [--decimals 0] [--description …]');
        const seeded = await s.builder.build([launchSeedOutput(loaded.scripts)], { payer: s.wallet });
        const index = seeded.outputs.findIndex((o) => o.address === loaded.scripts.addresses.store);
        file = {
          launch: { seed: { txHash: seeded.txHash, outputIndex: index } },
          terms: { name: title, ticker, decimals: Number(flags.decimals ?? 0), supply: BigInt(supply), description: flags.description },
        };
        writeFile(name!, "token", file);
        await finish(s, seeded, "launch seed");
      }
      const token = deriveToken(loaded.scripts, file.launch.seed);
      const [policy, names] = tokenDeposit(token);
      const taken = loaded.scripts.settings.deposits.some(([p, n]) => p === policy && names.every((x) => n.length === 0 || n.includes(x)));
      if (!taken) {
        console.log(`The wallet must take ${file.terms.ticker} in before the mint. Propose it (then apply and swap):`);
        console.log(`  propose-terms ${name} <file> with {"deposits": [${[...loaded.scripts.settings.deposits, [policy, names]].map(([p, n]) => JSON.stringify({ policy: p, names: n })).join(", ")}]}`);
        return true;
      }
      if (await finish(s, await buildLaunch(s.builder, s.provider, loaded, file.launch, file.terms, signers(s, sign), s.wallet), `launch ${file.terms.ticker}`))
        console.log(`${file.terms.supply} ${file.terms.ticker} in the wallet: ${tokenUnits(token, file.terms.name).fungible}`);
      return true;
    }
    case "dao-open": {
      if (readFile(name!, "dao")) throw new Error(`${name} already has a DAO`);
      const loaded = await load(s, name!);
      const file = readFile<TokenFile>(name!, "token");
      const stakeUnit = flags.stake ?? (file ? tokenUnits(deriveToken(loaded.scripts, file.launch.seed), file.terms.name).fungible : fail("dao-open needs --stake <unit>, or a launched token"));
      const seed = (await s.wallet.getUtxos()).find((u) => u.output.amount.length === 1) ?? fail("This wallet needs a UTxO holding only ada");
      const n = (k: string, d: string) => BigInt(flags[k] ?? d);
      const opened = await buildDaoOpen(
        s.builder,
        loaded,
        seed,
        stakeUnit,
        {
          thresholds: { create: n("create", "100"), cosign: n("cosign", "50"), accept: n("accept", "100"), vote: n("vote", "10"), execute: n("execute", "200") },
          timings: { draftLength: parseDuration(flags.draft ?? "1d"), votingLength: parseDuration(flags.voting ?? "3d"), tallyLength: parseDuration(flags.tally ?? "1d") },
        },
        s.wallet,
      );
      writeFile(name!, "dao", { ref: opened.dao.ref, proposals: [] } satisfies DaoFile);
      if (!(await finish(s, opened.tx, "open the DAO"))) return true;
      for (const step of daoStoreSteps(opened.dao, loaded.scripts.addresses.store)) await finish(s, await step.build(s.builder, s.wallet), step.name);
      console.log(`The DAO is open. To hand spending to its vote: propose-terms ${name} with {"community": true}, apply, swap.`);
      return true;
    }
    case "dao-stake": {
      const loaded = await load(s, name!);
      const { dao } = await daoOf(s, loaded, name!);
      await finish(s, await buildStake(s.builder, dao, s.wallet, s.key, BigInt(pos[1] ?? fail("dao-stake <account> <amount>"))), "stake");
      return true;
    }
    case "dao-propose": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const pays = pos.slice(1).map((x) => {
        const eq = x.lastIndexOf("=");
        const [unit, q] = amount(x.slice(eq + 1));
        return { address: x.slice(0, eq), value: { [unit]: q } };
      });
      if (pays.length === 0) throw new Error("dao-propose <account> <address>=<amount>…: the payment the holders vote on");
      const payload: Payload = { pays, refund: s.address };
      const proposed = await buildPropose(s.builder, loaded, dao, await daoSettingsUtxo(s.provider, dao), await myStake(s, dao), { wallet: s.wallet, keyHash: s.key }, payload, await now(s));
      if (await finish(s, proposed.tx, "propose")) {
        keep(name!, file, { id: proposed.id, datum: proposed.datum, payload });
        const t = dao.ref.terms.timings;
        console.log(`Proposal ${proposed.id.slice(0, 10)}: drafts until ${date(proposed.datum.startTime + t.draftLength)}, votes until ${date(proposed.datum.startTime + t.draftLength + t.votingLength)}`);
      }
      return true;
    }
    case "dao-accept":
    case "dao-end": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const p = await proposalOf(s, dao, file, pos[1]);
      const built = command === "dao-accept" ? await buildAccept(s.builder, dao, p, await now(s), s.wallet) : await buildEndVoting(s.builder, dao, p, await now(s), s.wallet);
      if (await finish(s, built.tx, command === "dao-accept" ? "accept the draft" : "end voting")) keep(name!, file, { id: p.id, datum: built.datum });
      return true;
    }
    case "dao-vote": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const p = await proposalOf(s, dao, file, pos[1]);
      const option = pos[2] === "yes" ? 0 : pos[2] === "no" ? 1 : fail("dao-vote <account> <proposal> yes|no");
      await finish(s, await buildVote(s.builder, dao, await daoSettingsUtxo(s.provider, dao), p, await myStake(s, dao), { wallet: s.wallet, keyHash: s.key }, option, await now(s)), `vote ${pos[2]}`);
      return true;
    }
    case "dao-tally": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const p = await proposalOf(s, dao, file, pos[1]);
      const votes = (await s.provider.fetchAddressUTxOs(dao.addresses.vote)).flatMap((voteUtxo) => {
        const f = constr(decode(voteUtxo.output.plutusData!)).fields;
        if (bytes(f[1]!) !== p.id) return [];
        const owner = credentialOf(f[0]!);
        const ownerAddress = serializeAddressObj(pubKeyAddress(owner.hash), s.env.networkId);
        return [{ voteUtxo, ownerAddress, option: Number(int(f[2]!)), stake: int(f[3]!) }];
      });
      const tallied = await buildTally(s.builder, dao, await daoSettingsUtxo(s.provider, dao), p, votes, await now(s), s.wallet);
      if (await finish(s, tallied.tx, `tally ${votes.length} vote(s)`)) keep(name!, file, { id: p.id, datum: tallied.datum });
      return true;
    }
    case "dao-execute": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const p = await proposalOf(s, dao, file, pos[1]);
      const [payloadUtxo] = await s.provider.fetchAddressUTxOs(dao.addresses.payload);
      const from = await now(s);
      const execution = executionParts(dao, p, payloadUtxo ?? fail("The proposal's payload is gone: executed already?"), s.builder.timeAt(s.builder.slotAt(from, "up")));
      const plan = await buildPayment({ builder: s.builder, loaded, payouts: execution.payouts, parts: execution.parts, signers: signers(s, sign), payer: s.wallet, from, voted: true, ttlMs: s.ttlMs });
      await finish(s, plan.tx, "execute the vote");
      return true;
    }
    case "proposals": {
      const loaded = await load(s, name!);
      const { dao, file } = await daoOf(s, loaded, name!);
      const live = await s.provider.fetchAddressUTxOs(dao.addresses.proposal);
      for (const p of file.proposals) {
        const open = live.some((u) => u.output.amount.some((a) => a.unit.endsWith(p.id)));
        console.log(`${p.id.slice(0, 10)}  ${open ? p.datum.status.kind : "finished"}  pays ${p.payload.pays.map((x) => `${x.address.slice(0, 16)}…`).join(", ")}`);
      }
      return true;
    }
    default:
      return false;
  }
}

