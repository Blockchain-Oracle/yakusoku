"use client";

// New payment (PAY-01 to PAY-04): payees from the account's list (no free address: someone new is
// a change, not a payment), an amount each with presets, the rules checked as you type, exactly
// the threshold of signers (the body names each one), a reason, then the read-back decoded from
// the built transaction, then your wallet. A refusal names its rule and the fix before any wallet
// opens.

import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkPaymentAction, draftPaymentAction, signPaymentAction } from "@/lib/actions";
import { day, money, moneyShort, parseAmount, tokenOf, usd, possessive } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView, Refusal } from "@/lib/server/payments";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { Identicon, Label } from "@/components/yk/bits";
import { Btn, Problem, TextField } from "../form";
import { useWallet } from "../wallet";
import { KEEP_LOVELACE, refusalTitle } from "@/lib/rules";
import type { Fix } from "@/lib/graph/conditions";
import { RefusalBox, RetryNote } from "../refusal";
import { ReadBack } from "./read-back";
import { useOrigin } from "@/lib/use-origin";

type Row = { on: boolean; unit: string; amount: string };

/** An amount as typed, with its thousands grouped ("7000.5" → "7,000.5"); anything unreadable stays as typed. */
const grouped = (text: string) => {
  const s = text.replace(/[,\s_]/g, "");
  if (!/^\d+(\.\d*)?$/.test(s)) return text;
  const [w, f] = s.split(".");
  return BigInt(w!).toLocaleString("en") + (f !== undefined ? `.${f}` : "");
};
type After = { unit: string; left: string; cap: string | null; spent: string };
export type Check = { state: "idle" } | { state: "checking" } | { state: "ok"; fee: string; after: After[] } | { state: "refused"; refusal: Refusal } | { state: "error"; message: string };
type Phase = { p: "form" } | { p: "building" } | { p: "review"; pay: PaymentView } | { p: "signing"; pay: PaymentView } | { p: "done"; pay: PaymentView };

export function NewPaymentButton({ variant, ...props }: { network: Network; view: AccountView; you: string; adaUsd: number | null; className?: string; variant?: "primary" | "quiet" }) {
  const search = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(search.get("new") === "1");
  const close = (o: boolean) => {
    setOpen(o);
    if (!o && search.get("new")) router.replace(path, { scroll: false });
  };
  return (
    <>
      <Btn variant={variant} onClick={() => setOpen(true)} className={props.className}>
        New payment
      </Btn>
      <Dialog.Root open={open} onOpenChange={close}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30 dark:bg-black/60 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <Dialog.Content
            aria-describedby={undefined}
            className="rise fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl bg-sheet shadow-[var(--shadow-float)] focus:outline-none sm:inset-y-3 sm:right-3 sm:left-auto sm:max-h-none sm:w-[520px] sm:rounded-xl sm:has-[[data-compact]]:bottom-auto"
          >
            {open && <NewPayment {...props} onClose={() => close(false)} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function NewPayment({ network, view, you, adaUsd, onClose }: { network: Network; view: AccountView; you: string; adaUsd: number | null; onClose: () => void }) {
  const w = useWallet();
  const router = useRouter();
  // The sheet's standing tips show until a first payment is built from this browser.
  const [tips] = useState(() => typeof window === "undefined" || !localStorage.getItem("yk-pay-tips"));
  const body = useRef<HTMLDivElement>(null);
  const units = useMemo(() => ["lovelace", ...view.limits.map((l) => l.unit).filter((u) => u !== "lovelace")], [view.limits]);
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(view.payees.map((p, i) => [p.key, { on: i === 0, unit: "lovelace", amount: "" }])));
  const others = view.members.filter((m) => m.key !== you).map((m) => m.key);
  const [signers, setSigners] = useState<string[]>(() => [you, ...others.slice(0, view.threshold - 1)]);
  const [overseers, setOverseers] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [link, setLink] = useState("");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // The network fee counts against the limit, so Max leaves room for it: the last check's figure, else a cautious guess.
  const [fee, setFee] = useState(900_000n);
  useEffect(() => {
    if (check.state === "ok") setFee(BigInt(check.fee));
    else if (check.state === "refused" && check.refusal.feeAssumed) setFee(BigInt(check.refusal.feeAssumed));
  }, [check]);
  const [phase, setPhase] = useState<Phase>({ p: "form" });
  const [problem, setProblem] = useState<{ title: string; message: string; fix: string | null; refusal?: Refusal } | null>(null);

  // A refusal's fix, done for them: fill the amount that fits, or add the overseers to who signs.
  const applyFix = (fix: Fix, r: Refusal) => {
    if (fix.target === "amount=max" && r.setAmount) {
      const payee = view.payees.find((p) => p.address === r.setAmount!.address);
      if (payee) setRows((x) => ({ ...x, [payee.key]: { ...x[payee.key]!, unit: r.setAmount!.unit, amount: money(r.setAmount!.unit, r.setAmount!.amount).value } }));
    } else if (fix.target === "signers=overseers") setOverseers(view.overseers.map((o) => o.key));
    setProblem(null);
  };

  const payouts = useMemo(
    () =>
      view.payees
        .filter((p) => rows[p.key]?.on)
        .map((p) => {
          const r = rows[p.key]!;
          const q = parseAmount(r.amount, tokenOf(r.unit).decimals);
          return { address: p.address, label: p.label, unit: r.unit, amount: q === null ? "" : q.toString() };
        }),
    [rows, view.payees],
  );
  const complete = payouts.length > 0 && payouts.every((p) => p.amount !== "" && BigInt(p.amount) > 0n);
  const picked = [...signers, ...overseers];

  // The live check, a moment after typing stops. The latest answer wins.
  const seq = useRef(0);
  useEffect(() => {
    if (!complete) return setCheck({ state: "idle" });
    const n = ++seq.current;
    setCheck({ state: "checking" });
    const t = setTimeout(async () => {
      const r = await checkPaymentAction(network, view.slug, payouts, picked);
      if (n !== seq.current) return;
      if (!r.ok) setCheck({ state: "error", message: r.error });
      else if (r.value.ok) setCheck({ state: "ok", fee: r.value.fee, after: r.value.after });
      else setCheck({ state: "refused", refusal: r.value.refusal });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payouts), picked.join(","), complete, network, view.slug]);

  // A tier past which the overseers must sign, crossed by this payment.
  const tierNeeded = view.limits.some((l) => {
    const out = payouts.filter((p) => p.unit === l.unit && p.amount).reduce((s, p) => s + BigInt(p.amount), 0n);
    return out > 0n && l.tiers.some((t) => t.needs === "overseers" && BigInt(l.spent) + out > BigInt(t.over));
  });

  // Past the overseers' line, the overseers sign too: picked for the person, who can still untick.
  useEffect(() => {
    if (tierNeeded) setOverseers((o) => (o.length ? o : view.overseers.map((x) => x.key)));
  }, [tierNeeded, view.overseers]);
  const overseerLine = view.limits.flatMap((l) => l.tiers.filter((t) => t.needs === "overseers").map((t) => moneyShort(l.unit, t.over).text))[0] ?? null;

  // A new step starts at its top: the read-back's first line is the payment itself.
  const stepKey = phase.p === "building" ? "form" : phase.p === "signing" ? "review" : phase.p;
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [stepKey]);

  const build = async () => {
    setProblem(null);
    if (!w.connected) return w.openConnect("Connect the wallet you signed in with. It signs this payment.");
    if (!reason.trim()) return setProblem({ title: "Add a reason", message: "One line saying what this pays for. It goes on chain with the payment.", fix: null });
    setPhase({ p: "building" });
    const r = await draftPaymentAction(network, view.slug, { payouts, signers: picked, reason: reason.trim(), link: link.trim() || undefined }, await w.payer());
    if (!r.ok) {
      setPhase({ p: "form" });
      return setProblem({ title: r.refusal ? refusalTitle(r.refusal.label) : "Couldn't build the payment", message: r.error, fix: r.refusal?.fix ?? null, refusal: r.refusal });
    }
    localStorage.setItem("yk-pay-tips", "1");
    setPhase({ p: "review", pay: r.value });
  };

  const sign = async (pay: PaymentView) => {
    setProblem(null);
    setPhase({ p: "signing", pay });
    try {
      const total = pay.payouts.map((x) => `${moneyShort(x.unit, x.amount).text} to ${x.label}`).join(", ");
      const witnesses = await w.signTx(pay.tx, `Payment ${pay.number} · ${total} · fee ${moneyShort("lovelace", pay.fee).text}`);
      const r = await signPaymentAction(network, pay.id, witnesses);
      if (!r.ok) {
        setPhase({ p: "review", pay });
        return setProblem({ title: "Your signature wasn't added", message: r.error, fix: null });
      }
      setPhase({ p: "done", pay: r.value });
      // The queue behind the sheet shows the signature at once.
      router.refresh();
    } catch (e) {
      setPhase({ p: "review", pay });
      setProblem(
        isRefusal(e)
          ? { title: "You declined. Nothing was signed.", message: "The draft waits for you here and on its signing page.", fix: null }
          : { title: "Your wallet couldn't sign", message: e instanceof Error ? e.message : String(e), fix: null },
      );
    }
  };

  const step = phase.p === "form" || phase.p === "building" ? 1 : phase.p === "done" ? 3 : 2;

  return (
    <>
      <div className="flex items-center justify-between border-b border-hairline px-5 py-4 sm:px-6">
        <div>
          <Label>Step {step} of 3 · {view.name}</Label>
          <Dialog.Title className="mt-1 text-[19px] leading-6 tracking-[-0.015em] text-ink">
            {phase.p === "done" ? "Signed" : phase.p === "review" || phase.p === "signing" ? "Read it back, then sign" : "New payment"}
          </Dialog.Title>
        </div>
        <Dialog.Close className="grid size-9 place-items-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink" aria-label="Close">
          <X className="size-4" />
        </Dialog.Close>
      </div>

      <div ref={body} className={cn("flex-1 overflow-y-auto px-5 py-5 sm:px-6", (phase.p === "review" || phase.p === "signing") && "bg-raised")}>
        {(phase.p === "form" || phase.p === "building") && (
          <div className="space-y-7">
            <fieldset>
              <legend className="t-label mb-3">Who to pay</legend>
              {view.payees.length === 0 && (
                <p className="text-[14px] text-ink-2">
                  {view.name} has no payees yet. Payees are added by a terms change, public for its notice period.
                </p>
              )}
              <ul className="space-y-2.5">
                {view.payees.map((p) => {
                  const r = rows[p.key]!;
                  const set = (patch: Partial<Row>) => setRows((x) => ({ ...x, [p.key]: { ...x[p.key]!, ...patch } }));
                  const total = p.totals.find((t) => t.unit === r.unit);
                  const lim = view.limits.find((l) => l.unit === r.unit);
                  const bal = BigInt(view.balances.find((b) => b.unit === r.unit)?.quantity ?? "0");
                  const capLeft = lim?.cap ? BigInt(lim.cap) - BigInt(lim.spent) : null;
                  const theirLeft = total ? BigInt(total.total) - BigInt(total.paid) : null;
                  const keep = r.unit === "lovelace" ? KEEP_LOVELACE : 0n;
                  const feePart = r.unit === "lovelace" ? fee : 0n;
                  // Max is the most every rule allows: the lowest of the limit (less the fee it counts), their total and the balance (less what stays).
                  const bounds = [
                    capLeft !== null && { q: capLeft - feePart, why: feePart ? "what's left of the limit, less the network fee it counts" : "what's left of the limit" },
                    theirLeft !== null && { q: theirLeft, why: `what's left of ${possessive(p.label)} total` },
                    // The account pays its own network fee: the balance bound leaves room for it.
                    {
                      q: bal - keep - feePart,
                      why: keep ? `what ${view.name} holds, less the ${moneyShort(r.unit, keep).text} it keeps as its deposit${feePart ? " and the network fee" : ""}` : `what ${view.name} holds`,
                    },
                  ].filter((x): x is { q: bigint; why: string } => !!x);
                  const most = bounds.reduce((a, b) => (b.q < a.q ? b : a));
                  // Ada to the cent, down, as the server's "Use" offers it.
                  const max = r.unit === "lovelace" ? (most.q / 10_000n) * 10_000n : most.q;
                  const t = tokenOf(r.unit);
                  const presets: { label: string; q: bigint }[] = [];
                  // What's left of their total, only while it can be paid now (else Max says the most).
                  if (theirLeft !== null && theirLeft > 0n && theirLeft < max) presets.push({ label: "What's left for them", q: theirLeft });
                  if (max > 0n) presets.push({ label: "Max", q: max });
                  return (
                    <li key={p.key} className={cn("rounded-[14px] border p-3.5 transition-colors", r.on ? "border-hairline bg-raised" : "border-transparent bg-raised/60 hover:bg-raised")}>
                      <label className="flex cursor-pointer items-center gap-3">
                        <input type="checkbox" aria-label={`Pay ${p.label}`} checked={r.on} onChange={(e) => set({ on: e.target.checked })} className="size-4 accent-[var(--color-blue)]" />
                        <Identicon seed={p.address} size={18} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14.5px] text-ink">{p.label}</span>
                          <span className="block truncate font-mono text-[11px] text-ink-3">
                            {total ? `${money(r.unit, total.paid).text} of ${money(r.unit, total.total).text} counted` : `${p.address.slice(0, 18)}…`}
                          </span>
                        </span>
                      </label>
                      {r.on && (
                        <div className="mt-3 space-y-2 pl-7">
                          <div className="flex gap-2">
                            {units.length > 1 && (
                              <select
                                value={r.unit}
                                onChange={(e) => set({ unit: e.target.value })}
                                aria-label="Asset"
                                className="mt-0 h-10 rounded-[10px] border border-hairline bg-paper px-2.5 font-mono text-[13px] text-ink"
                              >
                                {units.map((u) => (
                                  <option key={u} value={u}>
                                    {tokenOf(u).ticker}
                                  </option>
                                ))}
                              </select>
                            )}
                            <TextField
                              label={`Amount to ${p.label}`}
                              value={r.amount}
                              onChange={(v) => set({ amount: v })}
                              onBlur={() => set({ amount: grouped(r.amount) })}
                              mono
                              prefix={t.ticker}
                              inputMode="decimal"
                              placeholder="0"
                              className="flex-1 [&_label]:sr-only"
                              invalid={check.state === "refused" && (parseAmount(r.amount, t.decimals) ?? 0n) > 0n}
                              hint={(() => {
                                const q = parseAmount(r.amount, t.decimals);
                                return q && q > 0n ? (usd(r.unit, q, adaUsd) ?? undefined) : undefined;
                              })()}
                            />
                          </div>
                          {presets.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {presets.map((x) => (
                                <button
                                  key={x.label}
                                  onClick={() => set({ amount: money(r.unit, x.q).value })}
                                  title={money(r.unit, x.q).text}
                                  className="rounded-md border border-hairline px-2 py-1 text-[12px] text-ink-2 hover:bg-sunken hover:text-ink"
                                >
                                  {x.label} · <span className="font-mono">{moneyShort(r.unit, x.q).text}</span>
                                </button>
                              ))}
                            </div>
                          )}
                          {max > 0n && <p className="text-pretty text-[12px] leading-[17px] text-ink-3">Max is {most.why}.</p>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {tips && (
                <p className="mt-2.5 text-[12.5px] leading-[18px] text-ink-3">
                  Someone not on this list can&apos;t be paid: adding a payee is a terms change, public for its notice period.
                </p>
              )}
            </fieldset>

            <CheckLine check={check} view={view} payouts={payouts} adaUsd={adaUsd} network={network} onFix={applyFix} />

            <fieldset>
              <legend className="t-label mb-1">Who signs</legend>
              <p className="mb-3 text-[12.5px] leading-[18px] text-ink-3">
                {view.threshold === 1 ? "Your signature is enough to approve this payment." : `You and ${view.threshold - 1} other ${view.threshold === 2 ? "signer" : "signers"} must approve. Select another signer to swap.`}
                {tips && view.threshold>1 && " Changing who signs means building the transaction again."}
              </p>
              <ul className="space-y-1.5">
                {view.members.map((m) => {
                  const on = signers.includes(m.key);
                  const full = signers.length >= view.threshold;
                  // Ticking someone when enough are picked swaps them in for the last one picked.
                  const pick = (yes: boolean) =>
                    setSigners((s) => {
                      if (!yes) return s.filter((k) => k !== m.key);
                      if (!full) return [...s, m.key];
                      const others = s.filter((k) => k !== you);
                      if (!others.length) return s;
                      return [...s.filter((k) => k !== others[others.length - 1]), m.key];
                    });
                  return (
                    <li key={m.key}>
                      <label className={cn("flex items-center gap-3 rounded-[10px] px-2.5 py-2", m.key === you ? "cursor-default" : "cursor-pointer hover:bg-sunken")}>
                        <input
                          type="checkbox"
                          aria-label={`${m.label} signs`}
                          checked={on}
                          disabled={m.key === you}
                          onChange={(e) => pick(e.target.checked)}
                          className="size-4 accent-[var(--color-blue)]"
                        />
                        <Identicon seed={m.address ?? m.key} size={16} you={m.key === you} />
                        <span className={cn("text-[14px]", m.key === you ? "text-blue" : "text-ink")}>
                          {m.label}
                          {m.key === you && " (you)"}
                        </span>
                      </label>
                    </li>
                  );
                })}
                {view.overseers.map((m) => (
                  <li key={m.key}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 hover:bg-sunken">
                      <input
                        type="checkbox"
                        aria-label={`${m.label} signs too`}
                        checked={overseers.includes(m.key)}
                        onChange={(e) => setOverseers((s) => (e.target.checked ? [...s, m.key] : s.filter((k) => k !== m.key)))}
                        className="size-4 accent-[var(--color-blue)]"
                      />
                      <Identicon seed={m.address ?? m.key} size={16} />
                      <span className="text-[14px] text-ink">{m.label}</span>
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">overseer</span>
                      {overseerLine && <span className="ml-auto text-[12px] text-ink-3">signs too past {overseerLine} this period</span>}
                    </label>
                  </li>
                ))}
              </ul>
              {signers.length < view.threshold && <p className="mt-2 text-[12.5px] text-waiting-text">Pick {view.threshold - signers.length} more.</p>}
              {tierNeeded && overseers.length === 0 && (
                <p className="mt-2 text-[12.5px] leading-[18px] text-waiting-text">This takes the period past the overseers&apos; line: pick an overseer to sign too.</p>
              )}
            </fieldset>

            <div className="space-y-3">
              <TextField label="Reason" value={reason} onChange={setReason} placeholder="December contributor pay" maxLength={64} hint={tips ? "One line. It goes on chain with the payment." : undefined} />
              <TextField label="Link (optional)" value={link} onChange={setLink} placeholder="An invoice or a report" maxLength={200} />
            </div>
          </div>
        )}

        {(phase.p === "review" || phase.p === "signing") && <ReadBack p={phase.pay} view={view} adaUsd={adaUsd} you={you} />}

        {phase.p === "done" && <Done pay={phase.pay} view={view} network={network} you={you} />}

        {problem &&
          (problem.refusal ? (
            <RefusalBox r={problem.refusal} onFix={applyFix} depositHref={`/${network}/${view.slug}/deposit`} className="mt-5" />
          ) : (
            <Problem
              title={problem.title}
              fix={problem.fix ? <span className="text-[13px] text-ink-2">{problem.fix}</span> : problem.title.startsWith("Couldn't") ? <RetryNote /> : null}
              className="mt-5"
            >
              {problem.message}
            </Problem>
          ))}
      </div>

      <div className="border-t border-hairline px-5 py-4 sm:px-6">
        {(phase.p === "form" || phase.p === "building") && (
          <FooterLine check={check} payouts={payouts} complete={complete} short={view.threshold - signers.length} reason={reason} />
        )}
        {(phase.p === "form" || phase.p === "building") && (
          <Btn full busy={phase.p === "building"} disabled={!complete || signers.length !== view.threshold || check.state === "refused" || check.state === "checking"} onClick={build}>
            {phase.p === "building" ? "Building and checking on chain…" : !w.connected ? "Connect your wallet" : "Build it and read it back"}
          </Btn>
        )}
        {(phase.p === "review" || phase.p === "signing") && (
          <div className="flex gap-2">
            <Btn variant="quiet" onClick={() => setPhase({ p: "form" })} disabled={phase.p === "signing"}>
              Back
            </Btn>
            <Btn className="flex-1" busy={phase.p === "signing"} onClick={() => sign(phase.pay)}>
              {phase.p === "signing" ? `Confirm in ${w.walletName ?? "your wallet"}` : `Sign with ${w.connected?.name ?? "your wallet"}`}
            </Btn>
          </div>
        )}
        {phase.p === "done" && (
          <Btn full variant="quiet" onClick={onClose}>
            Close
          </Btn>
        )}
      </div>
    </>
  );
}

export function CheckLine({
  check,
  view,
  payouts,
  adaUsd,
  network,
  onFix,
}: {
  check: Check;
  view: AccountView;
  payouts: { unit: string; amount: string }[];
  adaUsd: number | null;
  network: Network;
  onFix: (fix: Fix, r: Refusal) => void;
}) {
  if (check.state === "idle") return null;
  if (check.state === "checking")
    return (
      <div className="flex items-center gap-2 rounded-[12px] bg-sunken px-3.5 py-3 text-[13px] text-ink-2" aria-live="polite">
        <span className="size-1.5 animate-pulse rounded-[1px] bg-ink-3" /> Checking the rules…
      </div>
    );
  if (check.state === "error")
    return (
      <Problem title="Couldn't check the rules" tone="waiting">
        {check.message}
      </Problem>
    );
  if (check.state === "refused")
    return (
      <div aria-live="polite">
        <RefusalBox r={check.refusal} onFix={onFix} depositHref={`/${network}/${view.slug}/deposit`} />
      </div>
    );
  const out = new Set(payouts.filter((p) => p.amount).map((p) => p.unit));
  return (
    <div className="rounded-[12px] bg-sunken px-3.5 py-3 text-[13px] leading-[19px]" aria-live="polite">
      <div className="flex items-center gap-1.5 text-kept-text">
        <Check className="size-3.5" /> Every rule passes
      </div>
      <ul className="mt-1 space-y-0.5 text-ink-2">
        {/* What the chain's rule will count: the payment, and on ada its fee too. */}
        {check.after
          .filter((a) => a.cap !== null && (out.has(a.unit) || a.unit === "lovelace"))
          .map((a) => {
            const l = view.limits.find((x) => x.unit === a.unit);
            const left = BigInt(a.left) > 0n ? BigInt(a.left) : 0n;
            return (
              <li key={a.unit} title={money(a.unit, left).text}>
                {moneyShort(a.unit, left).text} of the limit left this period after it{a.unit === "lovelace" ? ", fee included" : ""}
                {l ? ` · resets ${day(l.resetsAt)}` : ""}
              </li>
            );
          })}
        <li>
          Network fee about {moneyShort("lovelace", check.fee).text}
          {usd("lovelace", check.fee, adaUsd) ? ` (${usd("lovelace", check.fee, adaUsd)})` : ""}, paid by {view.name}
        </li>
      </ul>
    </div>
  );
}

function Done({ pay, view, network, you }: { pay: PaymentView; view: AccountView; network: Network; you: string }) {
  const [copied, setCopied] = useState(false);
  const waiting = pay.signers.filter((k) => !pay.signed.includes(k) && k !== you);
  const names = waiting.map((k) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer");
  const sent = pay.state === "sending" || pay.state === "confirmed";
  const origin = useOrigin();
  const url = origin ? `${origin}/${network}/sign/${pay.id}` : "";
  return (
    <div className="space-y-5" data-compact>
      <p className="text-[19px] leading-[26px] tracking-[-0.015em] text-ink">
        {sent ? `Payment ${pay.number} is on its way.` : `Payment ${pay.number} has your signature.`}{" "}
        <span className="text-ink-2">{sent ? "Every signature was in, so it went to the network." : `Waiting for ${names.join(" and ")}. They were told in the app.`}</span>
      </p>
      {!sent && (
        <div className="rounded-[14px] bg-raised p-4">
          <div className="text-[13px] text-ink">Signing link</div>
          <p className="mt-0.5 text-[12.5px] text-ink-2">Send it to them however you talk. It opens this read-back and their wallet.</p>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="mt-2 inline-flex max-w-full items-center gap-1.5 text-[12.5px] text-blue hover:underline"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            <span className="truncate font-mono">{url.replace(/^https?:\/\//, "")}</span>
          </button>
        </div>
      )}
      <Link href={`/${network}/sign/${pay.id}`} className="inline-flex text-[13.5px] text-blue hover:underline">
        Follow payment {pay.number}
      </Link>
    </div>
  );
}

const TONE: Record<string, string> = { "ink-2": "text-ink-2", "ink-3": "text-ink-3", "waiting-text": "text-waiting-text", "refused-text": "text-refused-text" };

/** The line above the button: what it will build, or the one thing missing before it can. */
function FooterLine({
  check,
  payouts,
  complete,
  short,
  reason,
}: {
  check: Check;
  payouts: { label: string; unit: string; amount: string }[];
  complete: boolean;
  short: number;
  reason: string;
}) {
  const missing = payouts.find((p) => !p.amount || BigInt(p.amount) <= 0n);
  const [text, tone] = !payouts.length
    ? ["Pick who to pay.", "ink-3"]
    : !complete && missing
      ? [`Enter an amount for ${missing.label}.`, "ink-3"]
      : short > 0
        ? [`Pick ${short} more to sign.`, "waiting-text"]
        : check.state === "checking"
          ? ["Checking the rules…", "ink-3"]
          : check.state === "refused"
            ? [`Refused: ${refusalTitle(check.refusal.label).toLowerCase()}. The fix is above.`, "refused-text"]
            : check.state === "ok"
              ? [
                  `${payouts.map((p) => `${moneyShort(p.unit, p.amount).text} to ${p.label}`).join(", ")} · fee about ${moneyShort("lovelace", check.fee).text} · account rules pass${reason.trim() ? "" : " · add a reason"}`,
                  "ink-2",
                ]
              : ["", "ink-3"];
  if (!text) return null;
  return (
    <p className={cn("mb-2.5 text-[12.5px] leading-[18px]", TONE[tone])} aria-live="polite">
      {text}
    </p>
  );
}
