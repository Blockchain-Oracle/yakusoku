import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { shortAddress } from "@/lib/address";
import { listWords, money, moment, possessive } from "@/lib/format";
import { CopyText } from "../copy-text";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import { rulesOf } from "@/lib/rules";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { cn } from "@/lib/utils";
import { itemTitle } from "@/lib/item-words";

// A landed payment's receipt (DESIGN, Place objects: Pay). Its paper is the receipt printer's from
// 21st.dev (aakashmehra/receipt-printer): a thermal strip with torn zigzag ends, dashed rules and
// typeset rows, rising out of a slot when the payment has just landed. The printer around it is
// left out. Every figure is exact: a receipt is proof (decimals rule, DESIGN Amount).

export function Receipt({ p, view, network, scheduleHref, start }: { start?: boolean; p: PaymentView; view: AccountView; network: Network; scheduleHref?: string }) {
  const landed = p.confirmedAt ? Date.parse(p.confirmedAt) : null;
  // Printed as you watch only when it has just landed; afterwards it is simply there.
  const fresh = landed !== null && Date.now() - landed < 90_000;
  // A stop moves the schedule's money, not the account's: who got what, and whose wallet paid the fee.
  const d = p.detail ?? {};
  const stop =
    p.kind === "stop" && typeof d.home === "string"
      ? {
          unit: String(d.unit ?? "lovelace"),
          to: BigInt(String(d.toRecipient ?? "0")),
          home: BigInt(d.home),
          who: String(d.recipient ?? "Its recipient"),
          address: typeof d.recipientAddress === "string" ? d.recipientAddress : null,
        }
      : null;
  const feeBy = typeof d.feeBy === "string" ? d.feeBy : null;
  const totals = new Map<string, bigint>();
  for (const x of p.payouts) totals.set(x.unit, (totals.get(x.unit) ?? 0n) + BigInt(x.amount));
  if (!feeBy) totals.set("lovelace", (totals.get("lovelace") ?? 0n) + BigInt(p.fee));
  const nameOf = (k: string) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer";
  const tx = explorerTx(network, p.txHash);
  // A mint: what it made, into the account (its token's unit from the account's own tokens).
  const issued = d.issuance as {unit:string;decimals:number;reserve:string;returned:string}|undefined;
  const tok = p.kind==="launch" ? (issued??(view.tokens.filter(t=>t.ticker===d.ticker).length===1?view.tokens.find(t=>t.ticker===d.ticker):undefined)) :undefined;
  const mint = tok && typeof d.supply === "string" ? { unit: tok.unit, supply: d.supply } : null;
  // The rules that came into it, as its read-back counts them: an item that moves none of the account's
  // money meets only who signs, and the fee cap when the account pays the fee.
  const spendsNothing = p.payouts.length === 0 && p.kind !== "change" && p.kind !== "stop";
  const rules = rulesOf(view).filter((r) => !spendsNothing || r.kind === "signers" || (!feeBy && r.kind === "fee")).length;

  return (
    <figure className={start ? "w-full max-w-[420px]" : "mx-auto w-full max-w-[420px]"} aria-label={`Receipt for ${itemTitle(p.kind, p.number, p.detail).toLowerCase()}`}>
      {/* The printer's slot; a payment that has just landed feeds out of it. */}
      <div aria-hidden className="relative z-[1] mx-1 h-2.5 rounded-full bg-ink/85 shadow-[inset_0_-2px_0_rgb(0_0_0/0.35)]" />
      <div className="-mt-1.5 overflow-hidden px-3 pb-6">
        <div className={cn("receipt-sheet", fresh && "receipt-print")}>
          <div className="receipt-paper px-6 pb-9 pt-8 font-mono text-[12px] leading-[1.65] text-ink">
            <div className="text-center">
              <div className="text-[15px] font-medium uppercase tracking-[0.08em]">{view.name}</div>
              <div className="text-[11px] text-ink-2">Receipt · {itemTitle(p.kind, p.number, p.detail).toLowerCase()}</div>
            </div>
            <Rule />
            <Row l="Landed" r={landed ? moment(landed) : "—"} />
            <Row l="Network" r={NETWORK[network].label} />
            <Rule />
            {p.payouts.map((x) => (
              <div key={`${x.address}-${x.unit}`}>
                {/* A payee with no name is its address: say it once, under "To". */}
                <Row l={x.label === shortAddress(x.address) ? "To" : x.label} r={money(x.unit, x.amount).text} />
                <CopyText text={x.address} label={shortAddress(x.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />
              </div>
            ))}
            {stop && (
              <>
                <Row l={stop.address && stop.who === shortAddress(stop.address) ? "To the recipient" : `To ${stop.who}`} r={money(stop.unit, stop.to).text} />
                {stop.address && <CopyText text={stop.address} label={shortAddress(stop.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />}
                <Row l={`Home to ${view.name}`} r={money(stop.unit, stop.home).text} />
              </>
            )}
            {mint && <Row l={`Minted into ${view.name}`} r={money(mint.unit, mint.supply, issued ? {ticker:String(d.ticker),decimals:issued.decimals} : undefined).text} />}
            {issued&&<>
              <Row l="Deposit to project" r={money("lovelace",issued.returned).text}/>
              <Row l="Held with metadata" r={money("lovelace",issued.reserve).text}/>
            </>}
            <Row l="Network fee" sub={feeBy ? `paid by ${possessive(feeBy)} wallet` : undefined} r={money("lovelace", p.fee).text} />
            {issued&&<Row l="Metadata and fee" r={money("lovelace",BigInt(issued.reserve)+BigInt(p.fee)).text} strong/>}
            {totals.size > 0 && <div className="h-1.5" />}
            {[...totals].map(([unit, q], i) => (
              <Row key={unit} l={i === 0 ? `Total from ${view.name}` : ""} r={money(unit, q).text} strong />
            ))}
            <Rule />
            {p.reason && (
              <p className="text-ink-2">
                For{" "}
                {scheduleHref ? (
                  <Link href={scheduleHref} className="text-blue underline-offset-[3px] hover:underline">
                    “{p.reason}”
                  </Link>
                ) : (
                  `“${p.reason}”`
                )}
              </p>
            )}
            <p className="text-ink-2">Signed by {listWords(p.signed.map(nameOf), "and")}</p>
            <p className="text-ink-2">{rules === 1 ? "Checked on chain against the one rule that applies" : spendsNothing ? `Checked on chain against the ${rules} rules that apply` : `Checked on chain against all ${rules} rules`}</p>
            <Rule />
            <p className="break-all text-center text-[10.5px] leading-[1.5] tracking-[0.04em] text-ink-2">{p.txHash}</p>
          </div>
        </div>
      </div>
      <figcaption className="-mt-2 text-balance text-center text-[13px] leading-5">
        <Link className="text-blue hover:underline" prefetch={false} href={"/"+network+"/explore/proof?receipt="+p.txHash}>Verify on {NETWORK[network].label} →</Link>{" "}
        {tx && (
          <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
            See it on the explorer <ArrowUpRight className="size-3.5" />
          </a>
        )}{" "}
        <Link href={`/${network}/${view.slug}/activity`} className="whitespace-nowrap text-blue hover:underline">
          See it in Activity →
        </Link>
      </figcaption>
    </figure>
  );
}

function Row({ l, r, sub, strong }: { l: string; r: string; sub?: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "text-[13.5px] font-medium")}>
      <span className="min-w-0 text-pretty">
        {l}
        {sub && <span className="block text-[10.5px] text-ink-3">{sub}</span>}
      </span>
      <span className="shrink-0 tabular-nums">{r}</span>
    </div>
  );
}

function Rule() {
  return <div className="my-2.5 border-t border-dashed border-ink/35" />;
}
