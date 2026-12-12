import {stopLines} from "../stream-stop";
// Payments (PAY-01–05, flows/payment.md). A signer drafts; the check runs against every rule as
// they type (the same preflight the build runs first); the build names exactly the signers picked
// as required signers; each picked signer's wallet signs on their own device; the server merges
// each witness into the stored bytes, and the last signature sends it. States:
//   collecting → ready → sending → confirmed · stale · expired · failed · discarded
// A payment is stale when an output it spends or reads is gone (the wallet's, a record's, the
// drafter's collateral) and it did not land itself; expired when its validity has passed.

import "server-only";
import { readTx } from "../tx-read";
import { evidenceOfTx, paymentEvidence, type PaymentEvidence } from "../payment-evidence";
import { itemTitle } from "../item-words";
import { offchainServer, offchain } from "./offchain";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { Loaded } from "yakusoku-off-chain";
import { getDb } from "../db";
import { linkRequest, type RequestLink } from "./request-link";
import { payAgreements, payCycles, payments,requests,workFiles } from "../db/schema";
import { decodeAddress, shortAddress } from "../address";
import { day, duration, moment, money, moneyShort, possessive } from "../format";
import { KEEP_LOVELACE } from "../rules";
import { condition, LABEL_CONDITION, type Condition } from "../graph/conditions";
import { NETWORK, type Network } from "../networks";
import { type AccountView, invalidate, loadProject, projectRow, type ProjectRow } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { onItemConfirmed } from "./item-hooks";
import { payerFor, type PayerInput } from "./opening";
import { publishApp } from "./app-events";
import { notify } from "./notifications";

export type PaymentRow = typeof payments.$inferSelect;
export type PayoutInput = { address: string; unit: string; amount: string; /** Whose payee total it counts for, when not the address (a vesting, a stream). */ payee?: string };
export type Refusal = {
  label: string;
  message: string;
  /** The fix in a sentence. */
  fix: string | null;
  /** The graph's condition for it, with its copy and a fix a page can act on. */
  condition?: Condition;
  /** For "Pay {left}": which payout to set, and to what (base units). */
  setAmount?: { address: string | null; unit: string; amount: string };
  /** Why the fix's amount is what it is: the rule that set it. */
  fixNote?: string;
  /** The button that fills in the most every rule allows ("Pay ₳ 40", "Use ₳ 4,946.20"), when the rule's own fix is something else. */
  amountCopy?: string;
  /** Every other rule the typed amount breaks, the biggest overshoot first. */
  also?: string[];
  /** The network fee the bounds took off (lovelace), so a sheet's Max uses the same figure. */
  feeAssumed?: string;
};
export type CheckResult = { ok: true; after: { unit: string; left: string; cap: string | null; spent: string }[]; fee: string } | { ok: false; refusal: Refusal };

type Spends = {
  wallet: string;
  control: string;
  signers: string;
  terms: string;
  collateral: { ref: string; address: string } | null;
  /** Which of the account's records the item spends or reads (all four when absent, as a payment does). */
  reads?: ("wallet" | "control" | "signers" | "terms")[];
  /** Other outputs it spends or reads (a stream, a card, a proposal): gone means stale. */
  extra?: { ref: string; address: string }[];
  /** A transaction that must be on chain before this one can be signed (a plan's earlier step). */
  after?: string;
  /** Every output the body spends, reads or puts up as collateral, checked once it is fully signed. */
  inputs?: { ref: string; address: string }[];
};

type Ref = { txHash: string; outputIndex: number; address: string };
type BodyRefs = { inputs?: Ref[]; referenceInputs?: Ref[]; collateral?: { inputs: Ref[] } | null };

/** Every output a built body depends on: its inputs, reference inputs and collateral. */
function bodyRefs(tx: BodyRefs): { ref: string; address: string }[] {
  const all = [...(tx.inputs ?? []), ...(tx.referenceInputs ?? []), ...(tx.collateral?.inputs ?? [])];
  const seen = new Map(all.map((u) => [`${u.txHash}#${u.outputIndex}`, u.address]));
  return [...seen].map(([ref, address]) => ({ ref, address }));
}

/** Kinds of item, each approved together by the signers and sent by the last signature. */
export type ItemKind = import("../item-words").ItemKind;

const refOf = (u: { input: { txHash: string; outputIndex: number } }) => `${u.input.txHash}#${u.input.outputIndex}`;
const parseRef = (r: string) => ({ txHash: r.split("#")[0]!, outputIndex: Number(r.split("#")[1]) });

const EST_FEE = 600_000n;

/** The fix a person can act on, for each label the rules refuse with. */
function fixFor(label: string, view: AccountView, unit?: string): string | null {
  const limit = view.limits.find((l) => l.unit === (unit ?? "lovelace"));
  switch (label) {
    case "over the period's cap": {
      if (!limit || limit.cap === null) return null;
      const left = BigInt(limit.cap) - BigInt(limit.spent);
      const reset = `${new Date(limit.resetsAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} (in ${duration(Math.max(0, limit.resetsAt - Date.now()))})`;
      return `Pay up to ${moneyShort(limit.unit, left > 0n ? left : 0n).text} now, or the rest after the period resets on ${reset}.`;
    }
    case "not a payee":
      return "Adding them as a payee is a terms change: it applies after the public notice period.";
    case "needs a higher approval tier":
      return "Pick an overseer among who signs, or keep this period's total under the tier.";
    case "over a payee's total":
      return "Pay them only what is left of their total, or raise it with a terms change.";
    case "not enough":
      return "Add money to the account first, from its deposit link.";
    case "the account is paused":
      return "An overseer or the signers can resume it.";
    case "after the end date":
      return "The account has ended: it can only be closed now.";
    case "not enough signers":
      return `Pick ${view.threshold} signers, yourself among them.`;
    case "one period per payment":
      return "Send it after the period resets.";
    case "fee over the cap":
      return "Try again when the network is quieter, or raise the cap with a terms change.";
    default:
      return null;
  }
}

export function refusal(e: unknown, view: AccountView, unit?: string, payouts: PayoutInput[] = [], signers: string[] = [], est = EST_FEE): Refusal | null {
  if (!(e && typeof e === "object" && "label" in e && typeof (e as { label: unknown }).label === "string")) return null;
  const label = (e as { label: string }).label;
  const message = (e as unknown as Error).message;
  const r: Refusal = { label, message, fix: fixFor(label, view, unit) };
  const id = LABEL_CONDITION[label];
  if (!id) return r;
  const u = unit ?? payouts[0]?.unit ?? "lovelace";
  const limit = view.limits.find((l) => l.unit === u);
  const out = payouts.filter((p) => p.unit === u).reduce((s, p) => s + BigInt(p.amount || "0"), 0n);
  const names = (keys: { label: string }[]) => keys.map((k) => k.label).join(" and ");
  switch (id) {
    case "over-month-cap": {
      if (!limit || limit.cap === null) break;
      const left = BigInt(limit.cap) - BigInt(limit.spent);
      const l = left > 0n ? left : 0n;
      r.condition = condition(id, { left: moneyShort(u, l).text, reset_date: `${day(limit.resetsAt)}, in ${duration(Math.max(0, limit.resetsAt - Date.now()))}` });
      // One payee: the fix sets their amount to what's left.
      if (payouts.length === 1 && l > 0n) r.setAmount = { address: payouts[0]!.address, unit: u, amount: l.toString() };
      break;
    }
    case "over-payee-total": {
      const p = payouts.find((x) => {
        const t = view.payees.find((y) => y.address === x.address)?.totals.find((t) => t.unit === x.unit);
        return t && BigInt(t.paid) + BigInt(x.amount) > BigInt(t.total);
      });
      const payee = p && view.payees.find((y) => y.address === p.address);
      const t = payee?.totals.find((x) => x.unit === p!.unit);
      if (!p || !payee || !t) break;
      const left = BigInt(t.total) - BigInt(t.paid);
      r.condition = condition(id, { payee: payee.label, left: moneyShort(p.unit, left).text, total: moneyShort(p.unit, t.total).text });
      if (left > 0n) r.setAmount = { address: p.address, unit: p.unit, amount: left.toString() };
      break;
    }
    case "over-balance": {
      const bal = view.balances.find((b) => b.unit === u)?.quantity ?? "0";
      r.condition = condition(id, { balance: moneyShort(u, bal).text, needed: moneyShort(u, out + (u === "lovelace" ? est : 0n)).text });
      break;
    }
    case "payee-not-listed": {
      const p = payouts.find((x) => !view.payees.some((y) => y.address === x.address));
      r.condition = condition(id, { address: p ? shortAddress(p.address) : "This address" });
      break;
    }
    case "ended":
      r.condition = condition(id, { end_date: view.endDate ? day(view.endDate, { year: true }) : "its end date" });
      break;
    case "over-tier": {
      const t = limit?.tiers.find((x) => x.needs === "overseers");
      r.condition = condition(id, { line: t ? moneyShort(u, t.over).text : "the line", who: names(view.overseers) || "the overseers" });
      break;
    }
    case "fee-over-cap":
      r.condition = condition(id, { fee: "of this payment", cap: money("lovelace", view.maxFee).text });
      break;
    case "not-enough-signers":
      r.condition = condition(id, { need: view.threshold, of: view.members.length, have: signers.filter((k) => view.members.some((m) => m.key === k)).length });
      break;
    case "asset-not-allowed":
      r.condition = condition(id, { assets: ["ada", ...view.deposits.map(() => "its listed tokens")].join(" and ") });
      break;
    default:
      r.condition = condition(id, { account: `${view.network}/${view.slug}` });
  }
  return r;
}

/**
 * The live check: every rule the build checks, run on the loaded account without building. The
 * chain's own evaluation at build is the final word; this is what lets a person see a refusal
 * as they type, named with the rule's own label.
 */
/** `verb` names the fix's button: "Pay ₳ 40" on Pay's sheet, "Use ₳ 4,946.20" where the amount is one part of what leaves (a vesting and its reserve). */
export async function checkPayment(row: ProjectRow, payouts: PayoutInput[], signers: string[], verb = "Pay"): Promise<CheckResult> {
  const { loaded, view } = await loadProject(row);
  return preflight(loaded, view, payouts, signers, Date.now(), await feeEstimate(row.network as Network, row.slug), false, verb);
}

/**
 * The fee to expect before building: the account's last built payment's, rounded up a little (a
 * payment's fee barely moves between payments of the same shape), else a first guess.
 */
export async function feeEstimate(network: Network, slug: string): Promise<bigint> {
  const { db } = await getDb();
  const [last] = await db
    .select({ fee: payments.fee })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, slug), inArray(payments.state, ["collecting", "ready", "sending", "confirmed", "stale", "expired"])))
    .orderBy(desc(payments.number))
    .limit(1);
  return last && last.fee > 0 ? ((BigInt(last.fee) + 9_999n) / 10_000n) * 10_000n : EST_FEE;
}

export async function preflight(loaded: Loaded, view: AccountView, payouts: PayoutInput[], signers: string[], from: number, est = EST_FEE, inner = false, verb = "Pay"): Promise<CheckResult> {
  const { nextState, Refused, credentialOfAddress } = await offchain();
  const firstUnit = payouts[0]?.unit;
  try {
    if (!loaded.wallet) throw new Refused("closed", "The account is closed.");
    if (payouts.length === 0) throw new Refused("nothing to pay", "Add who to pay.");
    const allowed = loaded.scripts.allowed;
    for (const p of payouts) {
      if (!decodeAddress(p.address)) throw new Refused("not an address", "One of the payees isn't a Cardano address.");
      if (BigInt(p.amount) <= 0n) throw new Refused("nothing to pay", "Each amount must be more than zero.");
      if (allowed && !allowed.includes(p.address)) throw new Refused("not a payee", `${p.address.slice(0, 16)}… isn't one of the account's payees.`);
    }
    const count = signers.filter((k) => loaded.signers.members.includes(k)).length;
    if (count < loaded.signers.threshold)
      throw new Refused("not enough signers", `${loaded.signers.threshold} of the account's ${loaded.signers.members.length} signers must approve; ${count} picked.`);

    const outflow = new Map<string, bigint>();
    for (const p of payouts) outflow.set(p.unit, (outflow.get(p.unit) ?? 0n) + BigInt(p.amount));
    // A token output carries about ₳1.2 of ada with it; the fee comes out of the wallet too, and
    // counts against the period's limit like the payment itself (the chain's rule counts it).
    const tokenOutputs = payouts.filter((p) => p.unit !== "lovelace").length;
    outflow.set("lovelace", (outflow.get("lovelace") ?? 0n) + est + BigInt(tokenOutputs) * 1_300_000n);

    // The rules first: a rule's refusal holds whatever the balance, while a short balance is fixed
    // by adding money.
    const paid = payouts.map((p) => ({ payee: credentialOfAddress(p.payee ?? p.address), unit: p.unit, amount: BigInt(p.amount) }));
    const terms = loaded.terms.record;
    const periodEnds = terms.assets.map((a) => (Math.floor(from / a.interval) + 1) * a.interval);
    const upper = Math.min(from + 3_600_000, ...periodEnds, terms.endDate ?? Infinity);
    const next = nextState(loaded, outflow, paid, from, Math.max(from + 1, upper), signers);

    const balance = new Map(view.balances.map((b) => [b.unit, BigInt(b.quantity)]));
    for (const [unit, q] of outflow)
      if ((balance.get(unit) ?? 0n) < q)
        throw new Refused("not enough", `The account holds ${moneyShort(unit, balance.get(unit) ?? 0n).text}; this needs about ${moneyShort(unit, q).text} with the fee.`);
    const after = view.limits.map((l) => {
      const p = next.periods.find((x) => (x.asset.policy === "" ? "lovelace" : x.asset.policy + x.asset.name) === l.unit);
      const spent = p?.spent ?? BigInt(l.spent);
      return { unit: l.unit, spent: spent.toString(), cap: l.cap, left: l.cap === null ? "" : (BigInt(l.cap) - spent).toString() };
    });
    return { ok: true, after, fee: est.toString() };
  } catch (e) {
    const r = refusal(e, view, firstUnit, payouts, signers, est);
    if (!r) throw e;
    if (!inner && payouts.length >= 1 && payouts.every((x) => x.address === payouts[0]!.address) && AMOUNT_RULES.has(r.label))
      await mostThatPasses(r, loaded, view, payouts[0]!, signers, from, est, payouts.slice(1), verb);
    return { ok: false, refusal: r };
  }
}

/** The rules an amount alone can break. */
const AMOUNT_RULES = new Set(["over the period's cap", "over a payee's total", "needs a higher approval tier", "not enough"]);

/**
 * A refused amount's fix is the most that clears every rule at once, never one that a second rule
 * then refuses: each rule's bound for this payee (the limit less the fee it counts, a tier the
 * chosen signers don't meet, what's left of their total, the balance less what stays), the lowest
 * wins, and the check runs again on it before it is offered. The other rules the typed amount
 * breaks are listed under the one the chain names.
 */
async function mostThatPasses(r: Refusal, loaded: Loaded, view: AccountView, p: PayoutInput, signers: string[], from: number, est: bigint, beside: PayoutInput[] = [], verb = "Pay") {
  const u = p.unit;
  // What leaves beside the amount, in its unit (a stoppable vesting's ₳ 2 reserve), counts against every bound too.
  const extra = beside.filter((x) => x.unit === u).reduce((s, x) => s + BigInt(x.amount), 0n);
  const a = BigInt(p.amount) + extra;
  const fee = u === "lovelace" ? est : 0n;
  const m = (q: bigint) => moneyShort(u, q > 0n ? q : 0n).text;
  const andExtra = extra ? ` and the ${m(extra)} reserve beside it` : "";
  const lim = view.limits.find((l) => l.unit === u);
  const spent = lim ? BigInt(lim.spent) : 0n;
  const signed = (keys: string[]) => new Set(signers.filter((k) => keys.includes(k))).size;
  type Bound = { label: string; q: bigint; why: string; broken: string; over: bigint };
  const bounds: Bound[] = [];
  if (lim && lim.cap !== null) {
    const cap = BigInt(lim.cap);
    bounds.push({
      label: "over the period's cap",
      q: cap - spent - fee - extra,
      why: fee ? `what's left of the ${m(cap)} limit, less the ${m(fee)} network fee it counts${andExtra}` : `what's left of the ${m(cap)} limit${extra ? `, less${andExtra.replace(/^ and/, "")}` : ""}`,
      broken: `Over the ${m(cap)} limit: ${m(cap - spent)} is left this period`,
      over: spent + a + fee - cap,
    });
    const rec = loaded.control.record;
    for (const t of lim.tiers) {
      const met = t.needs === "overseers" ? signed(rec.overseers) >= rec.overseerThreshold : signed(loaded.signers.members) >= Number(t.needs);
      if (met) continue;
      const who = t.needs === "overseers" ? view.overseers.map((o) => o.label).join(" or ") || "an overseer" : `${t.needs} signers`;
      const line = BigInt(t.over);
      bounds.push({ label: "needs a higher approval tier", q: line - spent - fee - extra, why: `the most before ${who} must sign too`, broken: `Past ${m(line)} this period, so ${who} must sign too`, over: spent + a + fee - line });
    }
  }
  const payee = view.payees.find((y) => y.address === p.address);
  const total = payee?.totals.find((t) => t.unit === u);
  if (payee && total) {
    const left = BigInt(total.total) - BigInt(total.paid);
    bounds.push({ label: "over a payee's total", q: left - extra, why: `what's left of ${possessive(payee.label)} ${m(BigInt(total.total))} total`, broken: `Over ${possessive(payee.label)} ${m(left)} left of their ${m(BigInt(total.total))} total`, over: a - left });
  }
  const bal = BigInt(view.balances.find((b) => b.unit === u)?.quantity ?? "0");
  const keep = u === "lovelace" ? KEEP_LOVELACE : 0n;
  // The account pays its own network fee, so the balance bound leaves room for it, as the sheets' Max does.
  const less = [keep ? `the ${m(keep)} it keeps as its deposit` : "", fee ? `the ${m(fee)} network fee` : "", extra ? `the ${m(extra)} reserve beside it` : ""].filter(Boolean);
  const lessWords = less.length <= 1 ? (less[0] ?? "") : `${less.slice(0, -1).join(", ")} and ${less.at(-1)}`;
  bounds.push({ label: "not enough", q: bal - keep - fee - extra, why: less.length ? `what ${view.name} holds, less ${lessWords}` : `what ${view.name} holds`, broken: `More than ${view.name} holds: ${m(bal)}`, over: a + fee - bal });

  const also = bounds.filter((b) => b.over > 0n && b.label !== r.label).sort((x, y) => (y.over > x.over ? 1 : y.over < x.over ? -1 : 0));
  if (also.length) r.also = also.map((b) => b.broken);

  delete r.setAmount;
  r.feeAssumed = fee.toString();
  const best = bounds.reduce((x, y) => (y.q < x.q ? y : x));
  // Ada to the cent, down: the figure on the button is the figure the field gets.
  const q = u === "lovelace" ? (best.q / 10_000n) * 10_000n : best.q;
  if (q <= 0n || q >= BigInt(p.amount)) return;
  const again = await preflight(loaded, view, [{ ...p, amount: q.toString() }, ...beside], signers, from, est, true);
  if (!again.ok) return;
  r.setAmount = { address: p.address, unit: u, amount: q.toString() };
  r.fixNote = `The most every rule allows now: ${best.why}.`;
  // A rule an amount fixes offers the amount; the others (add money, add an overseer) keep their own fix, with this as the other way out.
  r.amountCopy = `${verb} ${m(q)}`;
  if (r.condition?.fix?.target === "amount=max") r.condition = { ...r.condition, fix: { ...r.condition.fix, copy: r.amountCopy } };
}

export async function listPayments(network: Network, slug: string): Promise<PaymentRow[]> {
  const { db } = await getDb();
  return db.select().from(payments).where(and(eq(payments.network, network), eq(payments.project, slug))).orderBy(desc(payments.number));
}

/** For a stale payment: the first of the account's own that landed after it was built, which changed what it spends. */
export function landedFirstOf(rows: PaymentRow[], createdAt: string | Date): { number: number; id: string } | null {
  const built = new Date(createdAt).getTime();
  const x = rows
    .filter((c) => c.state === "confirmed" && c.confirmedAt && c.confirmedAt.getTime() > built)
    .sort((a, b) => a.confirmedAt!.getTime() - b.confirmedAt!.getTime())[0];
  return x ? { number: x.number, id: x.id } : null;
}

export async function getPayment(network: Network, id: string): Promise<PaymentRow | null> {
  const { db } = await getDb();
  const [row] = await db.select().from(payments).where(and(eq(payments.network, network), eq(payments.id, id)));
  return row ?? null;
}

export type DraftInput = { evidence?: PaymentEvidence; payouts: (PayoutInput & { label: string })[]; signers: string[]; reason: string; link?: string };

/** Builds the payment and stores it as collecting. Throws a Refused-like error with a label when a rule says no. */
export async function draftPayment(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  input: DraftInput,
  payerInput: PayerInput,
  request?: RequestLink,
  run?:{lines:{agreement:string;dates:string[]}[];rate:import("./prices").Price|null},
  contract?: FormData,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(drafter.keyHash)) throw new Error("Only the account's signers draft payments.");
  if (!input.signers.includes(drafter.keyHash)) throw new Error("You sign a payment you draft: pick yourself.");
  // Exactly the threshold of signers (the body names each, so every one must sign), plus the
  // overseers when a tier needs them.
  const picked = [...new Set(input.signers)];
  const members = picked.filter((k) => loaded.signers.members.includes(k));
  const overseers = loaded.control.record.overseers;
  if (picked.some((k) => !loaded.signers.members.includes(k) && !overseers.includes(k))) throw new Error("Only the account's signers and overseers sign its payments.");
  if (members.length !== loaded.signers.threshold)
    return { ok: false, refusal: { label: "not enough signers", message: `Pick exactly ${loaded.signers.threshold} signers.`, fix: null } };
  input = { ...input, signers: picked };
  if (contract && (input.payouts.length !== 1 || input.evidence || request || run))
    throw Error("Attach a contract to one recipient in a separate payment.");
  const document = contract ? await (await import("./work-requests")).privateContract(contract, input.payouts[0]!.address) : undefined;
  const evidence = document ? { kind: "file" as const, sha256: document.fingerprint }
    : input.evidence === undefined ? undefined : paymentEvidence(input.evidence);
  if (evidence?.kind === "link" && input.link)
    throw new Error("Keep the link private by sending only its fingerprint.");

  const chain = await getChain(network);
  const from = await buildFrom(network);
  const pre = await preflight(loaded, view, input.payouts, input.signers, from);
  if (!pre.ok) {
    await recordRefusal(network, slug, drafter, input, pre.refusal);
    return pre;
  }

  const payer = await payerFor(network, payerInput);
  const { buildPayment } = await offchain();
  let built;
  try {
    built = await buildPayment({
      builder: chain.builder,
      loaded,
      payouts: input.payouts.map((p) => ({ address: p.address, assets: { [p.unit]: BigInt(p.amount) } })),
      signers: input.signers,
      ...(evidence ? { evidence } : {}),
      payer,
      from,
      ttlMs: chain.horizonMs,
    });
  } catch (e) {
    const r = refusal(e, view, input.payouts[0]?.unit, input.payouts, input.signers);
    if (r) {
      await recordRefusal(network, slug, drafter, input, r);
      return { ok: false, refusal: r };
    }
    throw e;
  }
  if(request){
    const x=input.payouts[0],out=readTx(built.tx.tx).outputs[0];
    const amount=x.unit==="lovelace"?out?.value.lovelace:out?.value.assets.find(a=>a.unit===x.unit)?.quantity;
    if(!out||out.address!==x.address||amount!==BigInt(x.amount))throw Error("The network minimum changes this payout. Ask for a revised amount.");
  }
  if (run) {
    const outputs = readTx(built.tx.tx).outputs;
    for (const [i,x] of input.payouts.entries()) {
      const out = outputs[i];
      const amount = x.unit === "lovelace" ? out?.value.lovelace : out?.value.assets.find(a=>a.unit === x.unit)?.quantity;
      if (out?.address !== x.address || amount !== BigInt(x.amount))
        throw Error("The transaction changes a scheduled amount. Check the network minimum and pay terms.");
    }
  }
  if (evidence) {
    const actual = evidenceOfTx(built.tx.tx);
    if (actual?.kind !== evidence.kind || actual.sha256 !== evidence.sha256 ||
        (await offchainServer()).resolveTxHash(built.tx.tx) !== built.tx.txHash)
      throw new Error("The transaction did not include the selected fingerprint. No payment was created.");
  }
  const required = [...new Set(built.tx.missing.map((k) => k.keyHash))];
  const c = built.tx.collateral?.inputs[0];
  const spends: Spends = {
    wallet: refOf(loaded.wallet!.utxo),
    control: refOf(loaded.control.utxo),
    signers: refOf(loaded.signers.utxo),
    terms: refOf(loaded.terms.utxo),
    collateral: c ? { ref: `${c.txHash}#${c.outputIndex}`, address: c.address } : null,
    inputs: bodyRefs(built.tx as unknown as BodyRefs),
  };

  const { db } = await getDb();
  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const payment = await db.transaction(async (tx) => {
    const [m] = await tx.select({ n: max(payments.number) }).from(payments).where(and(eq(payments.network, network), eq(payments.project, slug)));
    const [p] = await tx
      .insert(payments)
      .values({
        id,
        network,
        project: slug,
        number: (m?.n ?? 0) + 1,
        state: "collecting",
        detail: request?.proposal ? {proposal:request.id} : request ? { invoice: request.id } : run ? {payRun:evidence!.sha256} : document ? {contractId:document.id} : {},
        payouts: input.payouts.map((p) => ({ address: p.address, label: p.label, unit: p.unit, amount: p.amount })),
        reason: input.reason,
        link: input.link ?? null,
        drafterKey: drafter.keyHash,
        drafterAddress: drafter.address,
        signers: required,
        signed: [],
        tx: built.tx.tx,
        txHash: built.tx.txHash,
        spends: JSON.stringify(spends),
        fee: Number(built.fee),
        validFrom: built.from,
        validUntil: built.until,
      })
      .returning();
    if (document) {
      const { id: docId, encrypted, ...fields } = document;
      await tx.insert(requests).values({ ...fields, id: docId, kind: "contract", subject: id, payment: id, phase: "linked", network, project: slug });
      await tx.insert(workFiles).values({ id: docId, encrypted });
    }
    if(run){
      // Serialize starting a pay cycle against a change to its recipient.
      for (const id of run.lines.map(line=>line.agreement).sort()) {
        const [active]=await tx.select({id:payAgreements.id}).from(payAgreements)
          .where(and(eq(payAgreements.id,id),eq(payAgreements.stage,"active"))).for("update");
        const [held]=await tx.select({id:requests.id}).from(requests)
          .where(and(eq(requests.kind,"wallet-change"),eq(requests.phase,"sent"),eq(requests.subject,id)));
        if(!active||held)throw Error("A payout wallet changed. Refresh the pay run.");
      }
      const claims=run.lines.flatMap(x=>x.dates.map(due=>({agreement:x.agreement,due,payment:id,rate:run.rate})));
      // A previous attempt may be rebuilt only after a definitive failure.
      for(const line of run.lines){
        const old=await tx.select({id:payments.id}).from(payCycles).innerJoin(payments,eq(payCycles.payment,payments.id))
          .where(and(eq(payCycles.agreement,line.agreement),inArray(payCycles.due,line.dates),inArray(payments.state,["expired","failed","stale","discarded"])));
        if(old.length)await tx.delete(payCycles).where(and(eq(payCycles.agreement,line.agreement),inArray(payCycles.payment,old.map(x=>x.id))));
      }
      const locked=await tx.insert(payCycles).values(claims).onConflictDoNothing().returning({due:payCycles.due});
      if(locked.length!==claims.length)throw Error("A selected pay period already has a payment. Check the current run.");
    }
    if (request) await linkRequest(tx, network, slug, request, id);
    return p!;
  });
  for (const k of input.signers.filter((k) => k !== drafter.keyHash)) {
    const who = view.members.find((m) => m.key === drafter.keyHash)?.label ?? "A signer";
    await notify({
      network,
      recipientKey: k,
      kind: "sign",
      project: slug,
      item: payment.id,
      title: `${who} asked you to sign payment ${payment.number} on ${view.name}`,
      body: input.reason,
      href: `/${network}/sign/${payment.id}`,
    });
  }
  await publishApp({ kind: "payment", network, project: slug, id: payment.id });
  return { ok: true, payment };
}

/** What a kind's builder hands back to be stored as an item. */
export type BuiltItem = {
  tx: { tx: string; txHash: string; missing: { keyHash: string }[]; collateral?: { inputs: Ref[] } | null; inputs?: Ref[]; referenceInputs?: Ref[] };
  fee: bigint;
  from: number;
  until: number;
};

export type ItemSpec = {
  agreement?:{id:string;revision:number};
  document?:{id:string;owner:string;fingerprint:string;encrypted:string;payload:Record<string,unknown>};
  request?: RequestLink;
  kind: ItemKind;
  detail: Record<string, unknown>;
  /** What leaves, for the queue and the payee totals: one row per output that matters. */
  payouts: (PayoutInput & { label: string })[];
  reason: string;
  link?: string;
  /** The account's records it spends or reads, and other outputs whose loss makes it stale. */
  reads?: Spends["reads"];
  extra?: Spends["extra"];
  after?: string;
  /** The bell's line for the other signers: "{who} asked you to sign …". */
  ask: string;
};

/**
 * Stores any kind of item the signers approve together, collecting from the moment it is built.
 * The required signers come from the body itself.
 */
export async function storeItem(network: Network, slug: string, drafter: { keyHash: string; address: string }, spec: ItemSpec, built: BuiltItem, loaded: Loaded, view: AccountView): Promise<PaymentRow> {
  const required = [...new Set(built.tx.missing.map((k) => k.keyHash))];
  const c = built.tx.collateral?.inputs[0];
  const spends: Spends = {
    wallet: loaded.wallet ? refOf(loaded.wallet.utxo) : "",
    control: refOf(loaded.control.utxo),
    signers: refOf(loaded.signers.utxo),
    terms: refOf(loaded.terms.utxo),
    collateral: c ? { ref: `${c.txHash}#${c.outputIndex}`, address: c.address } : null,
    reads: spec.reads,
    extra: spec.extra,
    after: spec.after,
    inputs: bodyRefs(built.tx as unknown as BodyRefs),
  };
  // Who pays the fee, said once here and read by every surface (the box, the read-back, the receipt):
  // when the drafter's wallet gets change back, it put up the inputs, so it pays the fee.
  let detail = spec.detail;
  if (typeof detail.feeBy !== "string") {
    const paysTo = new Set(spec.payouts.map((x) => x.address));
    const outs = (() => {
      try {
        return readTx(built.tx.tx).outputs;
      } catch {
        return [];
      }
    })();
    if (!paysTo.has(drafter.address) && outs.some((o) => o.address === drafter.address)) {
      const by = view.members.find((m) => m.key === drafter.keyHash)?.label ?? view.overseers.find((m) => m.key === drafter.keyHash)?.label;
      if (by) detail = { ...detail, feeBy: by };
    }
  }
  const { db } = await getDb();
  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const item = await db.transaction(async (tx) => {
    const [m] = await tx.select({ n: max(payments.number) }).from(payments).where(and(eq(payments.network, network), eq(payments.project, slug)));
    const [p] = await tx
      .insert(payments)
      .values({
        id,
        network,
        project: slug,
        number: (m?.n ?? 0) + 1,
        state: "collecting",
        kind: spec.kind,
        detail,
        payouts: spec.payouts,
        reason: spec.reason,
        link: spec.link ?? null,
        drafterKey: drafter.keyHash,
        drafterAddress: drafter.address,
        signers: required,
        signed: [],
        tx: built.tx.tx,
        txHash: built.tx.txHash,
        spends: JSON.stringify(spends),
        fee: Number(built.fee),
        validFrom: built.from,
        validUntil: built.until,
      })
      .returning();
    if(spec.document){
      const {id:docId,encrypted,...fields}=spec.document;
      await tx.insert(requests).values({...fields,id:docId,kind:"contract",subject:id,payment:id,phase:"linked",network,project:slug});
      await tx.insert(workFiles).values({id:docId,encrypted});
    }
    if(spec.agreement){
      const a=spec.agreement;
      const [claimed]=await tx.update(payAgreements).set({stage:"pending",changeId:id,revision:a.revision+1})
        .where(and(eq(payAgreements.network,network),eq(payAgreements.project,slug),eq(payAgreements.id,a.id),eq(payAgreements.stage,"accepted"),eq(payAgreements.revision,a.revision))).returning({id:payAgreements.id});
      if(!claimed)throw Error("Payroll terms changed while reviewing. Refresh to see the latest decision.");
    }
    if (spec.request) await linkRequest(tx, network, slug, spec.request, id);
    return p!;
  });
  const who = view.members.find((m) => m.key === drafter.keyHash)?.label ?? "A signer";
  for (const k of required.filter((k) => k !== drafter.keyHash)) {
    await notify({
      network,
      recipientKey: k,
      kind: "sign",
      project: slug,
      item: item.id,
      title: `${who} asked you to sign ${spec.ask} on ${view.name}`,
      body: spec.reason,
      href: `/${network}/sign/${item.id}`,
    });
  }
  await publishApp({ kind: "payment", network, project: slug, id: item.id });
  return item;
}

/**
 * Adds a picked signer's witnesses. Each must verify against the stored body (Mesh checks), the
 * body's hash must not change, and only keys the body requires may be added. A concurrent signer
 * is merged on top by retrying on the version column. The last signature sends the payment.
 */
export async function signPayment(network: Network, id: string, witnesses: string): Promise<PaymentRow> {
  const { mergeWitness } = await offchainServer();
  const { db } = await getDb();
  for (let attempt = 0; attempt < 4; attempt++) {
    const p = await refreshPayment(network, id);
    if (!p) throw new Error("No such payment.");
    if (p.state !== "collecting" && p.state !== "ready") throw new Error(`This payment is ${p.state}; it takes no more signatures.`);
    const after = (JSON.parse(p.spends) as Spends).after;
    if (after) {
      const { isOnChain } = await offchainServer();
      if (!(await isOnChain(await getChain(network), after))) throw new Error("The step before this one hasn't reached the chain yet. Sign once it has.");
    }
    const required = p.signers as string[];
    const merged = await mergeWitness(p.tx, witnesses);
    if (["payment","grant","vesting"].includes(p.kind) && evidenceOfTx(p.tx)?.sha256 !== evidenceOfTx(merged.tx)?.sha256)
      throw new Error("The signature did not preserve this payment’s evidence. Reopen the original payment.");
    const strangers = merged.added.filter((k) => !required.includes(k));
    if (strangers.length) throw new Error("This wallet isn't one of the signers picked for this payment.");
    if (merged.added.length === 0 && !required.some((k) => merged.signed.includes(k) && !(p.signed as string[]).includes(k)))
      throw new Error("This wallet's signature is already on the payment.");
    const signed = required.filter((k) => merged.signed.includes(k));
    const ready = signed.length === required.length;
    const [updated] = await db
      .update(payments)
      .set({ tx: merged.tx, signed, state: ready ? "ready" : "collecting", updatedAt: new Date(), version: p.version + 1 })
      .where(and(eq(payments.id, id), eq(payments.version, p.version)))
      .returning();
    if (!updated) continue;
    await publishApp({ kind: "payment", network, project: p.project, id });
    if (ready) return sendPayment(network, id);
    return updated;
  }
  throw new Error("Others were signing at the same moment. Try again.");
}

/** Sends a ready payment after checking it is still valid and nothing it depends on has gone. */
export async function sendPayment(network: Network, id: string): Promise<PaymentRow> {
  const { db } = await getDb();
  const p = await refreshPayment(network, id);
  if (!p) throw new Error("No such payment.");
  if (p.state !== "ready") return p;
  const chain = await getChain(network);
  const { submitTx } = await offchainServer();
  const [claimed] = await db
    .update(payments)
    .set({ state: "sending", sentAt: new Date(), updatedAt: new Date(), version: p.version + 1 })
    .where(and(eq(payments.id, id), eq(payments.version, p.version)))
    .returning();
  if (!claimed) return (await getPayment(network, id))!;
  try {
    await submitTx(chain, p.tx);
  } catch {
    // The provider may have accepted the body before the response was lost.
    // Keep the exact signed transaction and its hash, never offer a replacement here.
    const [pending] = await db.update(payments)
      .set({ error: "Submission is unverified. We’re checking the original transaction. Do not pay again.", updatedAt:new Date(),version:claimed.version+1 })
      .where(and(eq(payments.id,id),eq(payments.version,claimed.version))).returning();
    await publishApp({kind:"payment",network,project:p.project,id});
    return pending ?? (await getPayment(network,id))!;
  }
  invalidate(network, p.project);
  await publishApp({ kind: "payment", network, project: p.project, id });
  return claimed;
}

/** Moves a payment on to what the chain says now: landed, stale, expired. Cheap for settled ones. */
export async function refreshPayment(network: Network, id: string): Promise<PaymentRow | null> {
  const p = await getPayment(network, id);
  if (!p || !["collecting", "ready", "sending"].includes(p.state)) return p;
  const chain = await getChain(network);
  const { isOnChain, isUnspent } = await offchainServer();
  const { db } = await getDb();
  const set = async (state: string, extra: Partial<PaymentRow> = {}) => {
    const [u] = await db
      .update(payments)
      .set({ state, updatedAt: new Date(), version: p.version + 1, ...extra })
      .where(and(eq(payments.id, id), eq(payments.version, p.version)))
      .returning();
    if (u) {
      invalidate(network, p.project);
      await publishApp({ kind: "payment", network, project: p.project, id });
      if (state === "confirmed") {
        await onItemConfirmed(u).catch(() => null);
        await notifyLanded(u).catch(() => console.warn("Could not send payment notifications",u.id));
      }
    }
    return u ?? (await getPayment(network, id));
  };

  if (await isOnChain(chain, p.txHash)) return set("confirmed", { confirmedAt: new Date(), error: null });
  if (p.state === "sending") {
    // A timeout is inconclusive. Once the chain has passed the signing window,
    // a still-unspent input proves this exact body cannot have landed.
    if (p.sentAt && Date.now()-p.sentAt.getTime()>60_000) {
      const tip=await chainNow(network).catch(()=>null);
      const inputs=(JSON.parse(p.spends) as Spends).inputs??[];
      if (tip && tip>p.validUntil+120_000 && inputs.length) {
        const spent = new Set(readTx(p.tx).inputs.map(i => i.txHash+"#"+i.index));
        for(const input of inputs) {
          if(!spent.has(input.ref)) continue;
          if(await isUnspent(chain,input.address,parseRef(input.ref))===true)
            return set("expired",{error:"The signing window ended and a required input remains unspent."});
        }
      }
      if(!p.error)return set("sending",{error:"Confirmation is taking longer than usual. Check this transaction before making another payment."});
    }
    return p;
  }
  const now = await chainNow(network).catch(() => Date.now());
  if (now >= p.validUntil) return set("expired");

  const row = await projectRow(network, p.project);
  if (!row) return p;
  const spends = JSON.parse(p.spends) as Spends;
  // A plan's later step waits for the one before it: nothing it spends exists yet.
  if (spends.after && !(await isOnChain(chain, spends.after))) return p;
  const { loaded } = await loadProject(row);
  const reads = spends.reads ?? ["wallet", "control", "signers", "terms"];
  const now_ = {
    wallet: loaded.wallet ? refOf(loaded.wallet.utxo) : null,
    control: refOf(loaded.control.utxo),
    signers: refOf(loaded.signers.utxo),
    terms: refOf(loaded.terms.utxo),
  };
  let gone = reads.some((r) => now_[r] !== spends[r]);
  if (!gone && spends.extra?.length)
    for (const x of spends.extra) if ((await isUnspent(chain, x.address, parseRef(x.ref))) === false) gone = true;
  if (gone) {
    if (await isOnChain(chain, p.txHash)) return set("confirmed", { confirmedAt: new Date(), error: null });
    return set("stale", {
      error:
        p.kind === "payment"
          ? "Something this payment spends or reads changed on chain (another payment, a deposit or a settings change). Build it again with the same payees."
          : "Something this spends or reads changed on chain before it was sent. Nothing moved; build it again.",
    });
  }
  // Fully signed and about to go: everything the body depends on is checked on chain now, the
  // drafter's own fee inputs and collateral included (older items recorded the collateral only).
  if (p.state === "ready") {
    const deps = spends.inputs ?? (spends.collateral ? [spends.collateral] : []);
    for (const d of deps) {
      if ((await isUnspent(chain, d.address, parseRef(d.ref))) !== false) continue;
      if (await isOnChain(chain, p.txHash)) return set("confirmed", { confirmedAt: new Date(), error: null });
      const own = d.address === p.drafterAddress || d.ref === spends.collateral?.ref;
      return set("stale", {
        error: own
          ? "The drafter's wallet spent ada this transaction pays its fee or collateral from. Nothing moved; build it again."
          : "Something this spends or reads changed on chain before it was sent. Nothing moved; build it again.",
      });
    }
  }
  return p;
}

export async function refreshOpenPayments(network: Network, slug: string): Promise<void> {
  const { db } = await getDb();
  const open = await db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, slug), inArray(payments.state, ["collecting", "ready", "sending"])));
  for (const o of open) await refreshPayment(network, o.id).catch(() => null);
}

export async function discardPayment(network: Network, id: string, by: string, reason?:string): Promise<PaymentRow> {
  const p = await getPayment(network, id);
  if (!p) throw new Error("No such payment.");
  if (!["collecting", "ready", "stale", "expired", "failed"].includes(p.state)) throw new Error(`A ${p.state} payment can't be discarded.`);
  if (!(p.signers as string[]).includes(by) && p.drafterKey !== by) throw new Error("Only its signers can discard a payment.");
  const { db } = await getDb();
  const review = p.kind==="payment" && p.state==="collecting" && by!==p.drafterKey;
  const why=typeof reason==="string"?reason.trim():"";
  if(review && (!why || why.length>280))throw Error("Give the payment author a reason of up to 280 characters.");
  const [u] = await db.update(payments).set({ state: "discarded", closedBy: by, updatedAt: new Date(), version: p.version + 1 }).where(and(eq(payments.id,id),eq(payments.version,p.version))).returning();
  if (!u) throw new Error("This payment just changed. Reload to check its current status.");
  if(review)await notify({network,recipientKey:p.drafterKey,kind:"payment-declined",project:p.project,item:id,
    title:"Payment "+p.number+" was declined",body:why,href:"/"+network+"/sign/"+id});
  await publishApp({ kind: "payment", network, project: p.project, id });
  return u;
}

export async function reviewFeedback(p:PaymentRow,key?:string) {
  if(!key||p.state!=="discarded"||p.kind!=="payment"||![p.closedBy,p.drafterKey].includes(key))return null;
  const {notifications:n}=await import("../db/schema");
  const {db}=await getDb();
  const [row]=await db.select({body:n.body}).from(n).where(and(eq(n.network,p.network),eq(n.project,p.project),eq(n.recipientKey,p.drafterKey),eq(n.item,p.id),eq(n.kind,"payment-declined")));
  return row?.body??null;
}

async function notifyLanded(p: PaymentRow) {
  // What happened, where and to whom: "Glacier core team paid Abena ₳ 25".
  const row = await projectRow(p.network as Network, p.project).catch(() => null);
  const issued=(row?.setup as {govern?:{token?:{unit?:string;terms:{ticker:string;decimals:number}}}}|null)?.govern?.token;
  const payouts=p.payouts as (PayoutInput & {label?:string})[];
  const amount=(x:PayoutInput)=>money(x.unit,x.amount,issued?.unit===x.unit?issued.terms:undefined).text;
  const team=new Set([p.drafterKey, ...(p.signers as string[])]);
  if (p.kind === "grant" || p.kind === "release" || p.kind === "recovery") {
    const network = p.network as Network;
    const origin = p.kind === "grant" ? p : await getPayment(network, (p.detail as {grant: string}).grant);
    if (!origin || origin.kind !== "grant" || origin.project !== p.project) return;
    const plan = origin.detail as import("../business").GrantPlan;
    const account = row && await loadProject(row).catch(() => null);
    for (const member of account?.view.members ?? []) team.add(member.key);
    for (const reviewer of plan.reviewers) team.add(reviewer);
    if (plan.arbiter) team.add(plan.arbiter);
    team.add(plan.owner);
    const title = p.kind === "grant" ? "Milestone grant funded" : p.kind === "recovery" ? "Grant balance returned" :
      "Tranche " + ((p.detail as {index: number}).index + 1) + " released";
    await Promise.allSettled([...team].map(recipientKey => notify({
      network, recipientKey, kind: p.kind, project: p.project, item: p.id, title, body: plan.title,
      href: `/${network}/${p.project}/pay/milestones?id=${origin.id}`,
    })));
    return;
  }
  if(p.kind==="vesting"||p.kind==="stop"){
    const detail=p.detail as {recipient?:string;recipientAddress?:string;schedule?:string};
    const key=decodeAddress(detail.recipientAddress??detail.recipient??"");
    const account=row?await loadProject(row).catch(()=>null):null;
    for(const signer of account?.view.members??[])team.add(signer.key);
    if(p.kind==="stop")for(const reviewer of account?.view.overseers??[])team.add(reviewer.key);
    const lines=p.kind==="stop"?stopLines(detail):[];
    if(lines.length>1){
      for(const line of lines){
        const recipient=decodeAddress(line.recipientAddress);
        if(!recipient?.keyPayment)continue;
        team.delete(recipient.paymentHash);
        await notify({network:p.network as Network,recipientKey:recipient.paymentHash,kind:p.kind,project:p.project,item:p.id+"/"+line.schedule,
          title:"Continuous pay stopped",body:row?.name??p.project,href:"/"+p.network+"/"+p.project+"/vesting/"+line.schedule});
      }
    }
    const id=lines.length>1?null:detail.schedule??(account&&p.tx?await (await import("./vesting")).scheduleIdOfTx(account.loaded,p.tx).catch(()=>null):null);
    const href=id?`/${p.network}/${p.project}/vesting/${id}`:`/${p.network}/sign/${p.id}`;
    if(key?.keyPayment){
      team.delete(key.paymentHash);
      await notify({network:p.network as Network,recipientKey:key.paymentHash,kind:p.kind,project:p.project,item:p.id,
        title:p.kind==="stop"?"Continuous pay stopped":"A new payment is set aside for you",
        body:p.reason,href});
    }
    for(const recipientKey of team)await notify({
      network:p.network as Network,recipientKey,kind:p.kind,project:p.project,item:p.id,href,
      title:p.kind==="stop"?"Continuous pay stopped and the reserve returned":`${row?.name??p.project} funded a payment schedule`,
      body:p.reason,
    });
    return;
  }
  const paid=payouts.map(x=>`${x.label || shortAddress(x.address)} ${amount(x)}`).join(", ");
  if(p.kind==="payment"||p.kind==="execute"){
    const byRecipient=new Map<string,string[]>();
    for(const x of payouts){
      const to=decodeAddress(x.address);
      if(!to?.keyPayment || team.has(to.paymentHash))continue;
      byRecipient.set(to.paymentHash,[...(byRecipient.get(to.paymentHash)??[]),amount(x)]);
    }
    for(const [recipientKey,amounts] of byRecipient){
      await notify({
        network:p.network as Network,recipientKey,kind:"received",project:p.project,item:p.id,
        title:`Received ${amounts.join(" + ")} from ${row?.name??p.project}`,
        body:p.reason,href:`/${p.network}/sign/${p.id}`
      });
    }
  }
  for (const k of team) {
    await notify({
      network: p.network as Network,
      recipientKey: k,
      kind: "paid",
      project: p.project,
      item: p.id,
      title: p.kind === "payment" || !paid ? (p.kind === "payment" ? `${row?.name ?? p.project} paid ${paid}` : `${row?.name ?? p.project}: ${itemTitle(p.kind, p.number, p.detail).toLowerCase()} is on chain`) : `${row?.name ?? p.project} paid ${paid}`,
      body: p.reason,
      href: `/${p.network}/sign/${p.id}`,
    });
  }
  // A change waits its notice, then someone applies it: tell them when, so it reaches their bell.
  if (p.kind === "change" && row) {
    const { loaded, view } = await loadProject(row, { fresh: true }).catch(() => ({ loaded: null, view: null }));
    if (loaded && view) {
      const at = loaded.terms.applyAfter ?? p.validUntil + view.noticeMs;
      const d = p.detail as { what?: string; purpose?: { kind: string; card?: string; season?:string } };
      const appliers = view.overseers.length ? view.overseers.map((o) => o.key) : view.members.map((m) => m.key);
      const href = d.purpose?.kind==="recipients"?`/${p.network}/${p.project}/people#payees`:d.purpose?.kind==="membership" && d.purpose.season ? `/${p.network}/${p.project}/membership?season=${d.purpose.season}` : d.purpose?.kind === "card" && d.purpose.card ? `/${p.network}/${p.project}/cards/${d.purpose.card}` : d.purpose ? `/${p.network}/${p.project}/govern` : `/${p.network}/${p.project}/proof`;
      for (const k of appliers)
        await notify({
          network: p.network as Network,
          recipientKey: k,
          kind: "change-notice",
          project: p.project,
          item: p.id,
          title: `${row.name}: change ${p.number} can be applied from ${moment(at)}`,
          body: `${d.what ?? p.reason}. It waits its notice in public first; you apply it then.`,
          href,
        });
    }
  }
}

/** A payment as the browser shows it: no secrets in it, the tx bytes for the read-back. */
export function paymentView(p: PaymentRow) {
  return {
    id: p.id,
    number: p.number,
    state: p.state,
    kind: p.kind as ItemKind,
    evidence: p.kind === "payment" && p.tx ? evidenceOfTx(p.tx) : null,
    detail: p.detail as Record<string, unknown>,
    waitsFor: (JSON.parse(p.spends || "{}") as Spends).after ?? null,
    payouts: p.payouts as (PayoutInput & { label: string })[],
    reason: p.reason,
    link: p.link,
    drafterKey: p.drafterKey,
    signers: p.signers as string[],
    signed: p.signed as string[],
    tx: p.tx,
    txHash: p.txHash,
    fee: String(p.fee),
    validFrom: p.validFrom,
    validUntil: p.validUntil,
    error: p.error,
    createdAt: p.createdAt.toISOString(),
    sentAt: p.sentAt?.toISOString() ?? null,
    confirmedAt: p.confirmedAt?.toISOString() ?? null,
    explorer: NETWORK[p.network as Network].explorer,
  };
}
export type PaymentView = ReturnType<typeof paymentView>;

/**
 * Who paid the fee, for an item stored before that was recorded: the same rule as at storing (the
 * drafter's wallet got change back, so it put up the inputs), so the box, read-back and receipt agree.
 */
export function withFeeBy(p: PaymentView, view: AccountView): PaymentView {
  if (typeof p.detail?.feeBy === "string" || !p.tx) return p;
  const drafter = [...view.members, ...view.overseers].find((m) => m.key === p.drafterKey);
  if (!drafter?.address || p.payouts.some((x) => x.address === drafter.address)) return p;
  try {
    if (readTx(p.tx).outputs.some((o) => o.address === drafter.address)) return { ...p, detail: { ...p.detail, feeBy: drafter.label } };
  } catch {}
  return p;
}

/**
 * A signer's attempt the rules refused before anything was signed: kept, so the proof page shows the
 * rule holding (PROOF-01). It moved no money and has no transaction.
 */
async function recordRefusal(network: Network, slug: string, drafter: { keyHash: string; address: string }, input: DraftInput, r: Refusal) {
  const { db } = await getDb();
  const now = Date.now();
  await db.transaction(async (tx) => {
    const [m] = await tx.select({ n: max(payments.number) }).from(payments).where(and(eq(payments.network, network), eq(payments.project, slug)));
    await tx.insert(payments).values({
      id: randomUUID().replace(/-/g, "").slice(0, 12),
      network,
      project: slug,
      number: (m?.n ?? 0) + 1,
      state: "refused",
      payouts: input.payouts.map((p) => ({ address: p.address, label: p.label, unit: p.unit, amount: p.amount })),
      reason: input.reason,
      link: input.link ?? null,
      drafterKey: drafter.keyHash,
      drafterAddress: drafter.address,
      signers: input.signers,
      signed: [],
      tx: "",
      txHash: "",
      spends: "{}",
      fee: 0,
      validFrom: now,
      validUntil: now,
      error: JSON.stringify(r),
    });
  });
  await publishApp({ kind: "payment", network, project: slug });
}


/**
 * Any item that leaves the wallet through a payment (a vesting, a stream, a card's funding, a voted
 * execution): the same checks as a payment (who signs, every rule as typed), then `buildPayment`
 * with the kind's payouts and extra parts, stored as an item.
 */
export async function draftPaymentItem(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  input: { signers: string[]; voted?: boolean },
  payerInput: PayerInput,
  make: (loaded: Loaded, view: AccountView, from: number) => Promise<{
    payouts: import("yakusoku-off-chain").Payout[];
    parts?: unknown[];
    /** The rows the live check and the queue see. */
    check: (PayoutInput & { label: string })[];
    spec: Omit<ItemSpec, "payouts">;
  }>,
): Promise<{ ok: true; payment: PaymentRow } | { ok: false; refusal: Refusal }> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(drafter.keyHash)) throw new Error("Only the account's signers draft this.");
  const picked = [...new Set(input.signers.includes(drafter.keyHash) ? input.signers : [drafter.keyHash, ...input.signers])];
  const members = picked.filter((k) => loaded.signers.members.includes(k));
  const overseers = loaded.control.record.overseers;
  if (picked.some((k) => !loaded.signers.members.includes(k) && !overseers.includes(k))) throw new Error("Only the account's signers and overseers sign for it.");
  if (members.length !== loaded.signers.threshold)
    return { ok: false, refusal: { label: "not enough signers", message: `Pick exactly ${loaded.signers.threshold} signers.`, fix: null } };

  const chain = await getChain(network);
  const from = await buildFrom(network);
  let made;
  try {
    made = await make(loaded, view, from);
  } catch (e) {
    const r = refusal(e, view);
    if (r) return { ok: false, refusal: r };
    throw e;
  }
  if (!input.voted) {
    const pre = await preflight(loaded, view, made.check, picked, from);
    if (!pre.ok) return pre;
  }
  const payer = await payerFor(network, payerInput);
  const { buildPayment } = await offchain();
  let built;
  try {
    built = await buildPayment({
      builder: chain.builder,
      loaded,
      payouts: made.payouts,
      parts: made.parts as never,
      signers: picked,
      payer,
      from,
      ttlMs: chain.horizonMs,
      voted: input.voted,
    });
  } catch (e) {
    const r = refusal(e, view, made.check[0]?.unit, made.check, picked);
    if (r) return { ok: false, refusal: r };
    throw e;
  }
  if(made.spec.document&&evidenceOfTx(built.tx.tx)?.sha256!==made.spec.document.fingerprint)
    throw Error("The agreement fingerprint did not match the transaction.");
  const payment = await storeItem(network, slug, drafter, { ...made.spec, payouts: made.check }, { tx: built.tx as never, fee: built.fee, from: built.from, until: built.until }, loaded, view);
  return { ok: true, payment };
}
