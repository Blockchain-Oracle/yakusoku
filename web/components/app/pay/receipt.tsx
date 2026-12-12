import { ArrowLeft, ArrowUpRight, ChevronDown, FileDown } from "lucide-react";
import Link from "next/link";
import { decodeAddress, shortAddress } from "@/lib/address";
import { listWords, money, moment, possessive } from "@/lib/format";
import { CopyText } from "../copy-text";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import { payslipsFor } from "@/lib/payslip";
import { readTx } from "@/lib/tx-read";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { Art } from "../art";
import { CheckEvidence } from "./payment-evidence";
import { ProofActions } from "./proof-actions";
import { cn } from "@/lib/utils";
import { itemTitle } from "@/lib/item-words";

// Each token payout includes a separate amount of ADA determined by the builder.
// Read each matching output once, excluding project change and proposer refunds.
function adaWithTokens(p: PaymentView, account: string, payouts = p.payouts): bigint | null {
  const tokens = payouts.filter((x) => x.unit !== "lovelace");
  if (!tokens.length || (p.kind !== "payment" && p.kind !== "execute" && p.kind !== "vesting")) return 0n;
  try {
    const outputs = readTx(p.tx).outputs.filter((o) => o.address !== account);
    const matched = outputs.filter((o) => tokens.some((x) => x.address === o.address && o.value.assets.some((a) => a.unit === x.unit)));
    if (tokens.some((x) => !matched.some((o) => o.address === x.address && o.value.assets.some((a) => a.unit === x.unit)))) return null;
    const actual=matched.reduce((sum, o) => sum + o.value.lovelace, 0n);
    // Stream contracts already include an explicit fee reserve in payouts.
    const included=p.kind==="vesting"?payouts.filter(x=>x.unit==="lovelace"&&matched.some(o=>o.address===x.address)).reduce((s,x)=>s+BigInt(x.amount),0n):0n;
    return actual>=included?actual-included:null;
  } catch {
    return null;
  }
}

export function Receipt({
  p,
  view,
  network,
  scheduleHref,
  start,
  standalone,
}: {
  start?: boolean;
  standalone?: boolean;
  p: PaymentView;
  view: AccountView;
  network: Network;
  scheduleHref?: string;
}) {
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
  const rider = adaWithTokens(p, view.addresses.wallet);
  const format = (unit: string, q: string | bigint) =>
    money(
      unit,
      q,
      view.tokens.find((t) => t.unit === unit),
    ).text;
  if (rider === null) totals.clear();
  else if (rider || !feeBy) totals.set("lovelace", (totals.get("lovelace") ?? 0n) + rider + (feeBy ? 0n : BigInt(p.fee)));
  const nameOf = (k: string) =>
    view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? "a signer";
  const tx = explorerTx(network, p.txHash);
  // A mint: what it made, into the account (its token's unit from the account's own tokens).
  const issued = d.issuance as { unit: string; decimals: number; reserve: string; returned: string } | undefined;
  const tok =
    p.kind === "launch"
      ? (issued ??
        (view.tokens.filter((t) => t.ticker === d.ticker).length === 1 ? view.tokens.find((t) => t.ticker === d.ticker) : undefined))
      : undefined;
  const mint = tok && typeof d.supply === "string" ? { unit: tok.unit, supply: d.supply } : null;

  return (
    <figure
      className={start ? "w-full max-w-[420px]" : "mx-auto w-full max-w-[420px]"}
      aria-label={`Receipt for ${itemTitle(p.kind, p.number, p.detail).toLowerCase()}`}
    >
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
            {p.payouts.map((x,i) => (
              <div key={`${x.address}-${x.unit}-${i}`}>
                {/* A payee with no name is its address: say it once, under "To". */}
                <Row l={x.label === shortAddress(x.address) ? "To" : x.label} r={format(x.unit, x.amount)} />
                <CopyText text={x.address} label={shortAddress(x.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />
              </div>
            ))}
            {stop && (
              <>
                <Row
                  l={stop.address && stop.who === shortAddress(stop.address) ? "To the recipient" : `To ${stop.who}`}
                  r={money(stop.unit, stop.to).text}
                />
                {stop.address && (
                  <CopyText text={stop.address} label={shortAddress(stop.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />
                )}
                <Row l={`Back to ${view.name}`} r={money(stop.unit, stop.home).text} />
                {stop.unit!=="lovelace" && typeof d.homeAda==="string" && <Row l="Reserve returned" r={money("lovelace",d.homeAda).text}/>}
                {typeof d.topUp==="string" && BigInt(d.topUp)>0n && <Row l="Minimum ADA added by signer" r={money("lovelace",d.topUp).text}/>}
              </>
            )}
            {mint && (
              <Row
                l={`Minted into ${view.name}`}
                r={money(mint.unit, mint.supply, issued ? { ticker: String(d.ticker), decimals: issued.decimals } : undefined).text}
              />
            )}
            {issued && (
              <>
                <Row l="Deposit to project" r={money("lovelace", issued.returned).text} />
                <Row l="Held with metadata" r={money("lovelace", issued.reserve).text} />
              </>
            )}
            {rider === null ? (
              <p>Open the transaction below to verify the ADA sent with tokens.</p>
            ) : (
              rider > 0n && <Row l="ADA with tokens" r={format("lovelace", rider)} />
            )}
            <Row l="Network fee" sub={feeBy ? `paid by ${possessive(feeBy)} wallet` : undefined} r={money("lovelace", p.fee).text} />
            {issued && <Row l="Metadata and fee" r={money("lovelace", BigInt(issued.reserve) + BigInt(p.fee)).text} strong />}
            {totals.size > 0 && <div className="h-1.5" />}
            {[...totals].map(([unit, q], i) => (
              <Row key={unit} l={i === 0 ? "Account total" : ""} r={format(unit, q)} strong />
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
            {landed !== null && <p className="text-ink-2">Confirmed on {NETWORK[network].label}</p>}
            <Rule />
            <p className="break-all text-center text-[10.5px] leading-[1.5] tracking-[0.04em] text-ink-2">{p.txHash}</p>
          </div>
        </div>
      </div>
      {!standalone && (
        <figcaption className="-mt-2 text-balance text-center text-[13px] leading-5">
          <Link className="text-blue hover:underline" prefetch={false} href={"/" + network + "/explore/proof?receipt=" + p.txHash}>
            Verify on {NETWORK[network].label} →
          </Link>{" "}
          {tx && (
            <a href={tx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue hover:underline">
              See it on the explorer <ArrowUpRight className="size-3.5" />
            </a>
          )}{" "}
          <Link href={`/${network}/${view.slug}/activity`} className="whitespace-nowrap text-blue hover:underline">
            See it in Activity →
          </Link>
        </figcaption>
      )}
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
      <span className="max-w-[65%] shrink-0 text-right tabular-nums [overflow-wrap:anywhere]">{r}</span>
    </div>
  );
}

function Rule() {
  return <div className="my-2.5 border-t border-dashed border-ink/35" />;
}

/** Both sides follow the same permanent payment link. Only signers and
 * overseers see the internal account review. Public proof links are portable. */
export function PaymentComplete({
  p,
  view,
  network,
  viewer,
  onAccount,
  children,
}: {
  p: PaymentView;
  view: AccountView;
  network: Network;
  viewer?: string;
  onAccount: boolean;
  children: React.ReactNode;
}) {
  const slips = payslipsFor(network, p, view.addresses.wallet, viewer, view.members.some((m) => m.key === viewer));
  const mine = viewer ? p.payouts.filter((x) => decodeAddress(x.address)?.paymentHash === viewer) : [];
  const received = mine.length > 0;
  const rows = received ? mine : p.payouts;
  const amounts = new Map<string, bigint>();
  for (const x of rows) amounts.set(x.unit, (amounts.get(x.unit) ?? 0n) + BigInt(x.amount));
  const extra = adaWithTokens(p, view.addresses.wallet, rows);
  const base = "/" + network + "/" + view.slug;
  const back = received
    ? ["My wallet", "/" + network + "/explore/wallet"]
    : onAccount
      ? ["Payments", base + "/pay"]
      : ["Public proof", "/" + network + "/explore/proof"];
  const recipients = new Set(rows.map((r) => r.address)).size;
  const tx = explorerTx(network, p.txHash);
  return (
    <main className="product-page completed-payment">
      <nav className="browse-line">
        <Link className="back-link" href={back[1]}>
          <ArrowLeft size={16} />
          {back[0]}
        </Link>
        <Link className="back-link" href={base}>
          {view.name}
        </Link>
      </nav>
      <div className="payment-record">
        <section className="payment-result">
          <Art name="proof" />
          <div className="payment-caption">
            <i />
            Confirmed · {NETWORK[network].label} · Payment #{p.number}
          </div>
          <h1>{received ? "Payment received" : "Payment receipt"}</h1>
          <p>{received ? "From " + view.name : view.name + " paid " + (recipients === 1 ? rows[0]?.label : recipients + " recipients")}</p>
          <div className="payment-value">
            {[...amounts].map(([unit, q]) => {
              const m = money(
                unit,
                q,
                view.tokens.find((t) => t.unit === unit),
              );
              return (
                <div key={unit}>
                  {m.value} <span>{unit === "lovelace" ? "ADA" : m.unit}</span>
                </div>
              );
            })}
            {extra !== null && extra > 0n && <small>+ {money("lovelace", extra).value} ADA sent with the tokens</small>}
          </div>
          {p.reason && <p className="payment-reason">{p.reason}</p>}
          <CheckEvidence evidence={p.evidence} />
          <ProofActions path={"/" + network + "/explore/proof?receipt=" + p.txHash} />
          {!!slips.length && (
            <div className="mt-4 flex flex-wrap gap-2">
              {slips.map((line) => (
                <a
                  key={line.index}
                  href={`/${network}/sign/${p.id}/payslip?output=${line.index}`}
                  className="pill text-[13px]"
                  download
                >
                  <FileDown className="shrink-0" size={15} />
                  {slips.length === 1
                    ? "Download payslip (PDF)"
                    : "Payslip #" + line.index + " · " + shortAddress(line.address)}
                </a>
              ))}
            </div>
          )}
          <div className="payment-paths">
            <Link href={base + "/proof"}>Account rules</Link>
            <Link href={base + "/activity"}>Activity</Link>
            {tx && (
              <a href={tx} target="_blank" rel="noreferrer">
                Explorer ↗
              </a>
            )}
          </div>
        </section>
        <Receipt p={p} view={view} network={network} standalone />
      </div>
      {onAccount && (
        <details className="ledger-box payment-signed">
          <summary>
            What was signed <ChevronDown size={17} />
          </summary>
          <div className="pt-5">{children}</div>
        </details>
      )}
    </main>
  );
}
