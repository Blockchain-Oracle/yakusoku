import { RequestQR, ScanRequest } from "@/components/app/business/request-qr";
import { EmailUpdate } from "@/components/app/business/email-update";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, FileText, LockKeyhole } from "lucide-react";
import { SignInButton } from "@/components/app/ctas";
import { CopyLink, InvoiceForm, InvoiceReview } from "@/components/app/business/actions";
import { projectContext, freshPayments } from "@/lib/server/project";
import { PublicProof } from "@/components/app/business/public-proof";
import { PaymentDownload } from "@/components/app/pay/proof-actions";
import { payslipsFor } from "@/lib/payslip";
import { listPayments, paymentView } from "@/lib/server/payments";
import { records, canRead, type WorkRow } from "@/lib/server/work-requests";
import { statusOf, type Invoice } from "@/lib/business";
import { money, moment } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import { type Network } from "@/lib/networks";

export const metadata = { title: "Invoices" };
export default async function Invoices({ params, searchParams }: PageProps<"/[network]/[project]/pay/invoices">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, viewer, role } = ctx;
  const you = viewer?.keyHash;
  const base = "/" + network + "/" + project + "/pay",
    here = base + "/invoices";
  const { id, new: create, revise, to, adjust } = await searchParams;
  const operator = role === "signer" || role === "overseer";
  const payee = view.payees.some((p) => p.key === you);
  const heading = (
    <nav>
      <Link href={base}>
        <ArrowLeft size={15} /> Payments
      </Link>
      <span>
        <LockKeyhole size={14} /> Private · {view.name}
      </span>
    </nav>
  );
  const unavailable = (
    <main className="work-page">
      {heading}
      <section className="ledger-box">
        <h2>Private invoices</h2>
        <p>Open this link with the approved recipient or account signer wallet.</p>
        <SignInButton />
      </section>
    </main>
  );
  if (!you || view.mode === "community") return unavailable;
  await freshPayments(network, project);
  const rows = (await records(network, project, "invoice")).filter((r) => canRead(r, view, you));
  const payments = new Map((await listPayments(network, project)).map((p) => [p.id, p]));
  const selected = rows.find((r) => r.id === (id || revise));
  const status = (r: WorkRow) => statusOf(r.phase, r.payment, payments.get(r.payment ?? "")?.state, (r.payload as Invoice).due);
  if ((id || revise) && !selected) return unavailable;
  const child = selected && rows.find((r) => r.parent === selected.id);
  if (create || revise) {
    if (
      !payee ||
      (to && !view.payees.some((p) => p.address === to && p.key === you)) ||
      (revise && (selected?.owner !== you || selected?.phase !== "declined" || child))
    )
      return unavailable;
    return (
      <main className="work-page">
        {heading}
        <header>
          <h1>{revise ? "Revise request" : adjust==="1" ? "Add an item" : "Request payment"}</h1>
          <Link href={here} className="pill">
            All invoices
          </Link>
        </header>
        <div className="work-grid">
          <section className="ledger-box">
            <InvoiceForm
              view={view}
              you={you}
              adjustment={adjust==="1"||!!(selected?.payload as Invoice|undefined)?.adjustment}
              target={typeof to === "string" ? to : undefined}
              previous={selected?.payload as Invoice | undefined}
              parent={selected?.id}
            />
          </section>
          <aside className="ledger-box work-aside">
            <FileText size={24} />
            <h2>{view.name}</h2>
            {selected && <p>Changes requested · {selected.decision}</p>}
            <p>Signers receive your invoice in Needs you. You can track the decision here and in My wallet.</p>
            <small>Sending an invoice doesn’t move funds. The account signs the payment separately.</small>
          </aside>
        </div>
      </main>
    );
  }
  if (selected) {
    const a = selected.payload as Invoice,
      s = status(selected),
      reviewable = s === "Sent" || s === "Overdue",
      p = payments.get(selected.payment ?? "");
    const href = here + "?id=" + selected.id;
    const slip =
      p && s === "Paid"
        ? payslipsFor(network, paymentView(p), view.addresses.wallet, you, role === "signer").find(
            (o) => o.address === a.address && o.unit === a.token.unit && o.amount === a.amount,
          )
        : undefined;
    return (
      <main className="work-page">
        {heading}
        <header>
          <h1>{a.adjustment ? a.adjustment + " request" : "Invoice"} {a.reference}</h1>
          <div>
            <CopyLink path={href} />
            <Link href={here} className="pill">
              All invoices
            </Link>
          </div>
        </header>
        <div className="work-grid">
          <section className="ledger-box work-paper">
            <div className="work-total">
              <span className="work-state" data-status={s}>
                {s}
              </span>
              <small>{s === "Paid" ? "Amount paid" : "Amount requested"}</small>
              <strong>{money(a.token.unit, a.amount, a.token).text}</strong>
              <span>Due {a.due} · UTC</span>
            </div>
            <dl>
              {[
                ["From", a.label],
                ["Pay to", a.address],
                ["Bill to", view.name],
                ["Service period", a.start + " – " + a.end],
                ["Description", a.description],
                ["Asset ID", a.token.unit],
                ["Sent", moment(selected.createdAt)],
              ].map(([label, v]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="work-links">
              <a className="pill" href={base + "/files/" + selected.id}>
                <FileText size={15} />
                Download PDF
              </a>
              {selected.parent && <Link href={here + "?id=" + selected.parent}>Previous invoice</Link>}
            </div>
            {reviewable && <RequestQR path={href} />}
            <small>SHA-256 fingerprint</small>
            <code>{selected.fingerprint}</code>
            {p && s === "Paid" && <PublicProof network={network} hash={p.txHash} index={slip?.index} />}
          </section>
          <aside className="ledger-box work-aside">
            {reviewable && role === "signer" ? (
              <InvoiceReview {...{ view, you, id: selected.id, revision: selected.revision }} />
            ) : s === "Declined" ? (
              <>
                <h2>Changes requested</h2>
                <p>{selected.decision}</p>
                {child ? (
                  <Link className="pill" href={here + "?id=" + child.id}>
                    Open revision
                  </Link>
                ) : (
                  selected.owner === you && (
                    <Link className="pill primary" href={here + "?revise=" + selected.id}>
                      Revise and resend
                    </Link>
                  )
                )}
              </>
            ) : p && !reviewable ? (
              <>
                <h2>{s === "Paid" ? "Payment confirmed" : "Payment in review"}</h2>
                <Link className="pill primary" href={"/" + network + "/sign/" + p.id}>
                  {s === "Paid" ? "View receipt" : "Open payment"} <ArrowUpRight size={15} />
                </Link>
                {slip && (
                  <div>
                    <PaymentDownload href={"/" + network + "/sign/" + p.id + "/payslip?output=" + slip.index} recipient={a.label} />
                  </div>
                )}
              </>
            ) : (
              <>
                <h2>Awaiting review</h2>
                <p>{view.name} received your invoice. We’ll show the decision here.</p>
              </>
            )}
            {reviewable && p && <p>Previous approval · {p.state}. The invoice can be reviewed again.</p>}
            {(selected.owner === you || role === "signer") && <EmailUpdate network={network} project={project} kind="invoice" id={selected.id} />}
          </aside>
        </div>
      </main>
    );
  }
  if (!payee && !operator && !rows.length) return unavailable;
  return (
    <main className="work-page">
      {heading}
      <header>
        <h1>Invoices</h1>
        {role === "signer" && <ScanRequest path={here} />}
        {payee && (
          <Link href={here + "?new=1"} className="pill primary">
            Request payment
          </Link>
        )}
      </header>
      <div className="work-grid">
        <section className="ledger-box">
          <h2>
            {operator ? "Received" : "My requests"} · {rows.length}
          </h2>
          {!rows.length && <p>No invoices yet. New requests will appear here.</p>}
          {rows.map((r) => {
            const a = r.payload as Invoice;
            return (
              <Link className="work-rowline" key={r.id} href={here + "?id=" + r.id}>
                <div>
                  <strong>
                    {a.adjustment && a.adjustment+" · "}{a.reference} · {a.label}
                  </strong>
                  <small>Due {a.due}</small>
                </div>
                <div>
                  <strong>{money(a.token.unit, a.amount, a.token).text}</strong>
                  <span className="work-state" data-status={status(r)}>
                    {status(r)}
                  </span>
                </div>
              </Link>
            );
          })}
        </section>
        <aside className="ledger-box work-aside">
          <h2>{operator ? "Request links" : "Your invoice link"}</h2>
          <p>Each link opens only for the matching recipient wallet.</p>
          {view.payees
            .filter((m) => operator || m.key === you)
            .map((m) => (
              <div className="work-rowline" key={m.address}>
                <div>
                  {m.label}
                  <small>{shortAddress(m.address)}</small>
                </div>
                <CopyLink path={here + "?new=1&to=" + encodeURIComponent(m.address)} />
              </div>
            ))}
        </aside>
      </div>
    </main>
  );
}
