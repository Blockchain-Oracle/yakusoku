import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { isNetwork } from "@/lib/networks";
import { availability } from "@/lib/server/chain";
import { viewer } from "@/lib/server/auth";
import { payFor } from "@/lib/server/pay-agreements";
import { adaPrice } from "@/lib/server/prices";
import { displayDate } from "@/lib/pay-cycle";
import { money, usd } from "@/lib/format";
import { ProjectMark } from "@/components/app/shell";
import { SignInButton } from "@/components/app/ctas";
import { Amount, Terms } from "@/components/app/payroll/terms";

export const metadata = { title: "My pay" };
export default async function MyPay({ params }: PageProps<"/[network]/explore/wallet/pay">) {
  const { network } = await params;
  if (!isNetwork(network) || !availability(network).open) notFound();
  const v = await viewer();
  const signed = v?.network === network;
  const [projects, price] = await Promise.all([signed ? payFor(v.keyHash, network) : [], adaPrice(network)]);
  const wallet = "/" + network + "/explore/wallet";
  return (
    <main className="desk desk-start stack payroll">
      <Link className="back-link" href={wallet}>
        <ArrowLeft size={15} /> My wallet
      </Link>
      <div className="desk-row">
        <div>
          <h1>My pay</h1>
          <p>Track pay dates, terms and payments to your wallet across projects.</p>
        </div>
        <Link className="pill" href={wallet + "?view=documents"}>
          All documents
        </Link>
      </div>
      {signed && !v.notifyEmail && (
        <Link className="back-link" href={"/" + network + "/settings"}>
          Get payslip emails · Add a notification address in Settings
        </Link>
      )}
      {!signed ? (
        <section className="panel">
          <h2>Connect your payout wallet</h2>
          <p>Only your signed-in wallet can open these agreements.</p>
          <SignInButton className="mt-4" />
        </section>
      ) : !projects.length ? (
        <section className="panel">
          <h2>No agreements yet</h2>
          <p>Open your project’s private invitation and sign the terms to track your pay here.</p>
        </section>
      ) : null}
      {projects.flatMap((p) =>
        !p
          ? []
          : p.rows.map((x) => {
              const { row: r, timing, pending } = x,
                t = r.terms;
              const base = "/" + network + "/" + p.slug;
              const active = r.stage === "active" && x.approved;
              const status =
                r.stage === "replaced"
                  ? "Earlier version"
                  : r.stage === "returned"
                    ? "Changes requested"
                    : !active
                      ? "Awaiting signers"
                      : pending
                        ? pending.state === "sending"
                          ? "Sent · checking confirmation"
                          : pending.state === "ready"
                            ? "Signed · awaiting submission"
                            : "Awaiting signatures"
                        : timing.upcoming
                          ? "Scheduled"
                          : t.kind === "Fixed"
                            ? "Completed"
                            : "On approval";
              return (
                <section className="panel stack" key={r.id}>
                  <div className="desk-row">
                    <div className="person-id">
                      <ProjectMark slug={p.slug} logo={p.logo} name={p.name} size={38} />
                      <span>
                        {p.name}
                        <small>{t.role}</small>
                      </span>
                    </div>
                    <b className="pay-status" data-good={active}>
                      {status}
                    </b>
                  </div>
                  <div className="terms-card">
                    <div className="desk-row">
                      <div>
                        <small>{t.kind === "Fixed" ? "Next payment" : t.kind}</small>
                        <h2>
                          {timing.upcoming
                            ? displayDate(timing.upcoming.due)
                            : t.kind === "Fixed"
                              ? "No further dates"
                              : "On approval"}
                        </h2>
                      </div>
                      {(timing.upcoming || t.kind !== "Fixed") && <Amount terms={t} value={timing.upcoming?.amount} price={price} />}
                    </div>
                    {!active ? (
                      <p>
                        {r.decision ||
                          (r.stage === "pending"
                            ? "Recipient change proposed. Waiting for on-chain approval and activation."
                            : r.stage === "active"
                              ? "Your payout address is no longer approved. Contact the project."
                              : "You signed the agreement. " +
                                r.approvedBy.length +
                                " of " +
                                p.needed +
                                " signer approvals received.")}
                      </p>
                    ) : (
                      <small>Payments go directly to your verified address. Each run requires a separate approval.</small>
                    )}
                    {pending && (
                      <Link className="underline" href={"/" + network + "/sign/" + pending.id}>
                        Track payment
                      </Link>
                    )}
                  </div>
                  <details>
                    <summary>{r.signedName ? "Signed terms · " + r.signedName : "Proposed terms"}</summary>
                    <Terms terms={t} price={price} test={network !== "mainnet"} />
                    <p className="break-all font-mono text-xs">{r.address}</p>
                    <small className="break-all">{r.proof?.message}</small>
                  </details>
                  {active &&
                    p.totals
                      .filter((c) => c.unit === t.token.unit)
                      .map((c) => (
                        <div key={c.unit}>
                          <small>Paid against your lifetime limit · All payments</small>
                          <b>
                            {money(c.unit, c.paid, t.token).text} of {money(c.unit, c.total, t.token).text}
                          </b>
                        </div>
                      ))}
                  {active && (
                    <div className="flex flex-wrap gap-3">
                      <Link className="pill" href={base + "/pay/invoices?new=1"}>
                        Request payment
                      </Link>
                      <Link className="pill" href={base + "/pay/invoices"}>
                        Invoices
                      </Link>
                      <Link className="pill" href={base + "/pay/milestones"}>
                        Milestones
                      </Link>
                    </div>
                  )}
                  {active && p.invoices.length > 0 && (
                    <details>
                      <summary>Your invoices · {p.invoices.length}</summary>
                      {p.invoices.map((i) => (
                        <Link className="desk-row work-row" href={base + "/pay/invoices?id=" + i.id} key={i.id}>
                          <span>{i.reference}</span>
                          <b>{i.status}</b>
                        </Link>
                      ))}
                    </details>
                  )}
                  <h2>Pay history</h2>
                  {!x.paid.length && <small>No confirmed payroll payments on this agreement.</small>}
                  {x.paid.map((a) => (
                    <div className="desk-row" key={a.id}>
                      <span>
                        {displayDate(a.date)} · Confirmed
                        <small>
                          {a.amount && money(t.token.unit, a.amount, t.token).text}{" "}
                          {a.amount && a.rate && t.token.unit === "lovelace"
                            ? usd(t.token.unit, a.amount, a.rate.adaUsd) + " · " + a.rate.source + " at review"
                            : ""}
                        </small>
                      </span>
                      <Link href={"/" + network + "/sign/" + a.id} className="back-link">
                        Receipt
                      </Link>
                      {a.output !== undefined && (
                        <a className="pill" href={"/" + network + "/sign/" + a.id + "/payslip?output=" + a.output}>
                          Payslip PDF
                        </a>
                      )}
                    </div>
                  ))}
                </section>
              );
            }),
      )}
    </main>
  );
}
