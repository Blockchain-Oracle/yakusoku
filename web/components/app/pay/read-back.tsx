"use client";
import {StopBreakdown} from "../vesting/stop-lines";
import {stopLines} from "@/lib/stream-stop";

// The read-back (PAY-03), in the order a person checks a payment: one sentence; the account before
// and after; this period before and after; the fee; the rules; who signs; then the details. Every
// figure after "before" comes from the transaction's own bytes, decoded here in the browser: what
// a signer reads is what their wallet signs. If the bytes say anything the draft didn't, the box
// says so and nobody should sign.

import { CheckEvidence } from "./payment-evidence";
import { evidenceOfTx } from "@/lib/payment-evidence";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { memberInterval } from "@/lib/format";
import { useMemo } from "react";
import { Identicon } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { CopyText } from "../copy-text";
import { day, duration, exactMoment, listWords, moment, money, shortHash, tokenOf, usd, possessive } from "@/lib/format";
import type { CardRead } from "@/lib/server/cards";
import { rulesOf } from "@/lib/rules";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import {readTx, matchesPool, type PoolReview} from "@/lib/tx-read";
import { cn } from "@/lib/utils";
import { itemTitle, payoutVerb } from "@/lib/item-words";
import type { ScheduleTerms } from "@/lib/server/vesting";
import { UnlockCalendar } from "../vesting/unlock-calendar";

export type Mismatch = string | null;

/** `known`: addresses the item names besides the account and its payees (a card's own wallet). */
export function useDecoded(p: Pick<PaymentView, "tx" | "payouts"> & { detail?: Record<string, unknown>; drafterKey?: string }, view: AccountView, known0: string[] = []) {
  return useMemo(() => {
    if (!p.tx) return null;
    try {
      const tx = readTx(p.tx);
      const wallet = view.addresses.wallet;
      const home = tx.outputs.filter((o) => o.address === wallet);
      const after = new Map<string, bigint>();
      for (const o of home) {
        after.set("lovelace", (after.get("lovelace") ?? 0n) + o.value.lovelace);
        // The marker rides on the account's output to say which one it is; it is not money, as on the balance.
        for (const a of o.value.assets) if (a.unit !== view.marker) after.set(a.unit, (after.get(a.unit) ?? 0n) + a.quantity);
      }
      // Every payout the draft names must be in the bytes, to that address, for at least that much.
      let mismatch: Mismatch = null;
      for (const x of p.payouts) {
        const got = tx.outputs
          .filter((o) => o.address === x.address)
          .reduce((s, o) => s + (x.unit === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === x.unit)?.quantity ?? 0n)), 0n);
        if (got < BigInt(x.amount)) mismatch = `The transaction pays ${x.label} less than the draft says.`;
      }
      const issuance=p.detail?.issuance as {unit:string;reference:string;metadata:string;reserve:string}|undefined;
      const reference=tx.mint.find(m=>m.unit.slice(56,64)==="000643b0");
      const record=reference?tx.outputs.find(o=>o.inlineDatum&&o.value.assets.some(a=>a.unit===reference.unit&&a.quantity===1n)):null;
      if(issuance){
        const supply=BigInt(String(p.detail?.supply));
        if(tx.mint.length!==2||!record||record.address!==issuance.metadata||record.value.lovelace!==BigInt(issuance.reserve)||
           reference?.unit!==issuance.reference||reference.quantity!==1n||after.get(issuance.unit)!==supply||
           !tx.mint.some(m=>m.unit===issuance.unit&&m.quantity===supply))
          mismatch="The issued quantity, token identity or receiving account disagrees with the saved plan.";
      }
      if(p.detail?.pool&&!matchesPool(tx,p.detail.pool as PoolReview))
        mismatch="The pool reserves, LP mint or treasury lock disagree with the proposed terms.";
      const payeeAddrs = new Set(p.payouts.map((x) => x.address));
      const known = new Set([
        ...payeeAddrs,
        ...(record?[record.address]:[]),
        ...Object.values(view.addresses),
        ...known0,
        ...(typeof p.detail?.recipientAddress === "string" ? [p.detail.recipientAddress] : []),
        ...(typeof p.detail?.address === "string" ? [p.detail.address] : []),
        // An execution returns the proposer's deposit: theirs, not change.
        ...(typeof p.detail?.refund === "string" ? [p.detail.refund] : []),
      ]);
      const strays = tx.outputs.filter((o) => o.address !== wallet && !known.has(o.address));
      // A wallet that gets change back put up the inputs, so it pays the fee; with none, the account does.
      // Its drafter's wallet built it, so change back to an unnamed address is the drafter's.
      // The server said who pays when it stored the item; the bytes agree, and every surface says the same.
      const feeBy = typeof p.detail?.feeBy === "string" ? p.detail.feeBy : null;
      const payer = feeBy
        ? feeBy
        : strays[0]
        ? (view.members.find((m) => m.address === strays[0]!.address)?.label ??
          view.members.find((m) => m.key === p.drafterKey)?.label ??
          view.overseers.find((m) => m.key === p.drafterKey)?.label ??
          null)
        : null;
      return {
        tx,
        after,
        mismatch,
        strays,
        feeFromAccount: !feeBy && strays.length === 0,
        payer,
      };
    } catch {
      return {
        tx: null,
        after: new Map<string, bigint>(),
        mismatch: "These bytes don't read as a Cardano transaction." as Mismatch,
        strays: [],
        feeFromAccount: true,
        payer: null,
      };
    }
  }, [p.tx, p.payouts, p.detail, p.drafterKey, view, known0]);
}

export function ReadBack({
  p,
  view,
  adaUsd,
  you,
  className,
  peopleHref,
  terms,
  card,
  scheduleHref,
}: {
  p: Pick<PaymentView, "tx" | "txHash" | "payouts" | "reason" | "link" | "signers" | "signed" | "validUntil" | "fee"> & {
    drafterKey?: string;
    state?: string;
    number?: number;
    kind?: string;
    detail?: Record<string, unknown>;
  };
  view: AccountView;
  adaUsd: number | null;
  you?: string | null;
  className?: string;
  /** Where names link: the account's People page. Left out inside the Pay sheet, where a link would leave the draft. */
  peopleHref?: string;
  /** A vesting's terms, read on the server from its outputs' own data. */
  terms?: ScheduleTerms | null;
  /** Where the schedule a stop ends lives. */
  scheduleHref?: string;
  /** A card item's card, its terms from its record. */
  card?: CardRead | null;
}) {
  const nameLink = (label: React.ReactNode, hash: "payees" | "signers" | "overseers", cls?: string) =>
    peopleHref ? (
      <Link href={`${peopleHref}#${hash}`} className={cn("underline-offset-[3px] hover:underline", cls)}>
        {label}
      </Link>
    ) : (
      <span className={cls}>{label}</span>
    );
  const cardKnown = useMemo(() => (card ? [card.address] : []), [card]);
  const d = useDecoded(p, view, cardKnown);
  const kind = p.kind ?? "payment";
  const verb = payoutVerb(kind, p.detail as Record<string, unknown> | undefined);
  const slip = kind === "payment" || kind === "execute" ? "Payment details" : "Transaction details";
  const issued=p.detail?.membership as import("@/lib/server/memberships").Terms|undefined;
  const setup=p.detail?.setup as {held:string;deposits:string;total:string;change:string}|undefined;
  const allRules = rulesOf(view);
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? `${k.slice(0, 8)}…`;
  const out = new Map<string, bigint>();
  for (const x of p.payouts) out.set(x.unit, (out.get(x.unit) ?? 0n) + BigInt(x.amount));
  // Every unit the account holds, pays, or gets from the bytes (a mint's new token has no balance yet).
  const units = [...new Set(["lovelace", ...view.balances.map((b) => b.unit), ...out.keys(), ...(d?.after.keys() ?? [])])];
  const unitLabel = (u: string) => (u === "lovelace" ? "Ada" : tokenOf(u).ticker);
  const fee = d?.tx?.fee ?? BigInt(p.fee);
  const left = p.validUntil - Date.now();
  // Today's balance and this period's spend are "before" only while the payment can still change
  // (collecting, ready). Once it is sent it may land within a block and today's figures already
  // include it, so both sides come from the bytes (what it spent, what it returns); a dead one says
  // what the account holds now beside them.
  const open = !p.state || ["collecting", "ready"].includes(p.state);
  const pending = open || p.state === "sending";
  const dead = !!p.state && ["stale", "expired", "failed", "discarded"].includes(p.state);
  const paidOut = (u: string) =>
    (d?.tx?.outputs ?? [])
      .filter((o) => p.payouts.some((x) => x.address === o.address))
      .reduce((sum, o) => sum + (u === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === u)?.quantity ?? 0n)), 0n);
  const feeFromAccount = d?.feeFromAccount ?? true;
  // An item that moves none of the account's money (a card's wallet, its seeds) meets only the rules
  // that bind every transaction the signers sign: who signs, and the fee cap when the account pays it.
  // A change and a stop keep the whole list: a change alters it, a stop ends money the rules set aside.
  const spendsNothing = p.payouts.length === 0 && kind !== "change" && kind !== "stop";
  const det = p.detail ?? {};
  const pool=det.pool as PoolReview|undefined;
  const issuance=det.issuance as {name:string;decimals:number;unit:string;metadata:string;reserve:string;returned:string}|undefined;
  // An execution is lawful because the holders passed it: that rule leads.
  const vote = kind === "execute" && det.vote && typeof det.vote === "object" ? (det.vote as { yes: string; quorum: string; unit: string }) : null;
  const rules = [
    ...(vote ? [{ id: "vote", text: `Pays what the holders passed: yes ${money(vote.unit, vote.yes).text} reached the ${money(vote.unit, vote.quorum).text} it needed.` }] : []),
    ...(kind==="pause" ? [{id:"pause",text:"Any one signer or overseer can pause outgoing payments."}]
      : kind==="resume" ? [{id:"resume",text:view.overseers.length?view.overseerThreshold+" of "+view.overseers.length+" overseers must approve resuming payments.":view.threshold+" of "+view.members.length+" signers must approve resuming payments."}]
      : spendsNothing ? allRules.filter((r) => r.kind === "signers" || (feeFromAccount && r.kind === "fee")) : allRules),
  ];
  const proposalHref = kind === "execute" && typeof det.proposal === "string" && peopleHref ? peopleHref.replace(/\/people$/, `/govern/${det.proposal}`) : null;
  const refundTo = kind === "execute" && typeof det.refund === "string" ? det.refund : null;
  const refundBack = refundTo ? (d?.tx?.outputs ?? []).filter((o) => o.address === refundTo).reduce((x, o) => x + o.value.lovelace, 0n) : 0n;
  const proofHref = peopleHref?.replace(/\/people$/, "/proof");
  const feeBy = feeFromAccount ? view.name : d?.payer ? `${possessive(d.payer)} wallet` : "the wallet that drafted it";
  const group=kind==="stop"&&Array.isArray(det.stops)?stopLines(det):[];
  const stopHome = kind === "stop" && typeof det.home === "string" ? BigInt(det.home) : 0n;
  const stopUnit = typeof det.unit === "string" ? det.unit : "lovelace";
  const builtBefore = (u: string) => (d?.after.get(u) ?? 0n) + paidOut(u) - (pool&&u==="lovelace"?BigInt(pool.carried):0n) + (u === "lovelace" && feeFromAccount ? fee : 0n) - (group.length?group.reduce((n,line)=>n+BigInt(u==="lovelace"?line.homeAda:u===line.unit?line.home:"0"),0n):u === stopUnit ? stopHome : u==="lovelace" && kind==="stop" ? BigInt(String(det.homeAda??0)) : 0n) - (kind==="launch"?(u==="lovelace"?BigInt(issuance?.returned??"2000000"):d?.tx?.mint.find(m=>m.unit===u)?.quantity??0n):0n);
  // A stop: what its recipient gets, from the bytes; what comes home, from the schedule it spends.
  const stopTo =
    kind === "stop" && typeof det.recipientAddress === "string"
      ? (d?.tx?.outputs ?? [])
          .filter((o) => o.address === det.recipientAddress && o.inlineDatum)
          .reduce((x, o) => x + (stopUnit === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === stopUnit)?.quantity ?? 0n)), 0n)
      : null;
  // A vesting's outputs read as one schedule: its amount, and a stoppable one's reserve beside it.
  const reserve = terms?.reserve ? BigInt(terms.reserve) : 0n;

  return (
    // A payslip: typeset on sheet paper, no radius, a ruled top edge (DESIGN, Place objects: Pay).
    <article className={cn("border border-hairline bg-sheet", className)} aria-label={`${slip}${p.number !== undefined ? ` for ${itemTitle(kind, p.number, p.detail).toLowerCase()}` : ""}`}>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b-[3px] border-double border-ink/70 px-4 py-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-3 sm:px-5">
        <span className="shrink-0">
          {slip}
          <span className="max-[399px]:hidden"> · {view.name}</span>
        </span>
        {p.number !== undefined && (
          <span className="ml-auto text-right">
            {itemTitle(kind, p.number, p.detail)}
            {dead && <span className="ml-2 rounded-[3px] border border-ink-3/60 px-1.5 py-px text-ink-2">not sent</span>}
          </span>
        )}
      </header>
      <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
        {kind==="membership"&&issued?<section className="member-facts">
          <h2>Member terms</h2>
          <div className="tx-item">Refundable deposit<strong>{money("lovelace",issued.principal).text}</strong></div>
          <div className="tx-item">Reward per step<strong>{money("lovelace",issued.amounts[0]!).text}</strong></div>
          <div className="tx-item">Schedule<strong>{issued.amounts.length} × {memberInterval(issued.interval/60000)}</strong></div>
          <div className="tx-item">Policy<CopyText text={issued.policy} label={issued.policy.slice(0,8)+"…"+issued.policy.slice(-6)}/></div>
        </section>:kind === "vesting" && terms ? (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {verb.verb} <span className="whitespace-nowrap">{money(terms.unit, terms.total).text}</span> {verb.to} {view.payees.find((x) => x.key === terms.recipientKey)?.label ?? "its recipient"} from {view.name}
            {reserve > 0n && (
              <>
                , and <span className="whitespace-nowrap">{money("lovelace", reserve).text}</span> held in reserve
              </>
            )}
            .{p.reason && <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">“{p.reason}”</span>}
          </p>
        ) : group.length>1 ? <StopBreakdown detail={det} view={view}/> : kind === "stop" && stopTo !== null ? (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {String(det.recipient)} gets <span className="whitespace-nowrap">{money(stopUnit, stopTo).text}</span>. <span className="whitespace-nowrap">{money(stopUnit, stopHome).text}</span> comes
            home to {view.name}.
            <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">
              {stopTo === 0n ? "No further payment is due" : "This covers earnings"} through{" "}
              <strong className="text-ink">{exactMoment(p.validUntil)}</strong>,
              the latest this stop can land.{" "}
              {stopUnit!=="lovelace"&&typeof det.homeAda==="string"?money("lovelace",det.homeAda).text+" in reserve also returns to the account. ":"The account return includes the reserve. "}
              {typeof det.topUp==="string" && BigInt(det.topUp)>0n && feeBy+" adds "+money("lovelace",det.topUp).text+" to meet the minimum output. "}
              {scheduleHref && (
                <Link href={scheduleHref} className="text-blue underline-offset-[3px] hover:underline">
                  The schedule it stops
                </Link>
              )}
            </span>
          </p>
        ) : p.payouts.length > 0 ? (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {verb.verb}{" "}
            {p.payouts.map((x, i) => (
              <span key={i}>
                {i > 0 && (i === p.payouts.length - 1 ? " and " : ", ")}
                <span className="whitespace-nowrap">{money(x.unit, x.amount).text}</span> {verb.to} {x.label}
              </span>
            ))}{" "}
            from {view.name}.{p.reason && <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">“{p.reason}”</span>}
            {proposalHref && (
              <Link href={proposalHref} className="mt-1 inline-flex items-center gap-1 text-[14px] tracking-normal text-blue underline-offset-[3px] hover:underline">
                The proposal it carries out <ChevronRight className="size-3.5" />
              </Link>
            )}
          </p>
        ) : (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {p.reason ? `${p.reason.replace(/\.$/, "")}.` : itemTitle(kind, p.number ?? 0, p.detail)}
            <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">
              {kind==="launch" ? `${feeBy} funds the metadata and pays the network fee. The 2 ADA reservation goes to ${view.name}.` :
                feeFromAccount ? `${view.name} pays the network fee.` : `${feeBy} pays the network fee.`}
            </span>
          </p>
        )}
        {kind==="membership"&&setup&&<section className="member-facts">
          <h2>Issuer’s wallet</h2>
          <div className="tx-item">{issued?"Season record":"Registry deposit"}<strong>{money("lovelace",setup.held).text}</strong></div>
          {BigInt(setup.deposits)>0n&&<div className="tx-item">Registration deposits<strong>{money("lovelace",setup.deposits).text}</strong></div>}
          <div className="tx-item">Total including fee<strong>{money("lovelace",setup.total).text}</strong></div>
          <p className="text-sm text-ink-2">Funding the reward vault is a separate account payment.</p>
        </section>}
        {kind === "payment" && p.tx && <CheckEvidence evidence={evidenceOfTx(p.tx)} expanded={open} />}
        <ul className="-mt-2 space-y-1">
          {(kind === "stop" && typeof det.recipientAddress === "string"
            ? [{ address: det.recipientAddress, label: String(det.recipient) }]
            : kind === "vesting" && terms && view.payees.some((x) => x.key === terms.recipientKey)
              ? view.payees.filter((x) => x.key === terms.recipientKey).map((x) => ({ address: x.address, label: x.label }))
              : p.payouts.filter((x, i, all) => all.findIndex((y) => y.address === x.address) === i)
          ).map((x, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-ink-2">
              <Identicon seed={x.address} size={16} />
              {/* An address the account has no name for shows once: the address, with its copy button. */}
              {x.label !== shortAddress(x.address) && nameLink(x.label, "payees", "shrink-0 text-blue")}
              <CopyText text={x.address} label={shortAddress(x.address)} className={cn("font-mono text-[11.5px]", x.label !== shortAddress(x.address) && "max-[399px]:basis-full max-[399px]:pl-6")} />
            </li>
          ))}
        </ul>

        {kind === "vesting" && terms && (
          <Section title="Release schedule">
            <UnlockCalendar start={terms.start} cliff={terms.cliff} end={terms.end} atCliff={terms.atCliff} total={terms.total} unit={terms.unit} claimed="0" now={Date.now()} compact />
            <dl className="mt-3">
              {terms.end - terms.start <= 1000 ? <Row label="Unlocks in full" after={moment(terms.end)} /> : <>
              <Row label="Starts" after={moment(terms.start)} />
              {terms.cliff !== null && <Row label="Cliff" after={moment(terms.cliff)} note={`${money(terms.unit, terms.atCliff ?? "0").text} unlocks at once`} />}
              <Row label="Ends" after={moment(terms.end)} note="releases continuously until then" /></> }
              {terms.recovery !== null && <Row label="Recovery" after={moment(terms.recovery)} note="after this, what was never claimed can come home" />}
              <Row
                label="Who can stop it"
                after={terms.stoppable ? `${view.name} (${view.threshold} of ${view.members.length} signers)` : "Nobody, not even the signers"}
                note={terms.stoppable ? "what has vested by then stays the recipient's" : null}
              />
              {reserve > 0n && <Row label="Stream reserve" after={money("lovelace", reserve).text} note="Paid to the recipient at the final claim. Returned to the account if signers stop the schedule." />}
            </dl>
          </Section>
        )}

        {card && (
          <Section title="The card, from its record">
            <dl>
              <Row label="Holder" face={card.holderAddress} after={card.label} note={`${shortAddress(card.holderAddress)} · pays alone, with one signature`} />
              <Row label="Limit" after={`${money("lovelace", card.cap).text} ${card.periodLabel}`} note="network fees count toward it" />
              <Row label="Pays" face={card.payees?.length === 1 ? card.payees[0]!.address : undefined} after={card.payees ? `only ${listWords(card.payees.map((x) => x.label), "and")}` : "any address"} note={card.payees ? card.payees.map((x) => shortAddress(x.address)).join(", ") : null} />
              <Row label="Ends" after={card.until ? day(card.until, { year: true }) : "no end date"} note={card.until ? "it spends nothing after" : "it runs until revoked"} />
              <Row label="Revoked by" after={`any one of ${possessive(view.name)} signers`} note="everything in it comes home" />
              {kind === "card-wallet" && (
                <Row
                  label="Into its wallet"
                  after={money("lovelace", (d?.tx?.outputs ?? []).filter((o) => o.address === card.address).reduce((x, o) => x + o.value.lovelace, 0n)).text}
                  note={`the deposit its wallet keeps · ${shortAddress(card.address)}`}
                />
              )}
            </dl>
            <Link href={card.href} className="mt-2 inline-block text-[13px] text-blue underline-offset-[3px] hover:underline">
              Open card {card.number} ›
            </Link>
          </Section>
        )}
        {kind==="pool"&&pool&&<Section title="Minswap V2 pool and LP lock"><dl>
          <Row label="Trading reserves" after={money("lovelace",pool.ada).text+" + "+money(pool.unit,pool.tokens,{ticker:pool.ticker,decimals:pool.decimals}).text} note="0.30% fee on either side"/>
          <Row label="Held in the pool" after="4.5 ADA" note="Separate from trading reserves"/>
          <Row label="Locked for this treasury" after={BigInt(pool.lp).toLocaleString("en-US")+" LP"} note={"Unlocks "+exactMoment(pool.unlock)+". No early withdrawal."}/>
          </dl><details className="mt-3 break-all text-xs"><summary>Verify pool and LP details</summary><p>Pool · {pool.address}</p><p>Factory · {pool.factory}</p><p>LP · {pool.lpUnit}</p><p>Lock · {pool.lock}</p><p>Return script · {pool.home}</p></details>
        </Section>}
        {kind==="launch"&&issuance&&<Section title="Token issuance"><dl>
          <Row label="Fixed supply" after={money(issuance.unit,String(det.supply),{ticker:String(det.ticker),decimals:issuance.decimals}).text} note={issuance.name+" · "+issuance.decimals+" decimal places"}/>
          <Row label="Project account" after={shortAddress(view.addresses.wallet)} note={"Receives the full supply and the "+money("lovelace",issuance.returned).text+" deposit"}/>
          <Row label="Held with token metadata" after={money("lovelace",issuance.reserve).text} note={"Paid from "+(d?.payer?possessive(d.payer)+" wallet":"the signing wallet")}/>
          <Row label="Metadata and network fee" after={money("lovelace",BigInt(issuance.reserve)+fee).text} note="Total from the funding wallet"/>
          </dl><div className="mt-3 break-all text-xs">Policy <CopyText text={issuance.unit.slice(0,56)} label={issuance.unit.slice(0,56)} className="font-mono break-all whitespace-normal"/></div>
        </Section>}
        {kind === "change" && <ChangeBlock det={det} view={view} until={p.validUntil} />}

        {d?.mismatch && (
          <div role="alert" className="rounded-[12px] bg-refused/10 p-3.5 text-[13.5px] leading-5 text-refused-text">
            <strong className="font-medium">Don&apos;t sign this.</strong> {d.mismatch}
          </div>
        )}
        {d && d.strays.length > 0 && !d.mismatch && kind!=="membership" && kind!=="campaign" && (
          <div className="flex items-start gap-2.5 rounded-[12px] bg-sunken p-3.5 text-[13px] leading-5 text-ink-2">
            <Identicon seed={d.strays[0]!.address} size={16} />
            <span className="min-w-0">
              {money("lovelace", d.strays.reduce((x, o) => x + o.value.lovelace, 0n)).text}{" "}
              goes back to {d.payer ? `${possessive(d.payer)} wallet` : "the wallet that drafted it"} as change.{" "}
              <CopyText text={d.strays[0]!.address} label={shortAddress(d.strays[0]!.address)} className="font-mono text-[11.5px] text-ink-3" />
            </span>
          </div>
        )}

        {refundTo && refundBack > 0n && (
          <div className="flex items-start gap-2.5 rounded-[12px] bg-sunken p-3.5 text-[13px] leading-5 text-ink-2">
            <Identicon seed={refundTo} size={16} />
            <span className="min-w-0">
              {possessive(typeof det.refundLabel === "string" ? det.refundLabel : shortAddress(refundTo))} {money("lovelace", refundBack).text} deposit goes back to them, as the proposal promised: it was never {possessive(view.name)} money.{" "}
              <CopyText text={refundTo} label={shortAddress(refundTo)} className="font-mono text-[11.5px] text-ink-3" />
            </span>
          </div>
        )}

        <Section title={open ? "Before and after" : dead ? "As built, never sent" : "Before and after, as signed"}>
          {units.map((u) => {
            const now = BigInt(view.balances.find((b) => b.unit === u)?.quantity ?? "0");
            const before = open || !d?.tx ? now : builtBefore(u);
            const after = d?.after.get(u) ?? before - (out.get(u) ?? 0n);
            if (before === 0n && after === 0n) return null;
            // A mint's wallet gets its starter's ada back from the store, beside the new token.
            const starter = kind === "launch" && u === "lovelace" && after > before ? `${money("lovelace", after - before).text} reservation returned to the project` : null;
            // A token never travels alone: each output carrying one holds a little ada too, the chain's minimum.
            const ride = !pool && u === "lovelace" && p.payouts.some((x) => x.unit !== "lovelace") ? paidOut("lovelace") - (out.get("lovelace") ?? 0n) : 0n;
            const rides = ride > 0n ? `${money("lovelace", ride).text} goes with the tokens: each payee's share carries a little ada, as the chain requires` : null;
            return (
              <Row
                key={u}
                label={unitLabel(u)}
                before={money(u, before).text}
                after={money(u, after).text}
                note={dead ? `${view.name} holds ${money(u, now).text} now` : (starter ?? rides ?? usd(u, after, adaUsd))}
              />
            );
          })}
          {view.limits
            .filter((l) => open && l.cap !== null && out.has(l.unit))
            .map((l) => {
              const spent = BigInt(l.spent);
              // The fee counts against the ada limit like the payment itself (the chain's rule counts it).
              const next = spent + (out.get(l.unit) ?? 0n) + (l.unit === "lovelace" ? fee : 0n);
              return (
                <Row
                  key={`cap-${l.unit}`}
                  label="This period"
                  before={`${money(l.unit, spent).text} used`}
                  after={`${money(l.unit, next).text} of ${money(l.unit, l.cap!).text}`}
                  note={`${l.unit === "lovelace" ? "fee included · " : ""}resets in ${duration(Math.max(0, l.resetsAt - Date.now()))} (${day(l.resetsAt)})`}
                />
              );
            })}
          <Row label="Network fee" after={money("lovelace", fee).text} note={feeFromAccount ? `paid by ${view.name} · at most ${money("lovelace", view.maxFee).text}` : `paid by ${feeBy}`} />
        </Section>

        {dead ? (
          // Today's rules are not the ones it was built under if a change landed since, so they are
          // not shown as its check; the Proof page has the rules as they stand.
          <Section title="Rules">
            <p className="text-[13px] leading-[18px] text-ink-2">
              It passed {possessive(view.name)} rules when it was built; it never landed, so nothing was spent under them.{" "}
              {proofHref && (
                <Link href={proofHref} className="text-blue underline-offset-[3px] hover:underline">
                  The rules as they stand now
                </Link>
              )}
            </p>
          </Section>
        ) : (
        <Section title={rules.length === 1 ? "Account rule met" : `All ${rules.length} rules pass`} tone="kept">
          {spendsNothing && (
            <p className="mb-2 text-[12.5px] leading-[17px] text-ink-2">No funds leave the account. Only the approval and fee rules apply.</p>
          )}
          <ul className="space-y-1.5">
            {rules.map((r) => (
              <li key={r.id} className="flex items-start gap-2 text-[13px] leading-[18px] text-ink-2">
                {/* A statement, not a control: a plain tick, no box. */}
                <Check className="mt-[2px] size-3.5 shrink-0 text-kept-text" strokeWidth={2.25} aria-hidden />
                {r.text}
              </li>
            ))}
          </ul>
          {kind === "change" && <p className="mt-2.5 text-[12px] leading-[17px] text-ink-2">These are the rules in force now. What the change alters is above; it takes effect only once applied.</p>}
          {pending && <p className="mt-2.5 text-[12px] leading-[17px] text-ink-3">Checked on these exact bytes when built, and again when sent.</p>}
        </Section>
        )}

        <Section title={dead && p.signed.length === 0 ? "Who was to sign" : `Who signs · ${p.signed.length} of ${p.signers.length} signed`}>
          {dead && p.signed.length === 0 && <p className="mb-2.5 text-[12.5px] leading-[18px] text-ink-2">Nobody signed before it closed.</p>}
          <ul className="space-y-2">
            {p.signers.map((k) => {
              const done = p.signed.includes(k);
              const member = view.members.find((m) => m.key === k) ?? view.overseers.find((m) => m.key === k);
              return (
                <li key={k} className="flex items-center gap-2.5 text-[13.5px]">
                  <Identicon seed={member?.address ?? k} size={16} you={k === you} />
                  {nameLink(
                    <>
                      {nameOf(k)}
                      {k === you && " (you)"}
                    </>,
                    view.overseers.some((o) => o.key === k) ? "overseers" : "signers",
                    peopleHref ? "text-blue" : cn("text-ink", k === you && "text-blue"),
                  )}
                  {view.overseers.some((o) => o.key === k) && <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">overseer</span>}
                  {/* A dead payment's signatures count for nothing: no colours, and nobody is waited on. */}
                  <span className={cn("ml-auto flex items-center gap-1 font-mono text-[11.5px]", dead ? "text-ink-3" : done ? "text-kept-text" : "text-waiting-text")}>
                    {done ? <Check className="size-3.5" /> : !dead && <span className="size-1.5 rounded-[1px] bg-waiting" />}
                    {done ? "signed" : dead ? "didn't sign" : "waiting"}
                  </span>
                </li>
              );
            })}
          </ul>
          {(!p.state || p.state === "collecting") && (
            <p suppressHydrationWarning className="mt-2.5 text-[12px] leading-[17px] text-ink-3">
              {left > 10 * 365 * 86_400_000
                ? "No signing deadline: it can be signed whenever the signers are ready."
                : left > 0
                ? `Sign by ${moment(p.validUntil)} (${duration(left)} left). ${p.kind === "payment" ? "After that it can be rebuilt with the same payees." : "After that nobody can sign it, and it is drafted again from where it started."}`
                : `The signing window closed ${duration(-left)} ago (${moment(p.validUntil)}). Nothing was sent.`}
            </p>
          )}
        </Section>

        <details className="group/bytes border border-hairline">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[13px] text-ink-2 hover:text-ink">
            What the wallet signs
            <ChevronDown className="size-4 transition-transform group-open/bytes:rotate-180" />
          </summary>
          <div className="space-y-4 border-t border-hairline px-4 py-3.5 text-[12.5px]">
            {d?.tx && (
              <div>
                <div className="t-label mb-1.5">Outputs, from the bytes</div>
                <ul className="space-y-1.5">
                  {d.tx.outputs.map((o) => {
                    const payee = view.payees.find((x) => x.address === o.address);
                    const own = Object.entries(view.addresses).find(([, a]) => a === o.address)?.[0];
                    return (
                      <li key={o.index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                        <span className="min-w-0">
                          <span className="block text-ink">{payee ? payee.label : o.address===issuance?.metadata?"Token metadata": own === "wallet" ? `Back to ${view.name}` : own ? `${view.name} · ${own}` : "Change"}</span>
                          <CopyText text={o.address} label={o.address} className="block whitespace-normal break-all text-left font-mono text-[11px] text-ink-3 [&>span]:whitespace-normal" />
                        </span>
                        <span className="t-amount text-right text-ink">
                          {money("lovelace", o.value.lovelace).text}
                          {o.value.assets
                            .filter((a) => !a.unit.endsWith("77616c6c6574"))
                            .map((a) => (
                              <span key={a.unit} className="block text-ink-2">
                                {money(a.unit, a.quantity).text}
                              </span>
                            ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {d?.tx && (
              <>
                <KV k="Fee" v={money("lovelace", d.tx.fee).text} plain />
                {d.tx.validUntil !== null && (
                  <div>
                    <div className="t-label mb-1">Valid until</div>
                    <div suppressHydrationWarning className="text-ink">
                      slot {d.tx.validUntil.toLocaleString("en-US")} <span className="text-ink-3">· {moment(p.validUntil)}</span>
                    </div>
                  </div>
                )}
              </>
            )}
            <div>
              <div className="t-label mb-1">Transaction</div>
              <CopyText text={p.txHash} label={p.txHash} className="block whitespace-normal break-all text-left font-mono text-[11.5px] text-ink [&>span]:whitespace-normal" />
            </div>
            {d?.tx && <KV k="Required signers" v={d.tx.requiredSigners.map(nameOf).join(", ") || "none"} plain />}
            <div>
              <div className="t-label mb-1">Scripts it runs</div>
              <ul className="divide-y divide-hairline">
                {view.scripts.map((s) => (
                  <li key={s.name} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1">
                    <span className="text-ink">{s.name}</span>
                    <CopyText text={s.hash} label={shortHash(s.hash)} className="font-mono text-[11px] text-ink-3" />
                  </li>
                ))}
              </ul>
            </div>
            {p.link && <KV k="Link" v={p.link} />}
          </div>
        </details>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-dashed border-hairline px-4 py-2.5 font-mono text-[11px] text-ink-2 sm:px-5">
        <CopyText text={p.txHash} label={`tx ${shortHash(p.txHash)}`} />
        <span>
          {p.signed.length} of {p.signers.length} signed
        </span>
      </footer>
    </article>
  );
}

const MODE_WORDS: Record<string, string> = { team: "its signers", company: "its signers, with overseers", community: "the token holders' vote" };

/** A change item: the terms before and after, its notice, and who applies it once the notice is over. */
function ChangeBlock({ det, view, until }: { det: Record<string, unknown>; view: AccountView; until:number }) {
  const signerSet=det.signerSet as {threshold:number;members:string[];previous:string[];addresses:Record<string,string>} | undefined;
  const settings = (det.settings ?? {}) as { payees?: string[] | null; deposits?:[string,string[]][] };
  const people = (det.people ?? {}) as Record<string, { label: string }>;
  const mode = ((det.terms as { mode?: { kind: string } } | undefined)?.mode?.kind ?? null) as string | null;
  const before = (det.priorPayees as string[] | undefined) ?? view.ref.settings.payees ?? null;
  const after = settings.payees === undefined ? before : settings.payees;
  const name = (a: string) => people[a]?.label ?? view.payees.find((x) => x.address === a)?.label ?? shortAddress(a);
  const words = (xs: string[] | null) => (xs === null ? "anyone" : xs.length === 0 ? "nobody yet" : `only ${listWords(xs.map(name), "and")}`);
  const added = after && before ? after.filter((a) => !before.includes(a)) : [];
  const removed = after && before ? before.filter((a) => !after.includes(a)) : [];
  const payeesChange = JSON.stringify(before) !== JSON.stringify(after);
  const applier = view.overseers.length ? listWords(view.overseers.map((o) => o.label), "or") : "any wallet";
  const purpose = det.purpose as { kind?: string; card?: string } | undefined;
  return (
    <Section title="What changes">
      {det.previousBuild===true&&<p className="mt-3">This account uses an earlier contract. Approval also replaces the rule for receiving project payments. Campaigns tied to the earlier contract keep their original terms.</p>}
      <dl>
        {signerSet && <div className="border-b border-hairline py-3">
          <dt className="text-sm font-medium">New signing authority · {signerSet.threshold} of {signerSet.members.length}</dt>
          {signerSet.members.map(key=><dd key={key} className="mt-2">
            {people[key]?.label ?? view.members.find(m=>m.key===key)?.label ?? "Signer"}
            <code className="block break-all text-xs">{signerSet.addresses[key] ?? view.members.find(m=>m.key===key)?.address ?? key}</code>
          </dd>)}
        </div>}
        {(det.recipients as import("@/lib/draft").DraftPayee[]|undefined)?.map(r=><div key={r.address} className="border-b border-hairline py-3">
          <dt className="font-medium">{r.label}</dt>
          <dd className="break-all font-mono text-xs my-2">{r.address}</dd>
          <dd className="text-sm">{r.total ? r.total+" ADA lifetime limit":"No individual lifetime limit"}</dd>
        </div>)}
        {settings.deposits&&<div className="border-b border-hairline py-3">
           <dt className="text-sm font-medium">Accepted deposits after this change</dt>
           <dd className="mt-2 text-[13px]">ADA</dd>
           {settings.deposits.map(([policy,names])=><dd key={policy} className="mt-3 text-[13px]">
             <span>{names.length?"Only the listed asset names":"All tokens under this policy"}</span>
             <div className="mt-1 font-mono text-xs break-all">{policy}</div>
             {names.map(name=><div key={name} className="font-mono text-xs break-all">{name}</div>)}
           </dd>)}
        </div>}
        {payeesChange && (
          <Row
            label="Pays"
            before={words(before)}
            after={words(after)}
            note={[...added.map((a) => `adds ${name(a)}, ${shortAddress(a)}`), ...(removed.length ? [`removes ${listWords(removed.map(name), "and")}`] : [])]}
          />
        )}
        {mode && mode !== view.mode && <Row label="Who decides" before={MODE_WORDS[view.mode] ?? view.mode} after={MODE_WORDS[mode] ?? mode} />}
        <Row
          label="Notice"
          after={view.noticeMs ? duration(view.noticeMs) : "No additional notice"}
          note={`Signing closes ${moment(until)}. Earliest application after confirmation is ${moment(until+view.noticeMs)}.`}
        />
        <Row label="Then applied by" after={applier} note="Check the current status on the account’s Proof page." />
      </dl>
      {purpose?.kind === "card" && purpose.card && (
        <Link href={`/${view.network}/${view.slug}/cards/${purpose.card}`} className="mt-2 inline-block text-[13px] text-blue underline-offset-[3px] hover:underline">
          Open the card it adds ›
        </Link>
      )}
    </Section>
  );
}

function Section({ title, children, tone }: { title: string; children: React.ReactNode; tone?: "kept" }) {
  return (
    <section>
      <h3 className={cn("t-label mb-2.5", tone === "kept" && "text-kept-text")}>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, before, after, note, face }: { label: string; before?: string; after: string; note?: string | string[] | null; face?: string }) {
  // The value on the row's first line, each part of its detail on a line of its own: never cut mid-phrase.
  // A list keeps each part whole ("adds Card 4 · Kojo, addr…"); a string splits on its " · ".
  const parts = Array.isArray(note) ? note : note ? note.split(" · ") : [];
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-hairline py-2 last:border-b-0">
      <span className="text-[13px] text-ink-2">{label}</span>
      <span className="ml-auto min-w-0 text-right">
        <span className="t-amount block text-[13px] text-ink sm:inline">
          {before && (
            <>
              <span className="whitespace-nowrap text-ink-3">{before}</span>{" "}
            </>
          )}
          {/* An amount never breaks; a value in words ("Glacier core team (2 of 3 signers)") wraps on a phone. */}
          <span className={after.length > 22 ? "text-pretty" : "whitespace-nowrap"}>
            {before && <span className="text-ink-3">→ </span>}
            {face && (
              // The same face this person has on every other screen.
              <span className="mr-1.5 inline-block align-[-3px]">
                <Identicon seed={face} size={14} />
              </span>
            )}
            {after}
          </span>
        </span>
        {parts.length > 0 && (
          <span className="t-amount block text-pretty text-[11.5px] text-ink-3">
            {parts.map((seg, i) => (
              <span key={i} className="block">
                {seg}
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

function KV({ k, v, plain }: { k: string; v: string; plain?: boolean }) {
  return (
    <div>
      <div className="t-label mb-1">{k}</div>
      <div className={cn("break-all text-ink-2", !plain && "font-mono text-[11.5px]")}>{v}</div>
    </div>
  );
}
