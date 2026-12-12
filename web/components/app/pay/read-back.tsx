"use client";

// The read-back (PAY-03), in the order a person checks a payment: one sentence; the account before
// and after; this period before and after; the fee; the rules; who signs; then the details. Every
// figure after "before" comes from the transaction's own bytes, decoded here in the browser: what
// a signer reads is what their wallet signs. If the bytes say anything the draft didn't, the box
// says so and nobody should sign.

import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Identicon } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { CopyText } from "../copy-text";
import { day, duration, moment, money, shortHash, tokenOf, usd } from "@/lib/format";
import { rulesOf } from "@/lib/rules";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { readTx } from "@/lib/tx-read";
import { cn } from "@/lib/utils";
import { itemTitle, payoutVerb } from "@/lib/item-words";

export type Mismatch = string | null;

export function useDecoded(p: Pick<PaymentView, "tx" | "payouts">, view: AccountView) {
  return useMemo(() => {
    if (!p.tx) return null;
    try {
      const tx = readTx(p.tx);
      const wallet = view.addresses.wallet;
      const home = tx.outputs.filter((o) => o.address === wallet);
      const after = new Map<string, bigint>();
      for (const o of home) {
        after.set("lovelace", (after.get("lovelace") ?? 0n) + o.value.lovelace);
        for (const a of o.value.assets) after.set(a.unit, (after.get(a.unit) ?? 0n) + a.quantity);
      }
      // Every payout the draft names must be in the bytes, to that address, for at least that much.
      let mismatch: Mismatch = null;
      for (const x of p.payouts) {
        const got = tx.outputs
          .filter((o) => o.address === x.address)
          .reduce((s, o) => s + (x.unit === "lovelace" ? o.value.lovelace : (o.value.assets.find((a) => a.unit === x.unit)?.quantity ?? 0n)), 0n);
        if (got < BigInt(x.amount)) mismatch = `The transaction pays ${x.label} less than the draft says.`;
      }
      const payeeAddrs = new Set(p.payouts.map((x) => x.address));
      const strays = tx.outputs.filter((o) => o.address !== wallet && !payeeAddrs.has(o.address) && !Object.values(view.addresses).includes(o.address));
      return { tx, after, mismatch, strays };
    } catch {
      return { tx: null, after: new Map<string, bigint>(), mismatch: "These bytes don't read as a Cardano transaction." as Mismatch, strays: [] };
    }
  }, [p.tx, p.payouts, view]);
}

export function ReadBack({
  p,
  view,
  adaUsd,
  you,
  className,
  peopleHref,
}: {
  p: Pick<PaymentView, "tx" | "txHash" | "payouts" | "reason" | "link" | "signers" | "signed" | "validUntil" | "fee"> & { state?: string; number?: number; kind?: string };
  view: AccountView;
  adaUsd: number | null;
  you?: string | null;
  className?: string;
  /** Where names link: the account's People page. Left out inside the Pay sheet, where a link would leave the draft. */
  peopleHref?: string;
}) {
  const nameLink = (label: React.ReactNode, hash: "payees" | "signers" | "overseers", cls?: string) =>
    peopleHref ? (
      <Link href={`${peopleHref}#${hash}`} className={cn("underline-offset-[3px] hover:underline", cls)}>
        {label}
      </Link>
    ) : (
      <span className={cls}>{label}</span>
    );
  const d = useDecoded(p, view);
  const kind = p.kind ?? "payment";
  const verb = payoutVerb(kind);
  const slip = kind === "payment" || kind === "execute" ? "Payslip" : "Read-back";
  const rules = rulesOf(view);
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? `${k.slice(0, 8)}…`;
  const out = new Map<string, bigint>();
  for (const x of p.payouts) out.set(x.unit, (out.get(x.unit) ?? 0n) + BigInt(x.amount));
  const units = [...new Set(["lovelace", ...view.balances.map((b) => b.unit), ...out.keys()])];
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
  const builtBefore = (u: string) => (d?.after.get(u) ?? 0n) + paidOut(u) + (u === "lovelace" ? fee : 0n);

  return (
    // A payslip: typeset on sheet paper, no radius, a ruled top edge (DESIGN, Place objects: Pay).
    <article className={cn("border border-hairline bg-sheet", className)} aria-label={`${slip}${p.number !== undefined ? ` for ${itemTitle(kind, p.number).toLowerCase()}` : ""}`}>
      <header className="flex items-center justify-between gap-3 border-b-[3px] border-double border-ink/70 px-4 py-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-3 sm:px-5">
        <span className="min-w-0 truncate">
          {slip}<span className="max-[399px]:hidden"> · {view.name}</span>
        </span>
        {p.number !== undefined && (
          <span className="shrink-0">
            {itemTitle(kind, p.number)}
            {dead && <span className="ml-2 rounded-[3px] border border-ink-3/60 px-1.5 py-px text-ink-2">not sent</span>}
          </span>
        )}
      </header>
      <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
        {p.payouts.length > 0 ? (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {verb.verb} {p.payouts.map((x, i) => (
              <span key={i}>
                {i > 0 && (i === p.payouts.length - 1 ? " and " : ", ")}
                <span className="whitespace-nowrap">{money(x.unit, x.amount).text}</span> {verb.to} {x.label}
              </span>
            ))}{" "}
            from {view.name}.
            {p.reason && <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">“{p.reason}”</span>}
          </p>
        ) : (
          <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
            {p.reason ? `${p.reason.replace(/\.$/, "")}.` : itemTitle(kind, p.number ?? 0)}
            <span className="mt-1 block text-[14px] leading-5 tracking-normal text-ink-2">No money leaves {view.name}; it pays only its network fee.</span>
          </p>
        )}
        <ul className="-mt-2 space-y-1">
          {p.payouts.map((x, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2 text-[12.5px] text-ink-2">
              <Identicon seed={x.address} size={16} />
              {nameLink(x.label, "payees", "shrink-0 text-blue")}
              <CopyText text={x.address} label={shortAddress(x.address)} className="min-w-0 font-mono text-[11.5px]" />
            </li>
          ))}
        </ul>

        {d?.mismatch && (
          <div role="alert" className="rounded-[12px] bg-refused/10 p-3.5 text-[13.5px] leading-5 text-refused-text">
            <strong className="font-medium">Don&apos;t sign this.</strong> {d.mismatch}
          </div>
        )}
        {d && d.strays.length > 0 && !d.mismatch && (
          <div className="rounded-[12px] bg-waiting/10 p-3.5 text-[13px] leading-5 text-waiting-text">
            It also returns {d.strays.map((o) => money("lovelace", o.value.lovelace).text).join(", ")} of change to {d.strays.map((o) => shortAddress(o.address)).join(", ")}: the wallet that put up the
            collateral and network deposit.
          </div>
        )}

        <Section title={open ? "Before and after" : dead ? "As built, never sent" : "Before and after, as signed"}>
          {units.map((u) => {
            const now = BigInt(view.balances.find((b) => b.unit === u)?.quantity ?? "0");
            const before = open || !d?.tx ? now : builtBefore(u);
            const after = d?.after.get(u) ?? before - (out.get(u) ?? 0n);
            if (before === 0n && after === 0n) return null;
            return (
              <Row
                key={u}
                label={tokenOf(u).name.charAt(0).toUpperCase() + tokenOf(u).name.slice(1)}
                before={money(u, before).text}
                after={money(u, after).text}
                note={dead ? `${view.name} holds ${money(u, now).text} now` : usd(u, after, adaUsd)}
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
          <Row label="Network fee" after={money("lovelace", fee).text} note={`paid by ${view.name} · at most ${money("lovelace", view.maxFee).text}`} />
        </Section>

        <Section title={dead ? `Passed all ${rules.length} rules when built` : `All ${rules.length} rules pass`} tone={dead ? undefined : "kept"}>
          <ul className="space-y-1.5">
            {rules.map((r) => (
              <li key={r.id} className="flex items-start gap-2 text-[13px] leading-[18px] text-ink-2">
                {/* A statement, not a control: a plain tick, no box. */}
                <Check className={cn("mt-[2px] size-3.5 shrink-0", dead ? "text-ink-3" : "text-kept-text")} strokeWidth={2.25} aria-hidden />
                {r.text}
              </li>
            ))}
          </ul>
          {pending && <p className="mt-2.5 text-[12px] leading-[17px] text-ink-3">Checked on these exact bytes when built, and again when sent.</p>}
        </Section>

        <Section title={`Who signs · ${p.signed.length} of ${p.signers.length} signed`}>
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
                    {done ? "signed" : dead ? "not needed" : "waiting"}
                  </span>
                </li>
              );
            })}
          </ul>
          {(!p.state || p.state === "collecting") && <p suppressHydrationWarning className="mt-2.5 text-[12px] leading-[17px] text-ink-3">
            {left > 0 ? `Sign by ${moment(p.validUntil)} (${duration(left)} left). After that it can be rebuilt with the same payees.` : `The signing window closed ${duration(-left)} ago (${moment(p.validUntil)}). Nothing was sent.`}
          </p>}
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
                          <span className="block text-ink">{payee ? payee.label : own === "wallet" ? `Back to ${view.name}` : own ? `${view.name} · ${own}` : "Change"}</span>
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
        <span>{p.signed.length} of {p.signers.length} signed</span>
      </footer>
    </article>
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

function Row({ label, before, after, note }: { label: string; before?: string; after: string; note?: string | null }) {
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
          <span className="whitespace-nowrap">
            {before && <span className="text-ink-3">→ </span>}
            {after}
          </span>
        </span>
        {note && (
          <span className="t-amount block text-pretty text-[11.5px] text-ink-3">
            {note.split(" · ").map((seg, i) => (
              <span key={i}>
                {i > 0 && " "}
                <span className={seg.length <= 30 ? "whitespace-nowrap" : undefined}>
                  {i > 0 && "· "}
                  {seg}
                </span>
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
