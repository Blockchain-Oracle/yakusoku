// The account itself: open it, see it, put money in, pay out under its rules,
// pause it, change who signs and what the rules are (with notice), close it.

import { readFileSync, writeFileSync } from "node:fs";

import { stringToHex } from "@meshsdk/core";

import { type AccountRef, type AccountSetup, planAccount } from "../account/create.js";
import { buildClose, buildStoreSweep } from "../account/close.js";
import { buildControlChange } from "../account/control.js";
import { type DaoRef, deriveDao } from "../account/dao.js";
import { ADA, type AssetTerms, type Terms } from "../account/data.js";
import { buildDelegation, delegationOf } from "../account/delegate.js";
import { buildDeposit } from "../account/deposit.js";
import { paymentCredentialOf } from "../account/keys.js";
import { buildPayment, type Payout } from "../account/pay.js";
import { buildApply, buildProposal } from "../account/records.js";
import { loadStreams } from "../account/stream.js";
import { type SignedStep, stepsOf } from "../account/send.js";
import { accountWith, buildRuleSwap } from "../account/swap.js";
import { loadVestings } from "../account/vesting.js";
import type { ScriptSettings } from "../account/scripts.js";
import type { Loaded } from "../account/state.js";
import {
  ACCOUNTS,
  ada,
  amount,
  date,
  finish,
  finishPlan,
  json,
  keyOf,
  load,
  lovelace,
  parse,
  parseDuration,
  readFile,
  readRef,
  removeFile,
  restore,
  signSteps,
  sendPlan,
  type Session,
  signers,
  submit,
  writeFile,
  now,
} from "./kit.js";

/** A payee's total, a tier, a deposit: what a person writes in a setup or a change. */
type PayeeTotalFile = { payee: string; totalAda: number };
type TierFile = { overAda: number; members?: number; overseers?: boolean };
type DepositFile = { policy: string; names?: string[] };

/** The setup file a person writes: addresses or key hashes, ada amounts, a notice like "1h". */
type SetupFile = {
  name: string;
  members: string[];
  threshold: number;
  overseers?: string[];
  overseerThreshold?: number;
  notice: string;
  payees: string[];
  payeeTotals?: PayeeTotalFile[];
  returnAddress: string;
  maxFeeAda?: number;
  openingAda: number;
  monthlyCapAda?: number | null;
  tiers?: TierFile[];
  endDate?: string | null;
  treasuryFunded?: boolean;
  deposits?: DepositFile[];
  points?: { perAda: number; name: string } | null;
};

/** A change to the terms: only what changes. */
type TermsFile = {
  payees?: string[];
  addPayees?: string[];
  payeeTotals?: PayeeTotalFile[];
  monthlyCapAda?: number | null;
  tiers?: TierFile[];
  endDate?: string | null;
  returnAddress?: string;
  deposits?: DepositFile[];
  revenue?: { sharePct: number; season: string } | null;
  points?: { perAda: number; name: string } | null;
  scheduleTo?: string[];
  /** Hand spending to the DAO's vote (opened with dao-open): every payment is a won proposal. */
  community?: boolean;
};

const credential = (who: string) => (who.startsWith("addr") ? paymentCredentialOf(who) : { kind: "key" as const, hash: who });
const payeeTotals = (xs: PayeeTotalFile[]) => xs.map((p) => ({ payee: credential(p.payee), asset: ADA, total: lovelace(p.totalAda) }));
const deposits = (xs: DepositFile[]): ScriptSettings["deposits"] => xs.map((d) => [d.policy, d.names ?? []]);
const points = (p: { perAda: number; name: string } | null) =>
  p === null ? null : { paidIn: ADA, numerator: BigInt(p.perAda), denominator: 1_000_000n, name: stringToHex(p.name) };

function adaTerms(cap: number | null | undefined, tiers: TierFile[] | undefined, threshold: number, base?: AssetTerms): AssetTerms {
  return {
    asset: ADA,
    interval: base?.interval ?? 30 * 86_400_000,
    cap: cap === undefined ? (base?.cap ?? null) : cap === null ? null : lovelace(cap),
    tiers:
      tiers === undefined
        ? (base?.tiers ?? [])
        : tiers.map((t) => ({ over: lovelace(t.overAda), needs: t.overseers ? ("overseers" as const) : { members: t.members ?? threshold } })),
  };
}

function setupOf(f: SetupFile): AccountSetup {
  return {
    members: f.members.map(keyOf),
    threshold: f.threshold,
    overseers: (f.overseers ?? []).map(keyOf),
    overseerThreshold: f.overseerThreshold ?? 0,
    noticeMs: parseDuration(f.notice),
    payees: f.payees,
    // ₳3 lets the largest transactions built here through (a 40-shard
    // airdrop opening costs ₳2.46; one at mainnet's size and budget limits
    // about ₳2.5–3) and still stops a co-signed transaction padding its fee.
    maxFee: Math.round((f.maxFeeAda ?? 3) * 1_000_000),
    deposits: deposits(f.deposits ?? []),
    opening: lovelace(f.openingAda),
    terms: {
      endDate: f.endDate ? Date.parse(f.endDate) : null,
      returnAddress: f.returnAddress,
      treasuryFunded: f.treasuryFunded ?? false,
      mode: { kind: "team" },
      assets: [adaTerms(f.monthlyCapAda, f.tiers, f.threshold)],
      payees: payeeTotals(f.payeeTotals ?? []),
      scheduleTo: [],
      revenue: null,
      points: points(f.points ?? null),
    },
  };
}

async function show(s: Session, name: string, loaded: Loaded): Promise<void> {
  const w = loaded.wallet;
  const t = loaded.terms.record;
  const holds = (u: { output: { amount: { unit: string; quantity: string }[] } }) =>
    u.output.amount.map((a) => (a.unit === "lovelace" ? `₳${ada(a.quantity)}` : `${a.quantity} ${a.unit.slice(0, 8)}…${a.unit.slice(56) ? Buffer.from(a.unit.slice(56), "hex").toString("utf8").replace(/[^\x20-\x7e]/g, "") : ""}`)).join(", ");
  console.log(`${name}  (account ${loaded.scripts.a})`);
  console.log(`  wallet     ${loaded.scripts.addresses.wallet}`);
  console.log(`  holds      ${w ? holds(w.utxo) : "closed"}`);
  console.log(`  signers    ${loaded.signers.threshold} of ${loaded.signers.members.length}: ${loaded.signers.members.join(", ")}`);
  if (loaded.control.record.overseers.length)
    console.log(`  overseers  ${loaded.control.record.overseerThreshold} of ${loaded.control.record.overseers.length}: ${loaded.control.record.overseers.join(", ")}`);
  console.log(`  mode       ${t.mode.kind}${loaded.control.record.paused ? "  · PAUSED" : ""}${t.endDate ? `  · ends ${date(t.endDate)}` : ""}`);
  for (const at of t.assets) {
    const spent = w?.rules.periods.find((p) => p.asset.policy === at.asset.policy && p.asset.name === at.asset.name);
    const tiers = at.tiers.map((x) => `over ₳${ada(x.over)}: ${x.needs === "overseers" ? "overseers" : `${x.needs.members} signers`}`).join("; ");
    console.log(`  ${at.asset.policy ? at.asset.policy.slice(0, 8) : "ada"}        spent ₳${ada(spent?.spent ?? 0n)} this period${at.cap === null ? "" : ` of ₳${ada(at.cap)}`}${tiers ? `  (${tiers})` : ""}`);
  }
  for (const p of t.payees) {
    const paid = w?.rules.paid.find((x) => x.payee.hash === p.payee.hash)?.paid ?? 0n;
    console.log(`  payee      ${p.payee.hash.slice(0, 12)}…  paid ₳${ada(paid)} of ₳${ada(p.total)}`);
  }
  const stake = await delegationOf(s.provider, loaded).catch(() => null);
  if (stake) {
    const drep =
      stake.drep === undefined ? "not reported by the provider"
      : stake.drep === "alwaysAbstain" ? "Abstain"
      : stake.drep === "alwaysNoConfidence" ? "No confidence"
      : stake.drep ?? "none";
    console.log(`  stake      pool ${stake.poolId ?? "none"} · vote ${drep}${t.treasuryFunded ? "  (treasury ada: Abstain only)" : ""}`);
  }
  if (t.revenue) console.log(`  revenue    ${t.revenue.share / 100}% to season ${t.revenue.season.slice(0, 12)}…  (door ${loaded.scripts.addresses.revenue})`);
  if (t.points) console.log(`  points     ${(Number(t.points.numerator) * 1_000_000) / Number(t.points.denominator)} per ₳1 paid in`);
  if (loaded.signers.pending)
    console.log(`  waiting    signers ${loaded.signers.pending.threshold} of ${loaded.signers.pending.members.length}, from ${date(loaded.signers.applyAfter!)}`);
  if (loaded.terms.pending) console.log(`  waiting    new terms, from ${date(loaded.terms.applyAfter!)}`);
  const swapping = readFile<AccountRef>(name, "next");
  if (swapping && !loaded.terms.pending) console.log("  waiting    new rules: run `swap` to put them in force");
  const streams = await loadStreams(s.provider, loaded);
  const vestings = await loadVestings(s.provider, loaded);
  if (streams.length) console.log(`  streams    ${streams.length} running`);
  if (vestings.length) console.log(`  vestings   ${vestings.length} locked`);
}

/** Parses `<address>=<amount>` payees: "addr…=12.5", "addr…=300@<unit>". */
function payoutsOf(xs: string[]): Payout[] {
  if (xs.length === 0) throw new Error("Name at least one payee: <address>=<amount>");
  return xs.map((x) => {
    const eq = x.lastIndexOf("=");
    if (eq < 0) throw new Error(`A payee is <address>=<amount> (got "${x}")`);
    const [unit, q] = amount(x.slice(eq + 1));
    return { address: x.slice(0, eq), assets: { [unit]: q } };
  });
}

export async function accountCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name] = pos;
  switch (command) {
    case "open": {
      const file = JSON.parse(readFileSync(pos[0]!, "utf8")) as SetupFile;
      // An opening that stopped halfway carries on from the first step that
      // hasn't landed: its plan is kept until every step is on chain.
      const halfway = readFile<SignedStep[]>(file.name, "opening");
      if (halfway) {
        console.log(`Carrying on with ${file.name}'s opening`);
        await sendPlan(s, halfway);
        removeFile(file.name, "opening");
        console.log(`Opened ${file.name}`);
        return true;
      }
      if (readFile(file.name)) throw new Error(`There is already an account named "${file.name}" here (${ACCOUNTS}/${file.name}.json)`);
      const { plan, account, ref } = await planAccount(s.builder, s.wallet, setupOf(file), { networkId: s.env.networkId }, { ttlMs: s.ttlMs });
      writeFile(file.name, "", ref);
      if (await finishPlan(s, plan, `open ${file.name}`, () => writeFile(file.name, "opening", stepsOf(plan)))) {
        removeFile(file.name, "opening");
        console.log(`Opened ${file.name}: account ${account.a}`);
      }
      return true;
    }
    case "show":
      await show(s, name!, await load(s, name!));
      return true;
    case "deposit": {
      const loaded = await load(s, name!);
      const value: Record<string, bigint> = {};
      for (const a of pos.slice(1)) {
        const [unit, q] = amount(a);
        value[unit] = (value[unit] ?? 0n) + q;
      }
      await finish(s, await buildDeposit(s.builder, loaded, value, s.wallet), "deposit");
      return true;
    }
    case "pay": {
      const loaded = await load(s, name!);
      const plan = await buildPayment({ builder: s.builder, loaded, payouts: payoutsOf(pos.slice(1)), signers: signers(s, sign), payer: s.wallet, from: await now(s), ttlMs: s.ttlMs });
      console.log(`Pays ${plan.tx.outputs.filter((o) => !o.change).length - 1} payees; the account's fee ₳${ada(plan.fee)}; valid until ${date(plan.until)}`);
      await finish(s, plan.tx, "pay");
      return true;
    }
    case "pause":
    case "resume": {
      const loaded = await load(s, name!);
      await finish(s, await buildControlChange(s.builder, loaded, { kind: command }, signers(s, sign), s.wallet), command);
      return true;
    }
    case "delegate": {
      // `--drep abstain|no-confidence|<drep id>`, `--pool <pool id>`, or both.
      const loaded = await load(s, name!);
      const drep = flags.drep === undefined ? null : flags.drep === "abstain" ? "alwaysAbstain" : flags.drep === "no-confidence" ? "alwaysNoConfidence" : flags.drep;
      await finish(s, await buildDelegation(s.builder, loaded, { pool: flags.pool ?? null, drep }, signers(s, sign), s.wallet), "delegate");
      return true;
    }
    case "propose-signers": {
      const [, threshold, ...members] = pos;
      const loaded = await load(s, name!);
      const tx = await buildProposal(s.builder, loaded, { which: "signers", members: members.map(keyOf), threshold: Number(threshold) }, signers(s, sign), s.wallet, await now(s));
      if (await finish(s, tx, "propose signers")) console.log(`Applies after ${Math.round(loaded.scripts.settings.noticeMs / 1000)}s of notice: then \`apply ${name} signers\`.`);
      return true;
    }
    case "propose-terms": {
      const ref = readRef(name!);
      const loaded = await load(s, name!);
      const f = JSON.parse(readFileSync(pos[1]!, "utf8")) as TermsFile;
      const settings: Partial<ScriptSettings> = {};
      if (f.payees) settings.payees = f.payees;
      if (f.addPayees) settings.payees = [...new Set([...(ref.settings.payees ?? []), ...f.addPayees])];
      if (f.deposits) settings.deposits = deposits(f.deposits);
      // A won vote names every output exactly, so a Community account runs
      // without a payee list (it would block the proposer's refund).
      if (f.community) settings.payees = null;
      const next = accountWith(ref, settings);
      const dao = readFile<{ ref: DaoRef }>(name!, "dao");
      if (f.community && !dao) throw new Error("Open the DAO first (dao-open), then hand spending to it");
      const t = loaded.terms.record;
      const [adaAt, ...others] = [t.assets.find((a) => a.asset.policy === "")!, ...t.assets.filter((a) => a.asset.policy !== "")];
      const terms: Terms = {
        ...t,
        rules: next.scripts.spenders.map((x) => x.hash),
        depositors: next.scripts.depositors.map((x) => x.hash),
        endDate: f.endDate === undefined ? t.endDate : f.endDate === null ? null : Date.parse(f.endDate),
        returnAddress: f.returnAddress ?? t.returnAddress,
        assets: [adaTerms(f.monthlyCapAda, f.tiers, loaded.signers.threshold, adaAt), ...others],
        payees: f.payeeTotals ? payeeTotals(f.payeeTotals) : t.payees,
        scheduleTo: f.scheduleTo ? f.scheduleTo.map(credential) : t.scheduleTo,
        revenue: f.revenue === undefined ? t.revenue : f.revenue === null ? null : { share: Math.round(f.revenue.sharePct * 100), season: f.revenue.season },
        points: f.points === undefined ? t.points : points(f.points),
        mode: f.community ? { kind: "community", daoExecute: deriveDao(loaded.scripts, dao!.ref).execute.hash } : t.mode,
      };
      const tx = await buildProposal(s.builder, loaded, { which: "terms", terms }, signers(s, sign), s.wallet, await now(s));
      writeFile(name!, "next", next.ref);
      if (await finish(s, tx, "propose terms")) console.log(`Applies after the notice: then \`apply ${name} terms\`, then \`swap ${name}\` if the rules changed.`);
      return true;
    }
    case "apply": {
      const which = pos[1] as "signers" | "terms";
      const loaded = await load(s, name!);
      const landed = await finish(s, await buildApply(s.builder, loaded, which, sign.map(keyOf), s.wallet, await now(s)), `apply ${which}`);
      const next = readFile<AccountRef>(name!, "next");
      if (landed && which === "terms" && next) {
        const after = await load(s, name!);
        const rules = after.scripts.spenders.map((x) => x.hash).sort().join() === [...after.terms.record.rules].sort().join();
        if (rules) {
          writeFile(name!, "", next);
          writeFile(name!, "next", null);
        } else console.log(`The terms are in force; the wallet still runs the old rules. Anyone puts the new ones in force: \`swap ${name}\`.`);
      }
      return true;
    }
    case "swap": {
      const next = readFile<AccountRef>(name!, "next");
      if (!next) throw new Error("No new rules are waiting: propose and apply new terms first");
      const loaded = await load(s, name!);
      const { scripts } = accountWith(next, {});
      if (await finish(s, await buildRuleSwap(s.builder, loaded, scripts, s.wallet), "swap rules")) {
        writeFile(name!, "", next);
        writeFile(name!, "next", null);
      }
      return true;
    }
    case "close": {
      const loaded = await load(s, name!);
      await finish(s, await buildClose(s.builder, loaded, signers(s, sign), s.wallet, await now(s)), "close");
      return true;
    }
    case "sweep-store": {
      const loaded = await load(s, name!);
      await finish(s, await buildStoreSweep(s.builder, s.provider, loaded, signers(s, sign), s.wallet), "store sweep");
      return true;
    }
    case "sign": {
      const r = await restore(s, pos[0]);
      let missing: string[];
      if (r.kind === "tx") {
        await r.tx.sign({ signers: s.wallet });
        writeFileSync(pos[0]!, json(r.tx.toJSON()));
        missing = r.tx.missing.map((k) => k.keyHash);
      } else {
        const steps = await signSteps(s, r.steps);
        writeFileSync(pos[0]!, json({ kind: "Steps", steps }));
        missing = [...new Set(steps.flatMap((step) => step.missing))];
      }
      console.log(missing.length ? `Signed. Still needs: ${missing.join(", ")}` : "Signed by everyone: `submit` it.");
      return true;
    }
    case "submit": {
      const r = await restore(s, pos[0]);
      if (r.kind === "steps") {
        await sendPlan(s, r.steps);
        return true;
      }
      if (r.tx.missing.length) throw new Error(`Still needs: ${r.tx.missing.map((k) => k.keyHash).join(", ")}`);
      await submit(s, r.tx);
      console.log(`Submitted ${r.tx.txHash}`);
      return true;
    }
    default:
      return false;
  }
}
