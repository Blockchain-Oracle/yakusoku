import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Glyph, Identicon, Tick } from "@/components/yk/bits";
import { decodeAddress, shortAddress } from "@/lib/address";
import { money, relative, shortHash } from "@/lib/format";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { HistoryItem } from "@/lib/server/history";

type Who = { label: string | null; address: string; href: string | null };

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
    const to = h.paid.map((p) => `${name(p.address)} ${money(p.unit, p.quantity).text}`).join(", ");
    return `Paid ${to}${h.payment ? ` · payment ${h.payment.number}${h.payment.reason ? `, ${h.payment.reason}` : ""}` : ""}.`;
  }
  return "The account's records changed.";
}

const linkLook = "underline decoration-ink-3/45 decoration-dotted underline-offset-[3px] transition-colors hover:text-blue hover:decoration-solid";

/** A person in a line: identicon, then the label linking to People, else the short address. */
function Person({ who }: { who: Who }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="self-center"><Identicon seed={who.address} size={13} /></span>
      {who.label && who.href ? (
        <Link href={who.href} className={linkLook} title={who.address}>
          {who.label}
        </Link>
      ) : (
        <span className="font-mono text-[12.5px]" title={who.address}>
          {shortAddress(who.address)}
        </span>
      )}
    </span>
  );
}

function Line({ h, view, network }: { h: HistoryItem; view: AccountView; network: Network }) {
  const base = `/${network}/${view.slug}`;
  const into = h.delta.filter((d) => BigInt(d.quantity) > 0n);
  if (h.kind === "deposit")
    return (
      <>
        {into.map((d) => money(d.unit, d.quantity).text).join(" and ")} added
        {h.from && (
          <>
            {" by "}
            <Person who={whoIs(h.from, view, base)} />
          </>
        )}
        .
      </>
    );
  if (h.kind === "payment")
    return (
      <>
        Paid{" "}
        {h.paid.map((p, i) => (
          <span key={`${p.address}-${p.unit}`}>
            {i > 0 && ", "}
            <Person who={whoIs(p.address, view, base)} /> {money(p.unit, p.quantity).text}
          </span>
        ))}
        {h.payment && (
          <>
            {" · "}
            <Link href={`/${network}/sign/${h.payment.id}`} className={linkLook}>
              payment {h.payment.number}
            </Link>
            {h.payment.reason ? `, ${h.payment.reason}` : ""}
          </>
        )}
        .
      </>
    );
  return <>{describe(h, view)}</>;
}

export function ActivityList({ items, network, view }: { items: HistoryItem[]; network: Network; view: AccountView }) {
  if (!items.length)
    return <p className="border-y border-hairline py-6 text-[14px] text-ink-3">Nothing yet. Deposits and payments appear here as the chain records them.</p>;
  return (
    <ol className="divide-y divide-hairline border-y border-hairline">
      {items.map((a) => {
        const href = explorerTx(network, a.hash);
        return (
          <li key={a.hash} className="flex items-start gap-3 py-3.5">
            {a.kind === "payment" ? <Glyph place="pay" size={15} className="mt-[3px]" mono /> : a.kind === "deposit" ? <Tick className="mt-[1px] size-4" /> : <Glyph place="proof" size={15} className="mt-[3px]" mono />}
            <div className="min-w-0 flex-1">
              <p className="text-[14px] leading-5 text-ink">
                <Line h={a} view={view} network={network} />
              </p>
              <span className="mt-0.5 block text-[12px] text-ink-3 sm:hidden">{relative(a.time)}</span>
            </div>
            {href ? (
              <a href={href} target="_blank" rel="noreferrer" className="hidden shrink-0 items-center gap-0.5 font-mono text-[11.5px] text-blue hover:underline sm:inline-flex">
                {shortHash(a.hash)}
                <ArrowUpRight className="size-3" />
              </a>
            ) : (
              <span className="hidden shrink-0 font-mono text-[11.5px] text-ink-3 sm:block" title={`${NETWORK[network].label} has no public explorer; the hash is the transaction's id.`}>
                {shortHash(a.hash)}
              </span>
            )}
            <span className="hidden shrink-0 whitespace-nowrap text-right text-[12.5px] text-ink-3 sm:block">{relative(a.time)}</span>
          </li>
        );
      })}
    </ol>
  );
}
