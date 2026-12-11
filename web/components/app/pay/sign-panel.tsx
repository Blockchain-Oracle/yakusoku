"use client";

// The signing route's action box: one of the signers the payment names reads it back and signs in
// their wallet; the last signature sends it. Every other state says what happened and what's next.

import { Check, ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { draftPaymentAction, sendPaymentAction, signPaymentAction } from "@/lib/actions";
import { decodeAddress } from "@/lib/address";
import { duration, moment, moneyShort } from "@/lib/format";
import { condition } from "@/lib/graph/conditions";
import { explorerTx, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { isRefusal } from "@/lib/wallet/cip30";
import { Btn, Problem } from "../form";
import { useWallet } from "../wallet";

export function SignPanel({ p, view, network, you }: { p: PaymentView; view: AccountView; network: Network; you: string | null }) {
  const w = useWallet();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer";
  const waiting = p.signers.filter((k) => !p.signed.includes(k));
  const picked = !!you && p.signers.includes(you);
  const signed = !!you && p.signed.includes(you);
  const walletKey = w.connected ? decodeAddress(w.connected.address)?.paymentHash : null;
  const wrongWallet = !!w.connected && !!you && walletKey !== you;
  const tx = explorerTx(network, p.txHash);

  const sign = async () => {
    setProblem(null);
    if (!w.connected) return w.openConnect("Connect the wallet you signed in with. It signs this payment.");
    setBusy(true);
    try {
      const total = p.payouts.map((x) => `${moneyShort(x.unit, x.amount).text} to ${x.label}`).join(", ");
      const witnesses = await w.signTx(p.tx, `Payment ${p.number} · ${total} · fee ${moneyShort("lovelace", p.fee).text}`);
      const r = await signPaymentAction(network, p.id, witnesses);
      if (!r.ok) setProblem({ title: "Your signature wasn't added", message: r.error });
      router.refresh();
    } catch (e) {
      setProblem(
        isRefusal(e)
          ? { title: "You didn't sign", message: "Nothing changed. It waits for you here until the window closes." }
          : { title: "Your wallet couldn't sign", message: e instanceof Error ? e.message : String(e) },
      );
    } finally {
      setBusy(false);
    }
  };

  const rebuild = async () => {
    setProblem(null);
    if (!w.connected) return w.openConnect("Connect the wallet you signed in with to build this payment again.");
    setBusy(true);
    try {
      const r = await draftPaymentAction(network, view.slug, { payouts: p.payouts, signers: p.signers, reason: p.reason, link: p.link ?? undefined }, await w.payer());
      if (!r.ok) return setProblem({ title: "It couldn't be built again", message: r.refusal?.fix ? `${r.error} ${r.refusal.fix}` : r.error });
      router.push(`/${network}/sign/${r.value.id}`);
    } catch (e) {
      setProblem({ title: "It couldn't be built again", message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setProblem(null);
    setSending(true);
    const r = await sendPaymentAction(network, p.id);
    setSending(false);
    if (!r.ok) setProblem({ title: "Not sent, no money moved", message: r.error });
    router.refresh();
  };

  if (p.state === "confirmed")
    return (
      <State tone="kept" title={`Paid. It landed ${p.confirmedAt ? moment(Date.parse(p.confirmedAt)) : ""}.`}>
        {tx && (
          <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13.5px] text-blue hover:underline">
            View the transaction <ExternalLink className="size-3" />
          </a>
        )}
      </State>
    );
  if (p.state === "sending")
    return <State tone="waiting" title="Every signature is in. Sent, waiting for the network.">It lands with the next block or two; this page updates when it does.</State>;
  if (p.state === "ready")
    return (
      <div className="space-y-3">
        <State tone="waiting" title="Every signature is in. It hasn't gone to the network yet.">
          Sending it needs no signature: anyone can, and it&apos;s checked against the chain again first.
        </State>
        <Btn full busy={sending} onClick={send}>
          {sending ? "Sending…" : "Send it"}
        </Btn>
        {problem && <Problem title={problem.title}>{problem.message}</Problem>}
      </div>
    );
  if (p.state === "stale" || p.state === "expired" || p.state === "failed") {
    const isSigner = !!you && view.members.some((m) => m.key === you);
    return (
      <div className="space-y-3">
        <State
          tone={p.state === "failed" ? "refused" : "ink"}
          title={p.state === "expired" ? `The signing window closed ${duration(Date.now() - p.validUntil)} ago (${moment(p.validUntil)}). Nothing was sent.` : p.state === "stale" ? "Something it spends changed first. Nothing was sent." : "The network refused it."}
        >
          {p.state === "failed" ? (p.error ?? "Nothing was sent.") : ""} {isSigner ? "Build it again with the same payees, amounts and reason; everyone signs again." : "A signer can build it again with the same payees and amounts."}
        </State>
        {isSigner && (
          <Btn full busy={busy} onClick={rebuild}>
            {busy ? `Confirm in ${w.walletName ?? "your wallet"}` : "Build it again"}
          </Btn>
        )}
        {problem && <Problem title={problem.title}>{problem.message}</Problem>}
      </div>
    );
  }
  if (p.state === "discarded") return <State tone="ink" title="Discarded. Nothing was sent." />;
  if (p.state === "refused") return <State tone="refused" title="Refused before anyone signed." />;

  // collecting
  return (
    <div className="space-y-3">
      {!you ? (
        <>
          <p className="text-[14px] leading-5 text-ink-2">Sign in with the wallet the account knows you by to sign this payment.</p>
          <Btn full onClick={() => w.openConnect("Sign in to sign this payment.")}>
            Connect and sign in
          </Btn>
        </>
      ) : signed ? (
        <State tone="kept" title="You signed.">
          Waiting for {waiting.map(nameOf).join(" and ")}. The last signature sends it.
        </State>
      ) : !picked ? (
        <State tone="ink" title="You're not one of the signers it names.">
          {condition("not-picked", { names: p.signers.map(nameOf).join(", ") }).copy}.
        </State>
      ) : (
        <>
          {wrongWallet && (
            <Problem title="This wallet isn't the one you signed in with" tone="waiting">
              Switch to it in your wallet, or sign in again with this one.
            </Problem>
          )}
          <Btn full busy={busy} disabled={wrongWallet} onClick={sign}>
            {busy ? `Confirm in ${w.walletName ?? "your wallet"}` : !w.connected ? "Connect your wallet" : `Sign with ${w.connected.name}`}
          </Btn>
          <p className="text-center text-[12px] text-ink-3">{waiting.length === 1 ? "Yours is the last signature: it sends the payment." : `${waiting.length - 1} more after you.`}</p>
        </>
      )}
      {problem && <Problem title={problem.title}>{problem.message}</Problem>}
    </div>
  );
}

function State({ tone, title, children }: { tone: "kept" | "waiting" | "refused" | "ink"; title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-[14px] bg-sunken p-4">
      <div
        className={
          tone === "kept" ? "flex items-center gap-2 text-[15px] text-kept-text" : tone === "refused" ? "text-[15px] text-refused-text" : tone === "waiting" ? "text-[15px] text-waiting-text" : "text-[15px] text-ink"
        }
      >
        {tone === "kept" && <Check className="size-4" />}
        {title}
      </div>
      {children && <div className="mt-1.5 text-[13.5px] leading-5 text-ink-2">{children}</div>}
    </div>
  );
}
