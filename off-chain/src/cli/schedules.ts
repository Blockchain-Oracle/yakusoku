// Money that leaves on a schedule: streams paid by the second, vestings, and
// grants paid on delivery. The team opens each in a payment; the recipient,
// the reviewers or anyone moves it on; the leftovers can only go home.

import { readFileSync } from "node:fs";

import type { UTxO } from "@meshsdk/core";

import { ADA, assetOfUnit, type Release } from "../account/data.js";
import { paymentCredentialOf } from "../account/keys.js";
import { buildMilestoneRelease, buildMilestoneReturn, type Grant, loadGrants, milestonePayout } from "../account/milestone.js";
import { buildPayment, type Payout } from "../account/pay.js";
import { buildStreamClaim, buildStreamMove, buildStreamStop, dueAt, loadStreams, streamPayout } from "../account/stream.js";
import { buildVestingClaim, buildVestingRecover, loadVestings, vestingPayout } from "../account/vesting.js";
import type { Loaded } from "../account/state.js";
import { ada, amount, date, finish, keyOf, load, lovelace, now, parse, type Session, signers, when } from "./kit.js";

const RECOVERY_YEAR = 365 * 86_400_000;

/** One of a list, by its number (from 1), a transaction-hash prefix, or "all". */
function pick<T extends { utxo: UTxO }>(items: T[], which: string | undefined, what: string): T[] {
  if (items.length === 0) throw new Error(`No ${what} here`);
  if (!which || which === "all") return which === "all" ? items : items.length === 1 ? items : fail(`Which ${what}? Give its number (1–${items.length}) or "all".`);
  const range = items.length === 1 ? "only 1" : `1 to ${items.length}`;
  if (/^\d+$/.test(which)) return [items[Number(which) - 1] ?? fail(`No ${what} is number ${which}: the numbers run ${range}.`)];
  const found = items.filter((x) => `${x.utxo.input.txHash}#${x.utxo.input.outputIndex}`.startsWith(which));
  return found.length === 1 ? found : fail(`"${which}" matches ${found.length} of them: give a number (${range}) or a longer prefix.`);
}
const fail = (m: string): never => {
  throw new Error(m);
};
const ref = (u: UTxO) => `${u.input.txHash.slice(0, 10)}#${u.input.outputIndex}`;

/** Pays from the account in one payment the team signs. */
async function payOut(s: Session, loaded: Loaded, payouts: Payout[], who: string[], what: string) {
  const plan = await buildPayment({ builder: s.builder, loaded, payouts, signers: signers(s, who), payer: s.wallet, from: await now(s), ttlMs: s.ttlMs });
  return finish(s, plan.tx, what);
}

type GrantFile = {
  payee: string;
  reviewers: string[];
  reviewersNeeded: number;
  arbiter?: string | null;
  deadline: string;
  tranches: { amount: string; vest?: { from: string; to: string } }[];
  reserveAda?: number;
};

export async function scheduleCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name] = pos;
  switch (command) {
    case "stream": {
      const [, to, how] = pos;
      const loaded = await load(s, name!);
      const t = await now(s);
      const [unit, total] = amount(how!);
      const start = when(flags.from ?? "now", t);
      const record = {
        recipient: paymentCredentialOf(to!),
        recipientAddress: to!,
        assets: [{ asset: unit === "lovelace" ? ADA : assetOfUnit(unit), total }],
        start,
        end: when(flags.to ?? fail("A stream needs --to (when it has paid everything)"), t),
        cliff: when(flags.cliff ?? flags.from ?? "now", t),
        reserve: lovelace(flags.reserve ?? "2"),
      };
      await payOut(s, loaded, [streamPayout(loaded, record)], sign, "stream");
      return true;
    }
    case "streams": {
      const loaded = await load(s, name!);
      const t = await now(s);
      for (const [i, x] of (await loadStreams(s.provider, loaded)).entries()) {
        const due = dueAt(x, t);
        const r = x.record;
        console.log(
          `${i + 1}. ${ref(x.utxo)}  to ${r.recipientAddress.slice(0, 20)}…  ${r.assets.map((a) => (a.asset.policy ? `${a.total} ${a.asset.name}` : `₳${ada(a.total)}`)).join(", ")}  ${date(r.start)} → ${date(r.end)}  due now ₳${ada(due.get("lovelace") ?? 0n)}`,
        );
      }
      return true;
    }
    case "stream-claim": {
      const loaded = await load(s, name!);
      const [x] = pick(await loadStreams(s.provider, loaded), pos[1], "stream");
      await finish(s, await buildStreamClaim(s.builder, loaded, x!, s.wallet, await now(s)), "stream claim");
      return true;
    }
    case "stream-stop": {
      const loaded = await load(s, name!);
      const xs = pick(await loadStreams(s.provider, loaded), pos[1], "stream");
      await finish(s, await buildStreamStop(s.builder, loaded, xs, signers(s, sign), s.wallet, await now(s)), `stop ${xs.length} stream${xs.length > 1 ? "s" : ""}`);
      return true;
    }
    case "stream-move": {
      const loaded = await load(s, name!);
      const [x] = pick(await loadStreams(s.provider, loaded), pos[1], "stream");
      const to = pos[2] ?? fail("Move it to which address?");
      await finish(s, await buildStreamMove(s.builder, loaded, x!, { recipient: paymentCredentialOf(to), address: to }, s.wallet), "stream move");
      return true;
    }
    case "vest": {
      const [, to, how] = pos;
      const loaded = await load(s, name!);
      const t = await now(s);
      const [unit, total] = amount(how!);
      const end = when(flags.to ?? fail("A vesting needs --to (when it has all vested)"), t);
      const payout = vestingPayout(loaded, {
        beneficiary: paymentCredentialOf(to!),
        amounts: [{ asset: unit === "lovelace" ? ADA : assetOfUnit(unit), total }],
        start: when(flags.from ?? "now", t),
        end,
        recovery: flags.recovery ? when(flags.recovery, t) : end + RECOVERY_YEAR,
      });
      await payOut(s, loaded, [payout], sign, "vesting");
      return true;
    }
    case "vestings": {
      const loaded = await load(s, name!);
      for (const [i, v] of (await loadVestings(s.provider, loaded)).entries())
        console.log(`${i + 1}. ${ref(v.utxo)}  for ${v.record.beneficiary.hash.slice(0, 12)}…  holds ₳${ada(v.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity)}  ${date(v.record.startTime)} → ${date(v.record.endTime)}, back home from ${date(v.record.recoveryTime)}`);
      return true;
    }
    case "vest-claim": {
      const loaded = await load(s, name!);
      const mine = (await loadVestings(s.provider, loaded)).filter((v) => v.record.beneficiary.hash === s.key);
      const [v] = pick(mine, pos[1], "vesting of yours");
      await finish(s, await buildVestingClaim(s.builder, v!, s.wallet, await now(s)), "vesting claim");
      return true;
    }
    case "vest-recover": {
      const loaded = await load(s, name!);
      const t = await now(s);
      const due = (await loadVestings(s.provider, loaded)).filter((v) => v.record.recoveryTime < t);
      if (due.length === 0) throw new Error("No vesting has passed its recovery date");
      await finish(s, await buildVestingRecover(s.builder, loaded, due, s.wallet, t), `recover ${due.length} vesting${due.length > 1 ? "s" : ""}`);
      return true;
    }
    case "grant": {
      const loaded = await load(s, name!);
      const t = await now(s);
      const f = JSON.parse(readFileSync(pos[1]!, "utf8")) as GrantFile;
      const tranches = f.tranches.map((x) => {
        const [unit, total] = amount(x.amount);
        const release: Release = x.vest ? { kind: "vested", start: when(x.vest.from, t), end: when(x.vest.to, t) } : { kind: "atOnce" };
        return { amounts: [{ asset: unit === "lovelace" ? ADA : assetOfUnit(unit), total }], release };
      });
      const payout = milestonePayout(loaded, {
        payee: paymentCredentialOf(f.payee),
        payeeAddress: f.payee,
        reviewers: f.reviewers.map(keyOf),
        reviewersNeeded: f.reviewersNeeded,
        arbiter: f.arbiter ? keyOf(f.arbiter) : null,
        tranches,
        deadline: when(f.deadline, t),
        reserve: lovelace(f.reserveAda ?? 2),
      });
      await payOut(s, loaded, [payout], sign, "grant");
      return true;
    }
    case "grants": {
      const loaded = await load(s, name!);
      for (const [i, g] of (await loadGrants(s.provider, loaded)).entries())
        console.log(`${i + 1}. ${ref(g.utxo)}  to ${g.terms.payeeAddress.slice(0, 20)}…  ${g.terms.tranches.length} tranche(s) left  ${g.terms.reviewersNeeded} of ${g.terms.reviewers.length} reviewers${g.terms.arbiter ? " or the arbiter" : ""}  deadline ${date(g.terms.deadline)}`);
      return true;
    }
    case "release": {
      const loaded = await load(s, name!);
      const [g] = pick(await loadGrants(s.provider, loaded), pos[1], "grant") as Grant[];
      await finish(s, await buildMilestoneRelease(s.builder, loaded, g!, flags.evidence ?? "", signers(s, sign), s.wallet, await now(s)), "release");
      return true;
    }
    case "grant-return": {
      const loaded = await load(s, name!);
      const t = await now(s);
      const lapsed = (await loadGrants(s.provider, loaded)).filter((g) => g.terms.deadline < t);
      if (lapsed.length === 0) throw new Error("No grant has passed its deadline");
      await finish(s, await buildMilestoneReturn(s.builder, loaded, lapsed, s.wallet, t), `return ${lapsed.length} grant${lapsed.length > 1 ? "s" : ""}`);
      return true;
    }
    default:
      return false;
  }
}
