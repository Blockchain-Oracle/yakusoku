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
  expired: (p) => `${condition("window-closed", { date: moment(p.validUntil) }).copy}. Nothing was sent`,
  failed: (p) => p.error ?? "The network refused it. No money moved.",
};


export function PaymentCard({
  p,
  view,
  network,
  you,
  role,
  landedFirst,
}: {
  p: PaymentView;
  view: AccountView;
  network: Network;
  you: string | null;
  role: string | null;
  /** For a stale payment: the one that landed first and changed what it spends. */
  landedFirst?: { number: number; id: string } | null;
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
          { payouts: p.payouts, signers: p.signers, reason: p.reason, link: p.link ?? undefined },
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

  return (
    <li id={`p${p.number}`} className="scroll-mt-32 rounded-[18px] bg-raised p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12px] text-ink-3">Payment {p.number}</span>
        <Chip tone={tone}>{p.state === "collecting" ? "signing" : p.state}</Chip>
        <span className="ml-auto t-amount text-[15px] text-ink">{total}</span>
      </div>
      <Link href={`/${network}/sign/${p.id}`} className="group mt-2 block">
        <p className="text-[16px] leading-[22px] tracking-[-0.01em] text-ink group-hover:underline">
          Pay {p.payouts.map((x) => x.label).join(" and ")} · {p.reason}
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
        <span className={cn("text-[13px]", p.state === "failed" ? "text-refused-text" : "text-ink-2")}>
          {p.state === "stale" && landedFirst ? (
            <>
              <Link href={`/${network}/sign/${landedFirst.id}`} className="text-blue hover:underline">
                Payment {landedFirst.number}
              </Link>{" "}
              landed first and spent what this one spends. Nothing was sent
            </>
          ) : (
            (LINE[p.state]?.(p, waiting.map(nameOf)) ?? p.state)
          )}
        </span>
        {p.state === "collecting" && <span className="font-mono text-[11.5px] text-ink-3">closes in {duration(p.validUntil - Date.now())}</span>}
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
          {["collecting", "ready", "stale", "expired", "failed"].includes(p.state) &&
            (you === p.drafterKey || (you && p.signers.includes(you))) &&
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
