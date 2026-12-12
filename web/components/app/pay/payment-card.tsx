"use client";

// One open payment in the queue (PAY-02, PAY-05): its state in a line, who has signed, and the one
// thing to do next. Stale and expired ones are rebuilt with the same payees, amounts, reason and
// signers (signatures start again); discarding takes two clicks and says nothing was sent.

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { discardPaymentAction, draftPaymentAction, sendPaymentAction } from "@/lib/actions";
import { duration, moment, money } from "@/lib/format";
import { condition } from "@/lib/graph/conditions";
import type { Network } from "@/lib/networks";
import { DEAD } from "@/lib/payment-states";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { itemTitle, vestingWords } from "@/lib/item-words";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/yk/bits";
import { SignatureDots } from "@/components/yk/decision";
import { Btn, Problem } from "../form";
import { useWallet } from "../wallet";

const LINE: Record<string, (p: PaymentView, names: string[]) => string> = {
  collecting: (p, names) => condition("needs-signatures", { have: p.signed.length, need: p.signers.length, names: names.join(", ") }).copy,
  ready: () => "All signatures in · not sent yet",
  sending: () => "Sent · waiting for the network",
  stale: () => `${condition("stale").copy}. Nothing was sent`,
  expired: (p) => `The signing window closed ${duration(Date.now() - p.validUntil)} ago (${moment(p.validUntil)}). Nothing was sent`,
  failed: (p) => p.error ?? "The network refused it. No money moved.",
};


/**
 * What the item does, in one line, by kind: a payment names who it pays, a vesting who it vests to
 * ("Vest ₳ 300 to Kojo"), and every other item says its own sentence ("Fund card 3 (Kojo, travel)"),
 * never its outputs' labels strung together ("Pay Vesting for Kojo and Its fee reserve…").
 */
function headline(p: Pick<PaymentView, "kind" | "payouts" | "reason" | "detail" | "number">): string {
  const kind = p.kind ?? "payment";
  if (kind === "payment" || kind === "execute") return `Pay ${p.payouts.map((x) => x.label).join(" and ")}${p.reason ? ` · ${p.reason}` : ""}`;
  const words = vestingWords(kind, p.detail as Record<string, unknown>);
  if (words) return p.reason && p.reason !== words ? `${words} · ${p.reason}` : words;
  return p.reason || itemTitle(kind, p.number ?? 0, p.detail);
}

export function PaymentCard({
  p,
  view,
  network,
  you,
  role,
  landedFirst,
  compact = false,
}: {
  p: PaymentView;
  view: AccountView;
  network: Network;
  you: string | null;
  role: string | null;
  /** For a stale payment: the one that landed first and changed what it spends. */
  landedFirst?: { number: number; id: string } | null;
  /** A dead payment folded with others: one short row, not a full card. */
  compact?: boolean;
}) {
  const w = useWallet();
  const router = useRouter();
  const [busy, setBusy] = useState<null | "send" | "rebuild" | "discard">(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer";
  const waiting = p.signers.filter((k) => !p.signed.includes(k));
  const mineToSign = !!you && waiting.includes(you) && p.state === "collecting";
  const onAccount = role === "signer" || role === "overseer";
  const total = p.payouts.map((x) => money(x.unit, x.amount).text).join(" + ");
  const dead = DEAD.includes(p.state);
  // Refused colour only for the network refusing it; stale and expired are a neutral "build it again".
  const tone = p.state === "failed" ? "refused" : dead ? undefined : "waiting";

  const act = async (kind: "send" | "rebuild" | "discard") => {
    setError(null);
    setBusy(kind);
    try {
      if (kind === "send") {
        const r = await sendPaymentAction(network, p.id);
        if (!r.ok) setError(r.error);
      } else if (kind === "discard") {
        const r = await discardPaymentAction(network, p.id);
        if (!r.ok) setError(r.error);
      } else {
        if (!w.connected) return w.openConnect("Connect the wallet you signed in with to build this payment again.");
        const r = await draftPaymentAction(
          network,
          view.slug,
          { payouts: p.payouts, signers: p.signers, reason: p.reason, link: p.link ?? undefined, evidence: p.evidence ?? undefined },
          await w.payer(),
        );
        if (!r.ok) return setError(r.refusal ? `${r.error} ${r.refusal.fix ?? ""}` : r.error);
        router.push(`/${network}/sign/${r.value.id}`);
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
      setConfirming(false);
    }
  };

  const why =
    p.state === "stale" && landedFirst ? (
      <>
        <Link href={`/${network}/sign/${landedFirst.id}`} className="text-blue hover:underline">
          Payment {landedFirst.number}
        </Link>{" "}
        landed first and spent what this one spends. Nothing was sent
      </>
    ) : (
      (LINE[p.state]?.(p, waiting.map(nameOf)) ?? p.state)
    );
  const mayDiscard = !(p.kind==="payment" && p.state==="collecting" && you!==p.drafterKey) && ["collecting", "ready", "stale", "expired", "failed"].includes(p.state) && (you === p.drafterKey || (!!you && p.signers.includes(you)));

  if (compact && dead)
    return (
      <li id={`p${p.number}`} className="scroll-mt-32 py-3 first:pt-1 last:pb-1">
        <div className="flex items-baseline gap-3">
          <Link href={`/${network}/sign/${p.id}`} className="min-w-0 flex-1 text-[14px] leading-5 text-ink hover:underline">
            <span className="mr-2 font-mono text-[11.5px] text-ink-3">{itemTitle(p.kind, p.number, p.detail)}</span>
            {headline(p)}
          </Link>
          <span className="t-amount shrink-0 text-[14px] text-ink-2">{total}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span suppressHydrationWarning className={cn("min-w-0 flex-1 basis-[240px] text-pretty text-[12.5px] leading-[18px]", p.state === "failed" ? "text-refused-text" : "text-ink-3")}>
            {why}.
          </span>
          {onAccount && (
            <span className="flex flex-wrap items-center gap-1.5">
              {confirming ? (
                <>
                  <span className="text-[12.5px] text-ink-2">Discard it? Nothing was sent.</span>
                  <button onClick={() => setConfirming(false)} className="h-8 rounded-[8px] px-2.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
                    Keep
                  </button>
                  <button disabled={busy === "discard"} onClick={() => act("discard")} className="h-8 rounded-[8px] border border-hairline px-2.5 text-[13px] text-ink hover:bg-sunken disabled:opacity-50">
                    {busy === "discard" ? "Discarding…" : "Discard"}
                  </button>
                </>
              ) : (
                <>
                  {role === "signer" && (
                    <button disabled={busy === "rebuild"} onClick={() => act("rebuild")} className="h-8 rounded-[8px] border border-hairline bg-raised px-2.5 text-[13px] text-ink hover:bg-sunken disabled:opacity-50">
                      {busy === "rebuild" ? "Building…" : "Build it again"}
                    </button>
                  )}
                  {mayDiscard && (
                    <button onClick={() => setConfirming(true)} className="h-8 rounded-[8px] px-2.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
                      Discard
                    </button>
                  )}
                </>
              )}
            </span>
          )}
        </div>
        {error && (
          <div className="mt-2">
            <Problem title="That didn't work">{error}</Problem>
          </div>
        )}
      </li>
    );

  return (
    <li id={`p${p.number}`} className="scroll-mt-32 rounded-[18px] bg-raised p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12px] text-ink-3">{itemTitle(p.kind, p.number, p.detail)}</span>
        <Chip tone={tone}>{p.state === "collecting" ? "signing" : p.state}</Chip>
        <span className="ml-auto t-amount text-[15px] text-ink">{total}</span>
      </div>
      <Link href={`/${network}/sign/${p.id}`} className="group mt-2 block">
        <p className="text-[16px] leading-[22px] tracking-[-0.01em] text-ink group-hover:underline">
          {headline(p)}
        </p>
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* Signatures on a dead payment can't be used: its meter would count what no longer counts. */}
        {!dead && (
          <SignatureDots
            have={p.signed.length}
            need={p.signers.length}
            of={p.signers.length}
            names={p.signers.map((k) => ({ short: nameOf(k), signed: p.signed.includes(k), you: k === you }))}
          />
        )}
        <span suppressHydrationWarning className={cn("text-[13px]", p.state === "failed" ? "text-refused-text" : "text-ink-2")}>
          {why}
        </span>
        {p.state === "collecting" && <span suppressHydrationWarning className="font-mono text-[11.5px] text-ink-3">closes in {duration(p.validUntil - Date.now())}</span>}
      </div>

      {error && (
        <div className="mt-3">
          <Problem title="That didn't work">{error}</Problem>
        </div>
      )}

      {onAccount && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-hairline pt-3.5">
          {mineToSign && (
            <Link href={`/${network}/sign/${p.id}`} className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-ink px-3.5 text-[14px] text-on-primary hover:opacity-85">
              Read it back and sign <ArrowRight className="size-3.5" />
            </Link>
          )}
          {p.state === "collecting" && !mineToSign && (
            <Link href={`/${network}/sign/${p.id}`} className="inline-flex h-10 items-center rounded-[10px] border border-hairline px-3.5 text-[14px] text-ink hover:bg-sheet">
              Open
            </Link>
          )}
          {p.state === "ready" && (
            <Btn busy={busy === "send"} onClick={() => act("send")}>
              Send it
            </Btn>
          )}
          {dead && role === "signer" && (
            <Btn variant="quiet" busy={busy === "rebuild"} onClick={() => act("rebuild")}>
              Build it again
            </Btn>
          )}
          {mayDiscard &&
            (confirming ? (
              <span className="ml-auto flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                Discard payment {p.number}? Nothing was sent.
                <Btn variant="ghost" onClick={() => setConfirming(false)}>
                  Keep
                </Btn>
                <Btn variant="quiet" busy={busy === "discard"} onClick={() => act("discard")}>
                  Discard
                </Btn>
              </span>
            ) : (
              <Btn variant="quiet" className="ml-auto" onClick={() => setConfirming(true)}>
                Discard
              </Btn>
            ))}
        </div>
      )}
    </li>
  );
}

/** The folded payments that need building again, discarded together: a second click confirms. Nothing was sent for any of them. */
export function DiscardAll({ network, ids }: { network: Network; ids: string[] }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (ids.length < 2) return null;
  const go = async () => {
    setBusy(true);
    setError(null);
    let failed = 0;
    for (const id of ids) {
      const r = await discardPaymentAction(network, id);
      if (!r.ok) failed++;
    }
    setBusy(false);
    setConfirming(false);
    if (failed) setError(`${failed} of ${ids.length} couldn't be discarded. Try again, or discard them one by one.`);
    router.refresh();
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-hairline pb-2.5 text-[12.5px] text-ink-2">
      {error && <span className="mr-auto text-refused-text">{error}</span>}
      {confirming ? (
        <>
          <span>Discard all {ids.length}? Nothing was sent for any of them.</span>
          <button onClick={() => setConfirming(false)} className="h-8 rounded-[8px] px-2.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
            Keep
          </button>
          <button disabled={busy} onClick={go} className="h-8 rounded-[8px] border border-hairline px-2.5 text-[13px] text-ink hover:bg-sunken disabled:opacity-50">
            {busy ? "Discarding…" : `Discard ${ids.length}`}
          </button>
        </>
      ) : (
        <button onClick={() => setConfirming(true)} className="h-8 rounded-[8px] px-2.5 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
          Discard all {ids.length}
        </button>
      )}
    </div>
  );
}
