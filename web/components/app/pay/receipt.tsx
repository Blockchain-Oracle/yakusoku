import {StopBreakdown} from "../vesting/stop-lines";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { decodeAddress, shortAddress } from "@/lib/address";
import { clock, day, exactMoment, listWords, money, moment, possessive, quantity, shortHash } from "@/lib/format";
import { CopyText } from "../copy-text";
import { explorerTx, NETWORK, type Network } from "@/lib/networks";
import {EmailUpdate} from "../business/email-update";
import { matchSlipOutputs, payslipsFor } from "@/lib/payslip";
import { readTx } from "@/lib/tx-read";
import { proofPath } from "@/lib/wallet-report";
import type { AccountView } from "@/lib/server/accounts";
import type { PaymentView } from "@/lib/server/payments";
import { Mark } from "@/components/mark";
import styles from "./receipt.module.css";
import { CheckEvidence } from "./payment-evidence";
import { CopyTransaction, PaymentDownload, ProofActions, ProofCode } from "./proof-actions";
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
    const actual = matched.reduce((sum, o) => sum + o.value.lovelace, 0n);
    // Stream contracts already include an explicit fee reserve in payouts.
    const included =
      p.kind === "vesting"
        ? payouts
            .filter((x) => x.unit === "lovelace" && matched.some((o) => o.address === x.address))
            .reduce((s, x) => s + BigInt(x.amount), 0n)
        : 0n;
    return actual >= included ? actual - included : null;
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
            <Row l="Landed" r={landed ? (stop ? exactMoment(landed) : moment(landed)) : "—"} />
            <Row l="Network" r={NETWORK[network].label} />
            <Rule />
            {p.payouts.map((x, i) => (
              <div key={`${x.address}-${x.unit}-${i}`}>
                {/* A payee with no name is its address: say it once, under "To". */}
                <Row l={x.label === shortAddress(x.address) ? "To" : x.label} r={format(x.unit, x.amount)} />
                <CopyText text={x.address} label={shortAddress(x.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />
              </div>
            ))}
            {p.kind==="stop"&&Array.isArray(d.stops)&&<StopBreakdown detail={d} view={view} hash={p.txHash}/>}
            {stop && (
              <>
                <Row
                  l={stop.address && stop.who === shortAddress(stop.address) ? "To the recipient" : `To ${stop.who}`}
                  r={money(stop.unit, stop.to).text}
                />
                {stop.address && (
                  <CopyText text={stop.address} label={shortAddress(stop.address)} className="-mt-0.5 text-[10.5px] text-ink-3" />
                )}
                <Row l="Earnings through" r={exactMoment(p.validUntil)} />
                <Row l={`Back to ${view.name}`} r={money(stop.unit, stop.home).text} />
                {stop.unit !== "lovelace" && typeof d.homeAda === "string" && (
                  <Row l="Reserve returned" r={money("lovelace", d.homeAda).text} />
                )}
                {typeof d.topUp === "string" && BigInt(d.topUp) > 0n && (
                  <Row l="Minimum ADA added by signer" r={money("lovelace", d.topUp).text} />
                )}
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

type Payout = PaymentView["payouts"][number];

function amountsOf(rows: Payout[]) {
  const amounts = new Map<string, bigint>();
  for (const x of rows) amounts.set(x.unit, (amounts.get(x.unit) ?? 0n) + BigInt(x.amount));
  return amounts;
}

// A verified output reference may be shared publicly. Each separate PDF
// requires authorization, including when a wallet receives several outputs.
function paymentLines(network: Network, p: PaymentView, account: string, viewer: string | undefined, signer: boolean) {
  const slips = payslipsFor(network, p, account, viewer, signer);
  let outputs: ReturnType<typeof matchSlipOutputs> = [];
  try {
    outputs = matchSlipOutputs(network, account, p.payouts, readTx(p.tx).outputs);
  } catch {
    // Keep the transaction link available when an old output can't be resolved.
  }
  return p.payouts.map((line) => {
    const i = outputs.findIndex((o) => o.address === line.address && o.unit === line.unit && o.amount === line.amount);
    const output = i < 0 ? undefined : outputs.splice(i, 1)[0];
    const slip = output && slips.some((s) => s.index === output.index);
    const mine = !!viewer && decodeAddress(line.address)?.paymentHash === viewer;
    return { line, output, slip, mine };
  });
}

function attachedAda(lines: ReturnType<typeof paymentLines>) {
  let sum = 0n;
  for (const { line, output } of lines) {
    if (line.unit === "lovelace") continue;
    if (!output) return null;
    sum += BigInt(output.ada);
  }
  return sum;
}

/** The permanent sign link opens the same paid document from either side.
 * Only members and overseers have access to the internal review. */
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
  const signer = !!viewer && view.members.some((m) => m.key === viewer);
  const canDownload = signer && p.state === "confirmed" && p.kind === "payment" && !!p.confirmedAt;
  const account = view.addresses.wallet;
  const lines = paymentLines(network, p, account, viewer, signer);
  const mine = lines.filter((x) => x.mine);
  const received = !onAccount && mine.length > 0;
  const rows = received ? mine : lines;
  const base = `/${network}/${view.slug}`;
  const payment = `/${network}/sign/${p.id}`;
  const index = received && mine.length === 1 ? mine[0].output?.index : undefined;
  const proof = proofPath(network, p.txHash, index);
  const reference = index === undefined ? p.txHash : p.txHash + "#" + index;
  const explorer = explorerTx(network, p.txHash, index) ?? proof;
  const back = received
    ? ["My wallet", `/${network}/explore/wallet`]
    : onAccount
      ? ["Payments", base + "/pay"]
      : ["Public proof", `/${network}/explore/proof`];
  const landed = p.confirmedAt ? Date.parse(p.confirmedAt) : NaN;
  const signers = p.signed.map(
    (k) => view.members.find((m) => m.key === k)?.label ?? view.overseers.find((m) => m.key === k)?.label ?? shortHash(k),
  );
  const feeBy = typeof p.detail?.feeBy === "string" ? p.detail.feeBy : null;
  const paid = amountsOf(p.payouts);
  const summary = received ? amountsOf(mine.map((x) => x.line)) : paid;
  const rider = attachedAda(lines);
  const extra = received ? attachedAda(mine) : rider;
  const netReceived = new Map(summary);
  if (extra) netReceived.set("lovelace", (summary.get("lovelace") ?? 0n) + extra);
  const debit = new Map(paid);
  if (rider === null) debit.clear();
  else if (rider || !feeBy) debit.set("lovelace", (paid.get("lovelace") ?? 0n) + rider + (feeBy ? 0n : BigInt(p.fee)));

  function amount(unit: string, value: bigint | string) {
    const token = view.tokens.find((t) => t.unit === unit);
    const known = unit === "lovelace" || unit === NETWORK[network].stable?.unit || (token && !/^(?:t?ada|lovelace)$/i.test(token.ticker));
    const formatted = known ? money(unit, value, token) : { value: quantity(value, 0), unit: "base units · " + shortHash(unit) };
    return (
      <span className={styles.amount} key={unit} title={unit === "lovelace" ? undefined : unit}>
        {formatted.value} <span>{unit === "lovelace" ? NETWORK[network].ada : formatted.unit}</span>
      </span>
    );
  }
  const amounts = (values: Map<string, bigint>) => [...values].map(([unit, quantity]) => amount(unit, quantity));

  return (
    <main className={cn("product-page completed-payment", styles.page)}>
      <div className={styles.toolbar}>
        <Link className="back-link" href={back[1]}>
          <ArrowLeft size={16} />
          {back[0]}
        </Link>
        {(onAccount || received) && typeof p.detail.contractId === "string" &&
          <a className="pill" href={`/${network}/${view.slug}/pay/files/${p.detail.contractId}`}>Contract PDF</a>}
        <ProofActions path={proof} download={canDownload ? payment + "/receipt" : undefined} />
      </div>

      <article className={styles.paper} aria-labelledby="payment-receipt">
        <header className={styles.banner}>
          <svg className={styles.art} aria-hidden="true" viewBox="0 0 430 190" preserveAspectRatio="xMaxYMid slice" fill="none">
            <g transform="translate(438 210) rotate(-26)" stroke="#e6efff" strokeWidth="1.15">
              {Array.from({ length: 41 }, (_, i) => (
                <ellipse key={i} cx={-i * 2} rx={54 + i * 10} ry={32 + i * 6} opacity={0.85 - i * 0.02} />
              ))}
            </g>
          </svg>
          <div className={styles.seal}>
            <Check size={26} strokeWidth={3} aria-hidden />
            Paid
          </div>
          <div className={styles.kicker}>
            <Mark color="#3668e8" />
            Payment #{p.number} <i /> {NETWORK[network].label}
            {NETWORK[network].test && <span>Test assets</span>}
          </div>
          <h1 id="payment-receipt">{received ? "Payment received" : "Payment receipt"}</h1>
          <div className={styles.heroAmount}>{amounts(summary)}</div>
          {extra !== null && extra > 0n && <p className={styles.extra}>+ {amount("lovelace", extra)} sent with tokens</p>}
        </header>

        <div className={styles.content}>
          <dl className={styles.facts}>
            <div>
              <dt>Paid by</dt>
              <dd>
                <Link href={base}>{view.name}</Link>
              </dd>
              <dd>
                <CopyText text={account} label={shortAddress(account)} className={styles.address} />
              </dd>
            </div>
            <div>
              <dt>Confirmed</dt>
              <dd>
                {Number.isFinite(landed) ? (
                  <time dateTime={p.confirmedAt!}>
                    {day(landed, { year: true })}
                    <small>{clock(landed)}</small>
                  </time>
                ) : (
                  "Time unavailable"
                )}
              </dd>
            </div>
            <div>
              <dt>Signed by</dt>
              <dd>{listWords(signers, "and") || "Unavailable"}</dd>
            </div>
          </dl>

          {p.reason && <p className={styles.reason}>{p.reason}</p>}
          <section aria-label="Payment breakdown">
            <div className={styles.columnHeads}>
              <span>{rows.length > 1 ? "Recipients" : "Recipient"}</span>
              <span>Amount</span>
            </div>
            {rows.map(({ line, output, mine, slip }, index) => {
              const name = (onAccount || mine) && line.label && line.label !== shortAddress(line.address) ? line.label : null;
              return (
                <div className={styles.row} key={index}>
                  <div className={styles.recipient}>
                    <div>
                      {name && <strong>{name}</strong>}
                      {mine && <span className={styles.you}>You</span>}
                      {output && (
                        <Link className={styles.output} href={proofPath(network, p.txHash, output.index)} prefetch={false}>
                          Output #{output.index}
                          <ArrowUpRight size={13} />
                        </Link>
                      )}
                    </div>
                    <CopyText text={line.address} label={shortAddress(line.address)} className={styles.address} />
                  </div>
                  <div className={styles.value}>
                    {amount(line.unit, line.amount)}
                    {line.unit !== "lovelace" && output && <small>+ {amount("lovelace", output.ada)}</small>}
                  </div>
                  {slip && output && (
                    <PaymentDownload
                      href={payment + "/payslip?output=" + output.index}
                      recipient={`${name ?? shortAddress(line.address)}, output #${output.index}`}
                    />
                  )}
                </div>
              );
            })}
          </section>
          {received ? (
            <dl className={styles.totals}>
              <div>
                <dt>Network fee</dt>
                <dd>Paid by {feeBy ?? "the project"}</dd>
              </div>
              {extra !== null && (
                <div className={styles.total}>
                  <dt>Total received</dt>
                  <dd>{amounts(netReceived)}</dd>
                </div>
              )}
            </dl>
          ) : (
            <dl className={styles.totals}>
              {rider !== null && rider > 0n && (
                <div>
                  <dt>ADA sent with tokens</dt>
                  <dd>{amount("lovelace", rider)}</dd>
                </div>
              )}
              <div>
                <dt>Network fee {feeBy && <small>Paid by {possessive(feeBy)} wallet</small>}</dt>
                <dd>{amount("lovelace", p.fee)}</dd>
              </div>
              {debit.size ? (
                <div className={styles.total}>
                  <dt>Account total</dt>
                  <dd>{amounts(debit)}</dd>
                </div>
              ) : (
                <div>
                  <dt>Check the transaction for the ADA sent with tokens and the account total.</dt>
                </div>
              )}
            </dl>
          )}

          <footer className={styles.reference}>
            <div>
              <span>{index === undefined ? "Transaction ID" : "Payment reference"}</span>
              <CopyTransaction hash={reference} />
            </div>
            <div className={styles.verify}>
              {proof !== explorer && (
                <Link href={proof} prefetch={false}>
                  {index === undefined ? "Public proof" : "Verify output #" + index} <ArrowUpRight size={15} />
                </Link>
              )}
              <a href={explorer} target="_blank" rel="noreferrer">
                View explorer <ArrowUpRight size={15} />
              </a>
            </div>
            <ProofCode path={proof} />
            {p.evidence && (
              <div className={styles.evidence}>
                <CheckEvidence evidence={p.evidence} />
              </div>
            )}
          </footer>
        </div>
      </article>
      <nav className={styles.paths}>
        <Link href={base + "/proof"}>Account rules</Link>
        <Link href={base + "/activity"}>Activity</Link>
      </nav>
      {!!mine.length && <EmailUpdate network={network} project={view.slug} id={p.id} kind="receipt"/>}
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
