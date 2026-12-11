import { Glyph, Tick } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
import { money, relative, shortHash } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { HistoryItem } from "@/lib/server/history";

/** What happened, from the chain: one line each, newest first. */
export function describe(h: HistoryItem, view: AccountView): string {
  const label = (a: string) => view.payees.find((p) => p.address === a)?.label ?? shortAddress(a);
  const into = h.delta.filter((d) => BigInt(d.quantity) > 0n);
  if (h.kind === "opened") return "Opened, every rule switched on.";
  if (h.kind === "deposit") return `${into.map((d) => money(d.unit, d.quantity).text).join(" and ")} added${h.from ? ` from ${shortAddress(h.from)}` : ""}.`;
  if (h.kind === "payment") {
    const to = h.paid.map((p) => `${label(p.address)} ${money(p.unit, p.quantity).text}`).join(", ");
    return `Paid ${to}${h.payment ? ` · payment ${h.payment.number}${h.payment.reason ? `, ${h.payment.reason}` : ""}` : ""}.`;
  }
  return "The account's records changed.";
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
              <p className="text-[14px] leading-5 text-ink">{describe(a, view)}</p>
              <span className="mt-0.5 block text-[12px] text-ink-3 sm:hidden">{relative(a.time)}</span>
            </div>
            {href ? (
              <a href={href} target="_blank" rel="noreferrer" className="hidden shrink-0 font-mono text-[11.5px] text-ink-3 hover:text-blue sm:block">
                {shortHash(a.hash)}
              </a>
            ) : (
              <span className="hidden shrink-0 font-mono text-[11.5px] text-ink-3 sm:block">{shortHash(a.hash)}</span>
            )}
            <span className="hidden shrink-0 whitespace-nowrap text-right text-[12.5px] text-ink-3 sm:block">{relative(a.time)}</span>
          </li>
        );
      })}
    </ol>
  );
}
