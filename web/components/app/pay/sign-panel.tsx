"use client";

// The signing route's action box: one of the signers the payment names reads it back and signs in
// their wallet; the last signature sends it. Every other state says what happened and what's next.
// Below 1024 px the box's one line and one button also pin to the bottom of the screen, so a signer
// who opens the link on a phone can act without scrolling past the payslip.

import { Check, ExternalLink, Link2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { discardPaymentAction, draftPaymentAction, sendPaymentAction, signPaymentAction } from "@/lib/actions";
import { decodeAddress } from "@/lib/address";
import { duration, listWords, moment, money, shortHash, possessive, counted } from "@/lib/format";
import { condition } from "@/lib/graph/conditions";
import { explorerTx, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { cn } from "@/lib/utils";
import { isRefusal } from "@/lib/wallet/cip30";
import { PinnedAction } from "@/components/yk/pinned-action";
import { SignatureDots } from "@/components/yk/decision";
import { CopyText } from "../copy-text";
import { Btn, Problem } from "../form";
import { LinkButton } from "../ctas";
import { useWallet } from "../wallet";
import { itemTitle, landedVerb, payoutVerb, isLock } from "@/lib/item-words";
import { placeOfKind } from "@/lib/account-tabs";
import { useDecoded } from "./read-back";

type Landed = { number: number; id: string } | null;

export function SignPanel({
  p,
  view,
  network,
  you,
  landedFirst,
  beforeOnItsWay = false,
  headline,
  origin,
  cardAddress,
}: {
  p: PaymentView;
  view: AccountView;
  network: Network;
  you: string | null;
  landedFirst: Landed;
  /** The step this one builds on hasn't landed: signing waits for it. */
  beforeOnItsWay?: boolean;
  /** For an item that moves no money: a short head and a line under it, instead of its reason sentence. */
  headline?: { title: string; sub: string } | null;
  /** Where an item that isn't a plain payment is drafted again (its card, its schedule, its proposal): the button and the line above it. */
  origin?: { href: string; cta: string; line: string } | null;
  /** A card's own wallet, for a card's items: an output to it isn't change to an unnamed payer. */
  cardAddress?: string | null;
}) {
  const w = useWallet();
  // Who pays the fee, read from the same bytes as the read-back beside it: never a second guess.
  const known = useMemo(() => (cardAddress ? [cardAddress] : []), [cardAddress]);
  const decoded = useDecoded(p, view, known);
  const feeFrom = !decoded || decoded.feeFromAccount ? view.name : decoded.payer ? `${possessive(decoded.payer)} wallet` : "the drafter's wallet";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; message: string; tone?: "waiting" } | null>(null);
  const [sending, setSending] = useState(false);
  const member = (k: string) => view.members.find((m) => m.key === k) ?? view.overseers.find((m) => m.key === k) ?? view.payees.find((m) => m.key === k);
  const nameOf = (k: string) => member(k)?.label ?? "a signer";
  const waiting = p.signers.filter((k) => !p.signed.includes(k));
  const waitingNames = listWords(waiting.map(nameOf), "and");
  const picked = !!you && p.signers.includes(you);
  const signed = !!you && p.signed.includes(you);
  const walletKey = w.connected ? decodeAddress(w.connected.address)?.paymentHash : null;
  const wrongWallet = !!w.connected && !!you && walletKey !== you;
  const tx = explorerTx(network, p.txHash);
  const purpose=p.detail.purpose as {kind:string;season?:string}|undefined;
  // Token items (issuance, distribution, accepting the token, the pool) go back to the token page, as the sign page's own link does.
  const tokenItem = p.kind === "pool" || p.kind === "launch" || purpose?.kind === "minswap" || purpose?.kind === "govern-token" || p.detail?.govern === "handout";
  const pay=tokenItem?`/${network}/${view.slug}/launch`:purpose?.kind==="recipients"?`/${network}/${view.slug}/people#payees`:purpose?.kind==="membership"?`/${network}/${view.slug}/membership?season=${purpose.season}`:p.kind==="membership" ? `/${network}/${view.slug}/membership`+(typeof p.detail.seasonId==="string"?"?season="+p.detail.seasonId:"") : `/${network}/${view.slug}/${placeOfKind(p.kind, p.detail)}`;
  // What is signed stays exact (decimals rule): the amount and the fee as the bytes carry them.
  const verb = payoutVerb(p.kind, p.detail);
  const what = p.payouts.length ? p.payouts.map((x) => `${money(x.unit, x.amount).text} ${verb.to} ${x.label}`).join(", ") : p.reason;
  const fee = money("lovelace", p.fee).text;
  // The box's head: one amount and who it is for; the split, if any, on a line of its own.
  const sums = new Map<string, bigint>();
  for (const x of p.payouts) sums.set(x.unit, (sums.get(x.unit) ?? 0n) + BigInt(x.amount));
  const forWho =
    p.kind === "vesting" && typeof p.detail?.label === "string"
      ? `for ${possessive(p.detail.label)} ${isLock(p.detail) ? "lock" : "vesting"}`
      : p.payouts.length === 1
        ? `${verb.to} ${p.payouts[0]!.label}`
        : `${verb.to} ${counted(new Set(p.payouts.map((x) => x.address)).size, "payee")}`;
  const headAmount = [...sums].map(([u, q]) => money(u, q).text).join(" + ");
  // A part's label runs on after its amount: a phrase reads in lower case ("vesting for Kojo"), a name never does.
  const run = (l: string) => (/^(Vesting|Its|The|A|An|Lock|Card)\b/.test(l) ? `${l.charAt(0).toLowerCase()}${l.slice(1)}` : `to ${l}`);
  const split = p.payouts.length > 1 ? p.payouts.map((x) => `${money(x.unit, x.amount).text} ${run(x.label)}`).join(" · ") : null;
  const barTop =
    p.kind === "vesting" && typeof p.detail?.label === "string"
      ? `${headAmount} · ${p.detail.label}`
      : p.kind === "stop" && typeof p.detail?.recipient === "string"
        ? `Stop · ${p.detail.recipient}`
        : p.kind === "card-fund" && typeof p.detail?.cardNumber === "number"
          ? `${headAmount} to card ${p.detail.cardNumber}`
          : p.kind === "launch" && typeof p.detail?.ticker === "string"
            ? `Mint ${p.detail.ticker}`
            : p.kind === "execute" && p.payouts.length
              ? `${headAmount} · voted`
        : p.payouts.length
          ? `${headAmount} · ${forWho.replace(/^(to|in|for) /, "")}`
          : (headline?.title ?? p.reason);
  const placeName = tokenItem?"Token":purpose?.kind==="recipients"?"People":(p.kind==="membership"||purpose?.kind==="membership")?"Memberships":{ campaigns: "Rewards", pay: "Pay", vesting: "Vesting", cards: "Cards", govern: "Govern" }[placeOfKind(p.kind, p.detail)];
  const left = p.validUntil - Date.now();
  // An item with no upper bound (a mint) can be signed any time: no deadline to count down.
  const open = left > 10 * 365 * 86_400_000;
  const isSigner = !!you && view.members.some((m) => m.key === you);
  // Only a payment is rebuilt here from its payees; any other item is drafted again where it started.
  const rebuildsHere = p.kind === "payment" && !p.detail?.invoice && !p.detail?.payRun && !p.detail?.proposal && p.detail?.govern!=="handout";
  const again = origin ?? { href: pay, cta: `Draft it again in ${placeName}`, line: `Draft it again in ${placeName}; everyone signs the new one.` };

  const sign = async () => {
    setProblem(null);
    if (!w.connected) return w.openConnect(`Connect the wallet you signed in with. It signs ${itemTitle(p.kind, p.number, p.detail).toLowerCase()}.`);
    setBusy(true);
    try {
      const witnesses = await w.signTx(p.tx, `${itemTitle(p.kind, p.number, p.detail)} · ${what} · fee ${fee}`);
      const r = await signPaymentAction(network, p.id, witnesses);
      if (!r.ok) setProblem({ title: "Check your signature status", message: r.error });
      router.refresh();
    } catch (e) {
      setProblem(
        isRefusal(e)
          ? { title: "You declined. Nothing was signed.", message: `It waits for you here until ${moment(p.validUntil)}.`, tone: "waiting" }
          : { title: "Your wallet couldn't sign", message: e instanceof Error ? e.message : String(e) },
      );
    } finally {
      setBusy(false);
    }
  };

  const rebuild = async () => {
    setProblem(null);
    if (!w.connected) return w.openConnect(`Connect the wallet you signed in with to build ${itemTitle(p.kind, p.number, p.detail).toLowerCase()} again.`);
    setBusy(true);
    try {
      const r = await draftPaymentAction(network, view.slug, { payouts: p.payouts, signers: p.signers, reason: p.reason, link: p.link ?? undefined, evidence: p.evidence ?? undefined }, await w.payer());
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
    if (!r.ok) setProblem({ title: "Check the transaction before trying again", message: r.error });
    router.refresh();
  };

  const signLabel = busy ? `Confirm in ${w.walletName ?? "your wallet"}` : !w.connected ? "Connect your wallet" : `Sign with ${w.connected.name}`;
  const problemBox = problem && (
    <Problem title={problem.title} tone={problem.tone}>
      {problem.message}
    </Problem>
  );
  // The signing link is this page: the same for every signer the payment names.
  const shareLink = waiting.length > 0 && (
    <ShareLink path={`/${network}/sign/${p.id}`} label={waiting.length === 1 ? `Copy ${possessive(nameOf(waiting[0]!))} signing link` : "Copy the signing link"} />
  );
  const openPay = (
    <Link href={pay} className="inline-flex h-10 shrink-0 items-center justify-center rounded-md border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet">
      Back to {placeName}
    </Link>
  );

  // Every state keeps the box's head: what it pays, then where the signatures stand.
  const headParts = (
    <>
      <div>
        {p.payouts.length ? (
          <div className="text-[20px] leading-7 text-ink">
            <span className="t-amount">{headAmount}</span> <span className="text-[16px] text-ink-2">{forWho}</span>
          </div>
        ) : headline ? (
          <div>
            <div className="text-pretty text-[18px] leading-6 text-ink">{headline.title}</div>
            <div className="t-amount mt-0.5 text-[14px] text-ink-2">{headline.sub}</div>
          </div>
        ) : (
          <div className="text-pretty text-[17px] leading-6 text-ink">{p.reason}</div>
        )}
        {split && <div className="mt-1 text-pretty text-[12.5px] leading-[18px] text-ink-2">{split}</div>}
        <div className="t-amount mt-0.5 text-[12.5px] text-ink-3">
          fee {fee} ·{"\u00a0"}from {feeFrom}
        </div>
      </div>
      <SignatureDots
        have={p.signed.length}
        need={p.signers.length}
        of={p.signers.length}
        words
        names={p.signers.map((k) => ({ short: nameOf(k), signed: p.signed.includes(k), you: k === you, seed: member(k)?.address ?? k }))}
      />
    </>
  );
  const head = <div className="space-y-3 border-b border-hairline pb-4">{headParts}</div>;
  const summary = (
    <div className="space-y-3 border-b border-hairline pb-4">
      {headParts}
      <p suppressHydrationWarning className="text-[12.5px] leading-[18px] text-ink-2">
        {open ? "No signing deadline" : left > 0 ? `Sign by ${moment(p.validUntil)} · ${duration(left)} left` : `The signing window closed ${duration(-left)} ago. Nothing was sent.`}
      </p>
    </div>
  );

  /* ---- what has happened ---------------------------------------------------------------------- */

  if (p.state === "confirmed") {
    const at = p.confirmedAt ? Date.parse(p.confirmedAt) : null;
    return (
      <div className="space-y-4">
        {head}
        <State
          tone="kept"
          title={
            <span suppressHydrationWarning>
              {at ? (
                <>
                  {landedVerb(p.kind)} {duration(Date.now() - at)} ago <span className="whitespace-nowrap">({moment(at)}).</span>
                </>
              ) : (
                `${landedVerb(p.kind)}.`
              )}
            </span>
          }
        >
          {tx && (
            <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13.5px] text-blue hover:underline">
              View the transaction <ExternalLink className="size-3" />
            </a>
          )}
        </State>
        {openPay}
      </div>
    );
  }
  if (p.state === "sending")
    return (
      <div className="space-y-4">
        {head}
        <State tone="waiting" title="Checking the transaction…">
          <span className="block">{p.error ?? "Waiting for the original transaction to appear on chain. This page updates when it does."}</span>
          <CopyText text={p.txHash} label={`tx ${shortHash(p.txHash)}`} className="mt-2 font-mono text-[12px] text-ink-2" />
        </State>
        <PinnedAction until="lg">
          <BarText tone="waiting" top="Checking transaction" sub="Waiting for confirmation…" />
        </PinnedAction>
      </div>
    );
  if (p.state === "ready")
    return (
      <div className="space-y-3">
        <State tone="waiting" title="Every signature is in. It hasn't gone to the network yet.">
          Sending it needs no signature: anyone can, and it&apos;s checked against the chain again first.
        </State>
        <Btn full busy={sending} onClick={send}>
          {sending ? "Sending…" : "Send it"}
        </Btn>
        {problemBox}
        <PinnedAction until="lg">
          <BarText top="Every signature is in" sub={problem?.title ?? "Not sent yet"} tone={problem ? "refused" : undefined} />
          <Btn busy={sending} onClick={send}>
            {sending ? "Sending…" : "Send it"}
          </Btn>
        </PinnedAction>
      </div>
    );
  if (p.state === "stale" || p.state === "expired" || p.state === "failed") {
    const title =
      p.state === "expired" ? (
        <span suppressHydrationWarning>{`The signing window closed ${duration(Date.now() - p.validUntil)} ago (${moment(p.validUntil)}). Nothing was sent.`}</span>
      ) : p.state === "stale" ? (
        landedFirst ? (
          <>
            <Link href={`/${network}/sign/${landedFirst.id}`} className="text-blue underline-offset-[3px] hover:underline">
              Payment {landedFirst.number}
            </Link>{" "}
            landed first and spent what this one spends. Nothing was sent.
          </>
        ) : (
          "Another transaction spent what this one spends first. Nothing was sent."
        )
      ) : (
        (p.error ?? OUTCOME.failed)
      );
    return (
      <div className="space-y-4">
        {head}
        <State tone={p.state === "failed" ? "refused" : "ink"} title={title}>
          {!rebuildsHere ? (isSigner ? again.line : "A signer can draft it again; everyone signs the new one.") : isSigner ? OUTCOME.rebuildSigner : OUTCOME.rebuildOther}
        </State>
        {isSigner &&
          (rebuildsHere ? (
            <Btn full busy={busy} onClick={rebuild}>
              {busy ? `Confirm in ${w.walletName ?? "your wallet"}` : "Build it again"}
            </Btn>
          ) : (
            <LinkButton href={again.href} className="w-full">
              {again.cta}
            </LinkButton>
          ))}
        {problemBox}
        <PinnedAction until="lg">
          <BarText top={p.state === "expired" ? "Expired" : p.state === "stale" ? "Out of date" : "Refused by the network"} sub={problem?.title ?? "Nothing was sent"} tone={problem ? "refused" : undefined} />
          {isSigner && !rebuildsHere ? (
            <LinkButton href={again.href}>{again.cta}</LinkButton>
          ) : isSigner ? (
            <Btn busy={busy} onClick={rebuild}>
              {busy ? "Confirm in wallet" : "Build it again"}
            </Btn>
          ) : (
            openPay
          )}
        </PinnedAction>
      </div>
    );
  }
  if (p.state === "discarded") return <State tone="ink" title="Discarded. Nothing was sent." />;
  if (p.state === "refused") return <State tone="refused" title="Refused before anyone signed." />;

  /* ---- collecting ----------------------------------------------------------------------------- */

  if (signed)
    return (
      <div className="space-y-4">
        {summary}
        <State tone="kept" title="You signed.">
          Waiting for {waitingNames}. The last signature sends it.
        </State>
        <div className="flex flex-wrap items-center gap-2">
          {shareLink}
          {openPay}
          <DiscardItem review={p.kind==="payment"&&you!==p.drafterKey} network={network} id={p.id} what={itemTitle(p.kind, p.number, p.detail)} />
        </div>
        <PinnedAction until="lg">
          <BarText tone="kept" top="You signed" sub={`Waiting for ${waitingNames}`} />
          {shareLink && <ShareLink path={`/${network}/sign/${p.id}`} label="Copy link" />}
        </PinnedAction>
      </div>
    );
  if (!picked) {
    const names = listWords(p.signers.map(nameOf), "and");
    return (
      <div className="space-y-4">
        {summary}
        <State tone="ink" title="You're not one of the signers it names.">
          {condition("not-picked", { names }).copy}.
        </State>
        <div className="flex flex-wrap gap-2">
          {shareLink}
          {openPay}
        </div>
        <PinnedAction until="lg">
          <BarText top="Not yours to sign" sub={`${names} ${p.signers.length === 1 ? "was" : "were"} picked`} />
          {openPay}
        </PinnedAction>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {summary}
      {wrongWallet && (
        <Problem title="This wallet isn't the one you signed in with" tone="waiting">
          Switch to it in your wallet, or sign in again with this one.
        </Problem>
      )}
      <div className="space-y-2">
        <Btn full busy={busy} disabled={wrongWallet || beforeOnItsWay} onClick={sign}>
          {signLabel}
        </Btn>
        <p className="text-center text-[12px] text-ink-3">{waiting.length === 1 ? `Your signature submits this transaction.` : `${waiting.length - 1} more after you.`}</p>
      </div>
      {problemBox}
      <div className="flex justify-center">
        <DiscardItem review={p.kind==="payment"&&you!==p.drafterKey} network={network} id={p.id} what={itemTitle(p.kind, p.number, p.detail)} />
      </div>
      <PinnedAction until="lg">
        <BarText
          amount={p.payouts.length > 0}
          top={barTop}
          sub={problem?.title ?? `${p.signed.length} of ${p.signers.length} signed${left > 0 && !open ? ` · ${duration(left)} left` : ""}`}
          tone={problem ? (problem.tone ?? "refused") : undefined}
        />
        <Btn busy={busy} disabled={wrongWallet || beforeOnItsWay} onClick={sign}>
          {signLabel}
        </Btn>
      </PinnedAction>
    </div>
  );
}

/** A signer calls off an item nobody has sent: it never reaches the chain, and the place drafts it again if wanted. */
function DiscardItem({ network, id, what,review }: { network: Network; id: string; what: string; review:boolean }) {
  const [reason,write]=useState("");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking)
    return (
      <button onClick={() => setAsking(true)} className="h-9 rounded-[8px] px-3 text-[13px] text-ink-2 hover:bg-sunken hover:text-ink">
        {review?"Decline payment":"Discard it"}
      </button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
      {review ? <label className="basis-full">
        Why are you declining?
        <textarea className="my-2 w-full rounded-xl border border-hairline bg-sheet p-3 text-sm text-ink" required maxLength={280} value={reason} onChange={e=>write(e.target.value)} />
        This cancels the payment and sends your reason to its author.
      </label> : <>Discard {what.toLowerCase()}? Nothing was sent.</>}
      <Btn variant="ghost" onClick={() => setAsking(false)}>
        Keep
      </Btn>
      <Btn
        variant="quiet"
        disabled={review&&!reason.trim()}
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await discardPaymentAction(network, id, review?reason:undefined);
          setBusy(false);
          if (!r.ok) return setError(r.error);
          router.refresh();
        }}
      >
        {review?"Send decision":"Discard"}
      </Btn>
      {error && <span className="basis-full text-refused-text">{error}</span>}
    </span>
  );
}

/** The phone bar's words: what, then where it stands. */
function BarText({ top, sub, tone, amount }: { top: string; sub: string; tone?: "kept" | "waiting" | "refused"; amount?: boolean }) {
  return (
    <div className="min-w-0 flex-1">
      <div className={cn("truncate text-[14px] leading-5 text-ink", amount && "t-amount")}>{top}</div>
      <div
        suppressHydrationWarning
        className={cn("truncate text-[12px] leading-4", tone === "kept" ? "text-kept-text" : tone === "waiting" ? "text-waiting-text" : tone === "refused" ? "text-refused-text" : "text-ink-2")}
      >
        {sub}
      </div>
    </div>
  );
}

/** Copies this page's full address: the link a signer sends the others. */
function ShareLink({ path, label }: { path: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(`${window.location.origin}${path}`);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet"
    >
      {done ? <Check className="size-3.5 text-kept-text" /> : <Link2 className="size-3.5 text-ink-3" />}
      {done ? "Copied" : label}
    </button>
  );
}

/** The words for what happened to a payment that didn't go: the panel and the /dev gallery both use them. */
export const OUTCOME = {
  failed: "The network refused it. Nothing was sent.",
  rebuildSigner: "Build it again with the same payees, amounts and reason; everyone signs again.",
  rebuildOther: "A signer can build it again with the same payees and amounts.",
};

export function State({ tone, title, children }: { tone: "kept" | "waiting" | "refused" | "ink"; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="rounded-[14px] bg-sunken p-4">
      <div
        className={cn(
          "flex items-start gap-2 text-[15px] leading-[21px]",
          tone === "kept" ? "text-kept-text" : tone === "refused" ? "text-refused-text" : tone === "waiting" ? "text-waiting-text" : "text-ink",
        )}
      >
        {tone === "kept" && <Check className="mt-[3px] size-4 shrink-0" />}
        <span>{title}</span>
      </div>
      {children && <div className="mt-1.5 text-[13.5px] leading-5 text-ink-2">{children}</div>}
    </div>
  );
}
