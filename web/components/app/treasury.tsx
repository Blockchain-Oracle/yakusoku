import Link from "next/link";
import { UsersRound, ChevronRight, Clock3, CheckCheck } from "lucide-react";
import { moneyShort, money, usd, duration, day } from "@/lib/format";
import { itemTitle } from "@/lib/item-words";
import { NETWORK, type Network } from "@/lib/networks";
import type { NeedsYou } from "@/lib/server/home";

export function Balance({ amount, network, price }: { amount: string | null; network: Network; price: number | null }) {
  if (amount === null) return <p role="status">Balance unavailable</p>;
  const estimate = usd("lovelace", amount, price);
  return (
    <div>
      <div className="desk-figure" title={money("lovelace",amount).text}>
        {moneyShort("lovelace", amount).value} <span>{NETWORK[network].ada}</span>
      </div>
      {estimate ? <small>{estimate}{NETWORK[network].test?" · Test ADA at the mainnet price":""}</small> : <small>USD price unavailable</small>}
    </div>
  );
}

export function LimitLine({
  unit = "lovelace",
  spent,
  cap,
  resetsAt,
}: {
  unit?: string;
  spent: string | null;
  cap: string | null;
  resetsAt: number | null;
}) {
  if (!cap || spent === null) return null;
  const total = BigInt(cap),
    used = BigInt(spent),
    pct = total > 0n ? Math.min(100, Number((used * 10000n) / total) / 100) : 0;
  return (
    <div className="limit-line">
      <div className="desk-row">
        <span>Spent this period</span>
        <strong>{moneyShort(unit, total > used ? total - used : 0n).text} left</strong>
      </div>
      <div className="meter">
        <div style={{ width: pct + "%" }} />
      </div>
      <small>
        {moneyShort(unit, spent).text} of {moneyShort(unit, cap).text}
        {resetsAt && resetsAt > Date.now() ? " · Resets " + day(resetsAt) : ""}
      </small>
    </div>
  );
}

export function Queue({
  needs,
  price=null,
  network,
  empty,
  children,
}: {
  needs: NeedsYou[] | null;
  price?:number|null;
  network: Network;
  empty?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="panel queue">
      <h2>Needs you</h2>
      {children}
      {needs === null ? (
        <p role="status">The approval queue is unavailable. Refresh to check again.</p>
      ) : needs.length === 0 && !children ? (
        (empty ?? (
          <div className="clear-queue">
            <CheckCheck size={24} />
            <span>
              You’re up to date.<small>New approvals will appear here.</small>
            </span>
          </div>
        ))
      ) : (
        needs.map((n) => {
          const remaining = n.validUntil - Date.now();
          const paying = !n.step&&n.kind==="payment"&&n.payouts.length>0;
          const lead = paying ? n.payouts.length===1 ? "Pay "+n.payouts[0].label : "Pay "+n.payouts.length+" people" : "";
          return (
            <Link className="work-row" key={n.id} href={n.step?.href ?? "/" + network + "/sign/" + n.id}>
              <i>{n.step ? <Clock3 size={18} /> : <UsersRound size={18} />}</i>
              <span>
                {lead || n.reason || itemTitle(n.kind, n.number, n.detail)}
                {paying&&n.reason&&<small>{n.reason}</small>}
                <small>
                  {n.projectName} · {n.step?.button ?? n.signed + " of " + n.needed + " signed"}
                  {n.state==="review"||n.state==="apply"||!n.validUntil ? "" : remaining > 0 ? " · " + duration(remaining) + " left" : " · Check expiry"}
                </small>
                {!!n.signedBy.length && <small>Signed by {n.signedBy.map((s) => s.label).join(", ")}</small>}
                {n.caps.map((c) => (
                  <small key={c.unit}>{money(c.unit, c.leftAfter).text} left after approval</small>
                ))}
              </span>
              <strong>
                {n.payouts.map((p, i) => (
                  <span key={i} className="block" title={p.label+" · "+money(p.unit,p.amount).text}>
                    {moneyShort(p.unit,p.amount).text}
                    {p.unit==="lovelace"&&price&&<small>{usd(p.unit,p.amount,price)}</small>}
                  </span>
                ))}
              </strong>
              <ChevronRight size={16} />
            </Link>
          );
        })
      )}
    </section>
  );
}
