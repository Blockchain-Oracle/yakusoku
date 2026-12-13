import { ArrowUpRight } from "lucide-react";
import { CheckEvidence } from "../pay/payment-evidence";
import Link from "next/link";
import { Glyph, Identicon } from "@/components/yk/bits";
import { CopyText } from "../copy-text";
import { decodeAddress, shortAddress } from "@/lib/address";
import { counted, moneyShort, money, possessive, relative, shortHash } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { HistoryItem } from "@/lib/server/history";
import { isLock, itemTitle } from "@/lib/item-words";

/** What a mint made, from what came into the account: its token, never the ada starter beside it. */
const mintedOf = (h: HistoryItem) => {
  const t = h.delta.find((d) => d.unit !== "lovelace" && BigInt(d.quantity) > 0n);
  return t ? money(t.unit, t.quantity).text : null;
};

/** "Kojo's vesting", or "the vesting to addr_test1…33sqve" when its recipient has no name (never "addr…'s"). */
const vestingOf = (recipient?: unknown) =>
  typeof recipient !== "string" || !recipient ? "a vesting" : recipient.includes("…") ? `the vesting to ${recipient}` : `${possessive(recipient)} vesting`;

type Who = { label: string | null; address: string; href: string | null };

/** Someone the account no longer lists (a holder once the vote replaced the payee list) keeps the name the item gave them. */
const named = (who: Who, label?: string): Who => (who.label || !label || label.includes("…") ? who : { ...who, label });

/** Who an address is to this account: a payee by address, a signer or overseer by its payment key. */
function whoIs(address: string, view: AccountView, base: string): Who {
  const payee = view.payees.find((p) => p.address === address);
  if (payee) return { label: payee.label, address, href: `${base}/people#payees` };
  const key = decodeAddress(address)?.paymentHash;
  const member = key ? view.members.find((m) => m.key === key) : undefined;
  if (member) return { label: member.label, address, href: `${base}/people#signers` };
  const overseer = key ? view.overseers.find((m) => m.key === key) : undefined;
  if (overseer) return { label: overseer.label, address, href: `${base}/people#overseers` };
  return { label: null, address, href: null };
}

/** What happened, from the chain, as one plain line: the CSV export and notifications use it. */
export function describe(h: HistoryItem, view: AccountView): string {
  const name = (a: string) => whoIs(a, view, "").label ?? shortAddress(a);
  const into = h.delta.filter((d) => BigInt(d.quantity) > 0n);
  if (h.kind === "opened") return "Opened, every rule switched on.";
  if (h.kind === "deposit") return `${into.map((d) => money(d.unit, d.quantity).text).join(" and ")} added${h.from ? ` by ${name(h.from)}` : ""}.`;
  if (h.kind === "payment") {
    const item = h.payment ? ` · ${itemTitle(h.payment.kind, h.payment.number, h.payment.detail)}${h.payment.reason ? `, ${h.payment.reason}` : ""}` : "";
    const d = h.payment?.detail;
    if (h.payment?.kind === "grant") return `Funded a milestone grant for ${d?.label ?? "the vendor"}${item}.`;
    if (h.payment?.kind === "recovery") return `Unreleased funds and reserve returned to the account${item}.`;
    if (h.payment?.kind === "vesting") return `${isLock(d) ? "Locked for" : "Vested to"} ${d?.label ?? (d?.recipient ? name(d.recipient) : "its recipient")}${item}.`;
    if (h.payment?.kind === "stop"&&Array.isArray(h.payment.detail?.stops)) return `Stopped ${counted(h.payment.detail.stops.length, "stream")} together${item}.`;
    if (h.payment?.kind === "stop") return `Stopped ${vestingOf(d?.recipient ? (whoIs(d.recipient,view,"").label || d.label || shortAddress(d.recipient)) : d?.label)}; ${money(d?.unit ?? "lovelace", d?.home ?? "0").text} came home${item}.`;
    // A mint's reason says the same thing again: its title is enough.
    if (h.payment?.kind === "launch") return `Minted ${mintedOf(h) ?? "its token"} into the account · ${itemTitle("launch", h.payment.number, h.payment.detail)}.`;
    const to = h.paid.map((p) => `${whoIs(p.address, view, "").label ?? p.label ?? shortAddress(p.address)} ${money(p.unit, p.quantity).text}`).join(", ");
    return `Paid ${to}${item}.`;
  }
  // A transaction on the wallet that moves no money is the rules being swapped in once a change is applied.
  return "A change came into force: the wallet now runs its rules.";
}

const linkLook = "text-blue underline-offset-[3px] hover:underline";

/** A person in a line: identicon, then the label linking to People, else the short address. */
function Person({ who }: { who: Who }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="self-center"><Identicon seed={who.address} size={13} /></span>
      {who.label && who.href ? (
        <Link href={who.href} className={linkLook} title={who.address}>
          {who.label}
        </Link>
      ) : who.label ? (
        // Named by the item, but not someone the account lists: the name, without a link to People.
        <span title={who.address}>{who.label}</span>
      ) : (
        <span className="font-mono text-[12.5px]" title={who.address}>
          {shortAddress(who.address)}
        </span>
      )}
    </span>
  );
}

/** What happened, as a sentence that leads with who: names link to People, a payment to its page. Amounts sit in their own column. */
function Sentence({ h, view, network }: { h: HistoryItem; view: AccountView; network: Network }) {
  const base = `/${network}/${view.slug}`;
  if (h.kind === "deposit")
    return (
      <>
        Added
        {h.from && (
          <>
            {" by "}
            <Person who={whoIs(h.from, view, base)} />
          </>
        )}
        .
      </>
    );
  const item = h.payment && (
    <>
      {" · "}
      <Link href={`/${network}/sign/${h.payment.id}`} className={linkLook}>
        {itemTitle(h.payment.kind, h.payment.number, h.payment.detail)}
      </Link>
      {h.payment.reason ? `, ${h.payment.reason}` : ""}
    </>
  );
  const d = h.payment?.detail;
  if (h.payment?.kind === "grant") return <>Funded a milestone grant for {d?.label ?? "the vendor"}{item}.</>;
  if (h.payment?.kind === "recovery") return <>Unreleased funds and reserve returned to the account{item}.</>;
  if (h.kind === "payment" && h.payment?.kind === "vesting")
    return (
      <>
        {isLock(d) ? "Locked for" : "Vested to"}{" "}
        {d?.recipient ? <Person who={{ ...whoIs(d.recipient, view, base), label: whoIs(d.recipient, view, base).label ?? d.label ?? null }} /> : (d?.label ?? "its recipient")}
        {item}.
      </>
    );
  if (h.kind === "payment" && h.payment?.kind === "stop"&&Array.isArray(h.payment.detail?.stops))return <>Stopped {counted(h.payment.detail.stops.length, "stream")} together{item}.</>;
  if (h.kind === "payment" && h.payment?.kind === "stop")
    return (
      <>
        Stopped {vestingOf(d?.recipient ? (whoIs(d.recipient,view,"").label || d.label || shortAddress(d.recipient)) : d?.label)}; the rest came home{item}.
      </>
    );
  if (h.kind === "payment" && h.payment?.kind === "launch")
    return (
      <>
        Minted {mintedOf(h) ?? "its token"} into the account
        {" · "}
        <Link href={`/${network}/sign/${h.payment.id}`} className={linkLook}>
          {itemTitle("launch", h.payment.number, h.payment.detail)}
        </Link>
        .
      </>
    );
  if (h.kind === "payment")
    return (
      <>
        Paid{" "}
        {h.paid.map((p, i) => (
          <span key={`${p.address}-${p.unit}`}>
            {i > 0 && (i === h.paid.length - 1 ? " and " : ", ")}
            <Person who={named(whoIs(p.address, view, base), p.label)} />
          </span>
        ))}
        {item}.
      </>
    );
  return <>{describe(h, view)}</>;
}

/** The money a movement moved: in with +, out with −; exact, in mono, right-aligned. */
/** What the movement did to the account, unit by unit: a payment's figure includes its network fee, so the list adds up to the balance. */
function amountOf(h: HistoryItem, format = moneyShort): string[] {
  // A payment shows what left; a stop and a mint what came in (the schedule's money home, the new token).
  const out = h.kind === "payment" && h.payment?.kind !== "stop" && h.payment?.kind !== "launch" && h.payment?.kind !== "recovery";
  const moved = h.delta.filter((d) => (out ? BigInt(d.quantity) < 0n : BigInt(d.quantity) > 0n));
  return moved.map((d) => {
    const q = BigInt(d.quantity);
    return `${q < 0n ? "−" : "+"}\u2009${format(d.unit, q < 0n ? -q : q).text}`;
  });
}

/** The transaction's id: an explorer link where there is a public explorer, else the hash to copy. */
export function TxRef({ hash, network }: { hash: string; network: Network }) {
  const href = explorerTx(network, hash);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 whitespace-nowrap font-mono text-[11.5px] text-blue hover:underline">
      {shortHash(hash)}
      <ArrowUpRight className="size-3" />
    </a>
  ) : (
    <span className="whitespace-nowrap" title={`${NETWORK[network].label} has no public explorer; the hash is the transaction's id.`}>
      <CopyText text={hash} label={shortHash(hash)} className="font-mono text-[11.5px] text-ink-3" />
    </span>
  );
}

export type Check = { word: string; anchor: string };

/**
 * One movement of money, the same on Activity and on Proof: its mark, the sentence, the amount in
 * its own column, then when and the transaction. Proof adds the rules the chain ran on it, each
 * linking to its promise.
 */
export function MovementRow({ h, view, network, checks, approvers }: { approvers?:string[];h: HistoryItem; view: AccountView; network: Network; checks?: Check[] }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 py-3.5">
      {h.kind === "payment" ? (
        <Glyph place="pay" size={15} className="mt-[3px]" mono />
      ) : h.kind === "deposit" ? (
        <Glyph place="in" size={15} className="mt-[3px]" mono />
      ) : (
        <Glyph place="proof" size={15} className="mt-[3px]" mono />
      )}
      <div className="min-w-0">
        <p className="text-[14px] leading-5 text-ink">
          <Sentence h={h} view={view} network={network} />
        </p>
        {!!approvers?.length&&<p className="mt-1 text-xs text-ink-2">Approved by {approvers.join(", ")}</p>}
        <CheckEvidence evidence={h.payment?.evidence} />
        {checks && checks.length > 0 && (
          <p className="mt-1 font-mono text-[11px] leading-[17px] text-ink-3">
            <span className="text-kept-text">✓</span> passed{" "}
            {checks.map((c, i) => (
              <span key={c.anchor}>
                {i > 0 && " · "}
                <a
                  href={`#${c.anchor}`}
                  className="whitespace-nowrap text-ink-2 underline decoration-ink-3/60 decoration-dotted underline-offset-[3px] hover:text-blue hover:decoration-solid"
                >
                  {c.word}
                </a>
              </span>
            ))}
          </p>
        )}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-3">
          <span suppressHydrationWarning className="whitespace-nowrap">
            {relative(h.time)}
          </span>
          <span className="inline-flex min-w-0 items-center gap-2">
            <span aria-hidden>·</span>
            <TxRef hash={h.hash} network={network} />
          </span>
          <Link href={"/"+network+"/explore/proof?receipt="+h.hash} className="underline">Receipt</Link>
          {checks&&network!=="devnet"&&<span className="inline-flex items-center gap-2">
          <a href={explorerTx(network,h.hash)??undefined} target="_blank" rel="noreferrer">Cexplorer ↗</a>
          <a href={"https://"+(network==="preprod"?"preprod.":"")+"cardanoscan.io/transaction/"+h.hash} target="_blank" rel="noreferrer">Cardanoscan ↗</a>
          </span>}
        </p>
      </div>
      <span className="pt-px text-right">
        {amountOf(h).map((a,i) => (
          <span key={i} title={amountOf(h,money)[i]} className="t-amount block whitespace-nowrap text-[13.5px] text-ink">
            {a}
          </span>
        ))}
        {h.fee && (
          <span className="t-amount block whitespace-nowrap text-[11.5px] text-ink-3">
            fee {money("lovelace", h.fee).text}
            {h.payment?.detail?.feeBy ? ` · ${possessive(String(h.payment.detail.feeBy))} wallet` : ""}
          </span>
        )}
      </span>
    </li>
  );
}

export function ActivityList({ items, network, view, hint }: { items: HistoryItem[]; network: Network; view: AccountView; hint?: boolean }) {
  const onlyOpened = hint && items.length > 0 && items.every((a) => a.kind === "opened");
  if (!items.length)
    return <p className="border-y border-hairline py-6 text-[14px] text-ink-3">Nothing yet. Deposits and payments appear here as the chain records them.</p>;
  return (
    <>
      <ol className="divide-y divide-hairline border-y border-hairline">
        {items.map((a) => (
          <MovementRow key={a.hash} h={a} view={view} network={network} />
        ))}
      </ol>
      {onlyOpened && (
        <p className="mt-4 text-pretty text-[13.5px] leading-5 text-ink-2">
          Deposits and payments show here as the chain records them.{" "}
          {!view.closed && (
            <Link href={`/${network}/${view.slug}/deposit`} className="text-blue underline-offset-[3px] hover:underline">
              Add money
            </Link>
          )}
        </p>
      )}
    </>
  );
}
