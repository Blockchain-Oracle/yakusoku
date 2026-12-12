import { ChangeAddress } from "./change-wallet";
import { cancelTransfer } from "./wallet-actions";
import { invitationPath } from "@/lib/server/pay-agreements";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, FileText } from "lucide-react";
import { isNetwork } from "@/lib/networks";
import { availability } from "@/lib/server/chain";
import { viewer } from "@/lib/server/auth";
import { payFor } from "@/lib/server/pay-agreements";
import { adaPrice } from "@/lib/server/prices";
import { displayDate } from "@/lib/pay-cycle";
import { money } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import { ProjectMark } from "@/components/app/shell";
import { SignInButton } from "@/components/app/ctas";
import { Amount, Terms } from "@/components/app/payroll/terms";

export const metadata = { title: "My pay" };
function Tracker({ current }: { current: number }) {
  return (
    <ol className="pay-track" aria-label="Payment progress">
      {["Scheduled", "Signing", "Sent", "Confirmed"].map((label, i) => (
        <li key={label} aria-current={i === current ? "step" : undefined} data-past={i <= current}>
          {label}
        </li>
      ))}
    </ol>
  );
}
export default async function MyPay({ params, searchParams }: PageProps<"/[network]/explore/wallet/pay">) {
  const { network } = await params;
  if (!isNetwork(network) || !availability(network).open) notFound();
  const v = await viewer();
  const signed = v?.network === network;
  const [projects, price, { filter }] = await Promise.all([
    signed ? payFor(v.keyHash, network) : [],
    adaPrice(network),
    searchParams,
  ]);
  const wallet = "/" + network + "/explore/wallet";
  return (
    <main className="desk desk-start stack payroll pay-wallet">
      <Link className="back-link" href={wallet}>
        <ArrowLeft size={15} /> My wallet
      </Link>
      <div className="desk-row">
        <div>
          <h1>My pay</h1>
          <p>Track what you’re owed, what’s arrived and the documents for each payment.</p>
        </div>
        <Link className="pill" href={wallet + "?view=documents"}>
          All documents
        </Link>
      </div>
      {!signed ? (
        <section className="panel">
          <h2>Connect your payout wallet</h2>
          <p>Sign in to see your pay and private agreements.</p>
          <SignInButton className="mt-4" />
        </section>
      ) : !projects.length ? (
        <section className="panel">
          <h2>No payments or agreements yet</h2>
          <p>
            Open your team’s private invitation with this wallet. When you’re added as a recipient, you can request payment here.
          </p>
        </section>
      ) : null}
      {projects.map((p) => {
        const base = "/" + network + "/" + p.slug;
        const receipt = "/" + network + "/sign/";
        const invoice = base + "/pay/invoices";
        const current = p.rows.filter((x) => !["replaced", "cancelled", "returned"].includes(x.row.stage));
        const history = p.history.filter((x) => (filter === "invoices" ? x.invoice : filter === "other" ? !x.invoice : true));
        return (
          <section className="panel stack" id={p.slug} key={p.slug}>
            <div className="desk-row">
              <div className="person-id">
                <ProjectMark slug={p.slug} logo={p.logo} name={p.name} size={40} />
                <span>
                  {p.name}
                  <small>{current.map((x) => x.row.terms.role).join(" · ") || "Recipient"}</small>
                </span>
              </div>
              {p.canRequest && (
                <div className="flex flex-wrap gap-2">
                  <Link className="pill" href={invoice + "?new=1&adjust=1"}>
                    Add an item
                  </Link>
                  <Link className="pill primary" href={invoice + "?new=1"}>
                    Request payment <ArrowUpRight size={15} />
                  </Link>
                </div>
              )}
            </div>
            {current.map(({ row: r, approved, timing, pending, paid, transfer }) => {
              if (r.stage === "invited" && r.invite && r.payee)
                return (
                  <div className="terms-card stack" key={r.id}>
                    <h2>Confirm your new payout wallet</h2>
                    <Link className="pill" href={invitationPath(r)}>
                      Review and sign pay terms
                    </Link>
                  </div>
                );
              if (transfer)
                return (
                  <div className="terms-card stack" key={r.id}>
                    <h2>Wallet change requested</h2>
                    <small>
                      {transfer.stage === "invited"
                        ? "Sign in to My pay with the new wallet and sign the terms."
                        : "Waiting for your team to approve the new wallet."}{" "}
                      Payroll is on hold until this is resolved.
                    </small>
                    {transfer.stage === "invited" && (
                      <form action={cancelTransfer.bind(null, network, p.slug, transfer.id)}>
                        <button className="pill">Cancel change</button>
                      </form>
                    )}
                  </div>
                );
              const t = r.terms,
                active = r.stage === "active" && approved;
              const done = active && t.kind === "Fixed" && !timing.upcoming && !!paid.length;
              const progress = done ? 3 : pending?.state === "sending" ? 2 : pending ? 1 : 0;
              return (
                <div className="terms-card stack" key={r.id}>
                  <div className="desk-row">
                    <div>
                      <small>
                        {active
                          ? done
                            ? "Agreement complete"
                            : t.kind === "Fixed"
                              ? "Next payment"
                              : "Payment type"
                          : "Pay terms"}
                      </small>
                      <h2>
                        {!active
                          ? r.stage === "pending"
                            ? "Awaiting recipient approval"
                            : r.stage === "active"
                              ? "Wallet needs review"
                              : "Awaiting signers"
                          : done
                            ? "Final payment confirmed"
                            : timing.upcoming
                              ? displayDate(timing.upcoming.due)
                              : t.kind === "Fixed"
                                ? "No more dates"
                                : t.kind}
                      </h2>
                    </div>
                    {!done && <Amount terms={t} value={timing.upcoming?.amount} price={price} />}
                  </div>
                  {active && (pending || timing.upcoming || done) && <Tracker current={progress} />}
                  {pending ? (
                    <Link href={receipt + pending.id} className="back-link">
                      {pending.state === "ready" ? "Signed · awaiting submission" : "Track payment"} <ArrowUpRight size={15} />
                    </Link>
                  ) : done ? (
                    <Link className="back-link" href={receipt + paid[0]!.id}>
                      View final receipt
                    </Link>
                  ) : active ? (
                    <>
                      <small>Payout wallet · {shortAddress(r.address!)} · Each payment needs approval.</small>
                      <ChangeAddress network={network} project={p.slug} agreement={r.id} locked={!!timing.dates.length} />
                    </>
                  ) : (
                    <small>
                      {r.stage === "active"
                        ? "This payout address is no longer approved. Contact the project."
                        : r.stage === "pending"
                          ? "Signers have proposed your address. The account rules must take effect before payment."
                          : r.approvedBy.length + " of " + p.needed + " approvals received."}
                    </small>
                  )}
                </div>
              );
            })}
            {p.totals.map((c, i) => {
              const fmt = (amount: string) =>
                money(
                  c.unit,
                  amount,
                  p.tokens.find((t) => t.unit === c.unit),
                ).text;
              return (
                <div className="pay-cap" key={i}>
                  <div className="desk-row">
                    <small>Paid against your lifetime limit</small>
                    <b>
                      {fmt(c.paid)} of {fmt(c.total)}
                    </b>
                  </div>
                  <progress
                    aria-label="Lifetime limit used"
                    max={100}
                    value={(Number(c.paid) * 100) / Math.max(Number(c.total), 1)}
                  />
                </div>
              );
            })}
            {p.streams === null ? (
              <Link href={base + "/vesting"}>Schedules unavailable · Check again</Link>
            ) : (
              p.streams.map((s) => (
                <Link className="desk-row work-row" key={s.id} href={base + "/vesting/" + s.id}>
                  <span>
                    {s.kind === "stream" ? "Continuous pay" : "Vesting"} · {s.total}
                    <small>Ends {displayDate(s.end)}</small>
                  </span>
                  <b>
                    {s.available} available <ArrowUpRight size={15} className="inline" />
                  </b>
                </Link>
              ))
            )}
            <div className="desk-row">
              <h2>Incoming payments</h2>
              {!!p.history.length && (
                <nav className="pay-filters" aria-label={"Filter payments from " + p.name}>
                  {(
                    [
                      ["all", "All"],
                      ["invoices", "Invoices"],
                      ["other", "Other"],
                    ] as const
                  ).map(([k, label]) => (
                    <Link
                      key={k}
                      aria-current={(filter ?? "all") === k ? "page" : undefined}
                      href={wallet + "/pay?filter=" + k + "#" + p.slug}
                    >
                      {label}
                    </Link>
                  ))}
                </nav>
              )}
            </div>
            {!history.length && (
              <small>
                {p.history.length ? "No payments match this filter." : "Confirmed payments to your wallet will appear here."}
              </small>
            )}
            {history.map((a) => (
              <article key={a.id + "-" + a.output} className="pay-line">
                <div className="desk-row">
                  <span>
                    {a.reason}
                    <small>
                      {displayDate(a.date)} · Confirmed
                      {a.rate ? " · $" + a.rate.adaUsd + " per ADA at review · " + a.rate.source : ""}
                    </small>
                  </span>
                  <b>+ {a.amount}</b>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  <Link href={receipt + a.id} className="back-link">
                    Receipt <ArrowUpRight size={14} />
                  </Link>
                  <a className="back-link" href={receipt + a.id + "/payslip?output=" + a.output}>
                    Payslip PDF
                  </a>
                  {a.invoice && (
                    <a className="back-link" href={base + "/pay/files/" + a.invoice}>
                      Invoice PDF
                    </a>
                  )}
                  {a.file && (
                    <a className="back-link" href={base + "/pay/files/" + a.file}>
                      Contract PDF
                    </a>
                  )}
                </div>
              </article>
            ))}
            <div className="desk-row">
              <h2>Invoices and adjustments</h2>
              <Link href={invoice} className="back-link">
                View all <ArrowUpRight size={14} />
              </Link>
            </div>
            {!p.invoices.length && <small>You haven’t sent any requests to {p.name}.</small>}
            {p.invoices.map((i) => (
              <Link className="desk-row work-row" href={invoice + "?id=" + i.id} key={i.id}>
                <span>
                  {i.reference}
                  <small>{i.amount}</small>
                </span>
                <b className="pay-status" data-good={i.status === "Paid"}>
                  {i.status}
                </b>
              </Link>
            ))}
            {(!!p.rows.length || !!p.files.length) && <h2>Agreements and contracts</h2>}
            {p.rows.map(({ row: r }) => (
              <details key={r.id}>
                <summary>
                  {r.terms.role} ·{" "}
                  {r.stage === "returned"
                    ? "Changes requested"
                    : r.stage === "replaced"
                      ? "Earlier version"
                      : r.signedName
                        ? "Signed terms"
                        : "Proposed terms"}{" "}
                  · {displayDate(todayFor(r.createdAt))}
                </summary>
                {r.decision && <p>{r.decision}</p>}
                <Terms terms={r.terms} price={price} test={network !== "mainnet"} />
                <p className="break-all font-mono text-xs">{r.address}</p>
                <small className="break-all">{r.proof?.message}</small>
              </details>
            ))}
            {p.files.map((f) => (
              <details key={f.id}>
                <summary>
                  {f.title} · {displayDate(f.date)}
                </summary>
                <div className="flex flex-wrap gap-5 py-3">
                  <a className="back-link" href={base + "/pay/files/" + f.id}>
                    <FileText size={16} />
                    Contract PDF
                  </a>
                  <Link href={receipt + f.payment} className="back-link">
                    View transaction
                  </Link>
                </div>
                <small className="break-all">SHA-256 · {f.hash}</small>
              </details>
            ))}
            <div className="desk-row">
              <Link className="back-link" href={base + "/pay/milestones"}>
                Milestones <ArrowUpRight size={16} />
              </Link>
            </div>
          </section>
        );
      })}
      {signed && !v.notifyEmail && (
        <Link className="back-link" href={"/" + network + "/settings"}>
          Get receipt emails · Add a notification address in Settings
        </Link>
      )}
    </main>
  );
}
function todayFor(date: Date) {
  return date.toISOString().slice(0, 10);
}
