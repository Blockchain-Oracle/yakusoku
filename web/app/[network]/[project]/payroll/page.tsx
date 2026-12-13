import Link from "next/link";
import { ArrowUpRight, ChevronRight, UserPlus } from "lucide-react";
import { projectContext, freshPayments } from "@/lib/server/project";
import { SignInButton } from "@/components/app/ctas";
import { Add } from "@/components/app/payroll/add";
import { Decisions } from "@/components/app/payroll/decisions";
import { Amount, Terms } from "@/components/app/payroll/terms";
import { adaPrice } from "@/lib/server/prices";
import { invitationPath, roster, type PersonPay } from "@/lib/server/pay-agreements";
import { dayMs, today, displayDate } from "@/lib/pay-cycle";
import { shortAddress } from "@/lib/address";
import { counted, money } from "@/lib/format";
import { emailOn } from "@/lib/server/email";
import { Identicon } from "@/components/yk/bits";
import { memberRole } from "@/components/app/projects/member-role";
import type { Network } from "@/lib/networks";
import { PayrollPrivate } from "./private";

export const metadata = { title: "Payroll" };
function state(x: PersonPay) {
  const r = x.row;
  if (x.transfer) return "Wallet change · pay on hold";
  if (r.stage === "invited" && r.payee) return "New wallet · unsigned";
  if (r.stage === "invited") return +r.expiresAt <= Date.now() ? "Expired" : "Invited";
  if (r.stage === "active" && !x.approved) return "Wallet needs review";
  if (r.stage === "active" && r.terms.end && r.terms.end < today()) return "Ended";
  return (
    (
      {
        draft: "Draft",
        accepted: "Awaiting signers",
        pending: "Rule change",
        active: "Active",
        returned: "Changes requested",
        cancelled: "Cancelled",
        replaced: "Replaced",
      } as Record<string, string>
    )[r.stage] ?? r.stage
  );
}
export default async function Payroll({ params, searchParams }: PageProps<"/[network]/[project]/payroll">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  const base = "/" + network + "/" + project,
    here = base + "/payroll";
  if (ctx.kind === "missing") return null;
  // A visitor gets a short page, not the tools (W13): payroll is for the project's own people.
  if (!(await memberRole(network as Network, project, ctx.viewer?.keyHash, ctx.role)))
    return <PayrollPrivate name={ctx.row.name} base={base} signedIn={!!ctx.viewer} />;
  if (ctx.kind !== "open" || !ctx.viewer || ctx.role !== "signer" || ctx.view.mode === "community")
    return (
      <main className="desk stack account-body">
        <section className="panel">
          <h2>Private payroll</h2>
          <p>Project signers manage pay terms. Open My pay to find agreements and payslips for your wallet.</p>
          <div className="mt-4 flex gap-2">
            <SignInButton />
            <Link href={"/" + network + "/explore/wallet/pay"} className="pill">
              My pay <ArrowUpRight size={15} />
            </Link>
          </div>
        </section>
      </main>
    );
  const { view, viewer } = ctx;
  const n = view.network;
  await freshPayments(n, project);
  const [all, price, { review, q, filter }] = await Promise.all([roster(view), adaPrice(n), searchParams]);
  const rows = all.filter((x) => !["replaced", "cancelled"].includes(x.row.stage));
  const selected = all.find((x) => x.row.id === review);
  const query = typeof q === "string" ? q.trim().toLowerCase() : "";
  const matches = (name: string) => name.toLowerCase().includes(query);
  const waiting = rows.filter((x) => x.row.stage === "accepted" || x.row.stage === "pending");
  const due = rows.filter((x) => x.eligible);
  const list = (filter === "due" ? due : filter === "review" ? waiting : rows).filter((x) =>
    matches(x.row.terms.name + " " + x.row.terms.role),
  );
  const others = view.payees.filter((p) => !rows.some((x) => x.row.address === p.address) && matches(p.label) && !filter);
  const templates = rows.map((x) => x.row.terms);
  const r = selected?.row;
  const mail = emailOn();
  const edit =
    r && !(r.stage==="invited"&&r.payee) && ["invited", "returned", "draft"].includes(r.stage) ? { id: r.id, terms: r.terms, email: r.email ?? "" } : undefined;
  return (
    <main className="desk stack account-body payroll">
      <div className="desk-row">
        <div>
          <h2>People</h2>
          <small>
            {counted(rows.length, "agreement")} · {counted(others.length, "other approved recipient")}
          </small>
        </div>
        <div className="desk-actions">
          <Link className="pill" href={here + "/run"}>
            Review pay run · {due.length}
          </Link>
          <Add {...{ view, price, templates, mail }} />
        </div>
      </div>
      {selected && r && (
        <section className="panel stack" key={r.id + r.revision}>
          <div className="desk-row">
            <h2>
              {state(selected)} · {r.terms.name}
            </h2>
            <Link className="back-link" href={here}>
              Close details
            </Link>
          </div>
          <div className="pay-split">
            <Terms terms={r.terms} price={price} test={n !== "mainnet"} />
            <div className="stack">
              {r.stage === "invited" && (
                <>
                  <strong>
                    {r.emailedAt
                      ? "Emailed " + r.email
                      : r.emailError
                        ? "Email not sent · " + r.emailError
                        : "Share the private invitation"}
                  </strong>
                  <small>
                    {+r.expiresAt <= Date.now()
                      ? "This link has expired."
                      : r.payee ? "Only the new wallet can sign. The request expires " + displayDate(today(+r.expiresAt)) + "." : "Anyone with the link can read these terms. It expires " + displayDate(today(+r.expiresAt)) + "."}
                  </small>
                  {r.invite && +r.expiresAt > Date.now() && (
                    <input aria-label="Private invite link" className="invite-link" readOnly value={invitationPath(r)} />
                  )}
                </>
              )}
              {selected.paid.map((x) => (
                <Link className="back-link" key={x.id} href={"/" + network + "/sign/" + x.id}>
                  Receipt · {displayDate(x.date)} <ArrowUpRight size={14} />
                </Link>
              ))}
              {selected.pending && (
                <Link className="back-link" href={"/" + network + "/sign/" + selected.pending.id}>
                  Review pending payment <ArrowUpRight size={14} />
                </Link>
              )}
              {r.signedName && (
                <div>
                  <strong>Signed by {r.signedName}</strong>
                  <small>Wallet verified · {r.acceptedAt?.toISOString().slice(0, 16).replace("T", " ")} UTC</small>
                  <p className="break-all font-mono text-xs">{r.address}</p>
                </div>
              )}
              {r.decision && <p>Requested changes · {r.decision}</p>}
              {(r.stage === "invited" || r.stage === "accepted" || r.stage === "draft") && (
                <Decisions
                  draft={r.stage === "draft"}
                  view={view}
                  you={viewer.keyHash}
                  id={r.id}
                  revision={r.revision}
                  path={r.invite ? invitationPath(r) : undefined}
                  known={selected.approved}
                  already={r.approvedBy.includes(viewer.keyHash)}
                  reminder={!!r.emailError || +r.sentAt + dayMs <= Date.now()}
                />
              )}
              {edit && (
                <div>
                  <Add {...{ view, price, templates, mail, edit }} />
                </div>
              )}
              {r.changeId && (
                <div className="flex gap-3 flex-wrap">
                  <Link className="pill" href={"/" + n + "/sign/" + r.changeId}>
                    View approval
                  </Link>
                  <Link className="pill" href={base + "/people#payees"}>
                    Recipient rules
                  </Link>
                </div>
              )}
              {r.stage === "active" && (
                <Link
                  className="back-link"
                  href={
                    r.terms.kind === "Fixed"
                      ? here + "/run"
                      : base + "/pay/" + (r.terms.kind === "Milestone" ? "milestones" : "invoices")
                  }
                >
                  Open {r.terms.kind === "Fixed" ? "pay run" : r.terms.kind === "Milestone" ? "milestones" : "invoices"}{" "}
                  <ArrowUpRight size={14} />
                </Link>
              )}
            </div>
          </div>
        </section>
      )}
      <section className="panel roster">
        <div className="desk-row">
          <nav className="pay-filters">
            {[
              ["", "All people"],
              ["review", "Needs approval · " + waiting.length],
              ["due", "Due · " + due.length],
            ].map(([value, label]) => (
              <Link
                key={value}
                aria-current={(filter || "") === value ? "page" : undefined}
                href={value ? here + "?filter=" + value : here}
              >
                {label}
              </Link>
            ))}
          </nav>
          <form action={here}>
            <input name="q" defaultValue={query} type="search" aria-label="Find people" placeholder="Search name or role" />
          </form>
        </div>
        <div className="pay-row pay-labels">
          <span>Person</span>
          <span>Pay</span>
          <span>Frequency</span>
          <span>Next pay date</span>
          <span>Employment</span>
          <span>Onboarding</span>
        </div>
        {list.map((x) => {
          const t = x.row.terms,
            s = state(x);
          const risk = s === "Invited" && t.start <= today(Date.now() + 7 * dayMs);
          return (
            <Link className="pay-row" key={x.row.id} href={here + "?review=" + x.row.id}>
              <span className="person-id">
                <Identicon size={34} seed={x.row.address ?? x.row.id} />
                <span>
                  {t.name}
                  <small>{t.role}</small>
                </span>
              </span>
              <Amount terms={t} price={price} />
              <span>{t.kind === "Fixed" ? t.frequency : t.kind}</span>
              <span>
                {x.timing.upcoming ? displayDate(x.timing.upcoming.due) : t.kind === "Fixed" ? "Complete" : "On approval"}
                <small>{x.pending ? "Payment pending" : x.eligible ? "Due now" : null}</small>
              </span>
              <span>
                {["Ended", "Changes requested", "Expired"].includes(s)
                  ? "Inactive"
                  : s === "Active" && t.start <= today()
                    ? "Active"
                    : "Not started"}
              </span>
              <span>
                <b className="pay-status" data-good={s === "Active"}>
                  {s}
                </b>
                {risk && <small>Start at risk</small>}
              </span>
              <ChevronRight size={16} />
            </Link>
          );
        })}
        {others.map((p) => (
          <Link className="pay-row" key={p.address} href={base + "/people#payees"} title={p.address}>
            <span className="person-id">
              <Identicon seed={p.address} size={34} />
              <span>
                {p.label}
                <small>{shortAddress(p.address)}</small>
              </span>
            </span>
            <span>By payment</span>
            <span>One-off</span>
            <span>Unscheduled</span>
            <span>Recipient</span>
            <span className="pay-status">Approved</span>
            <ChevronRight size={16} />
          </Link>
        ))}
        {!list.length && !others.length && (
          <div className="py-10 text-center">
            <UserPlus className="mx-auto mb-3" size={22} />
            <h2>{query || filter ? "No matching people" : "Add your first payee"}</h2>
            <p>
              {query || filter
                ? "Clear the search or select All people."
                : "Agree on a rate and start date, then invite them to connect their wallet."}
            </p>
          </div>
        )}
      </section>
      <div className="desk-row">
        <Link className="back-link" href={base + "/pay/new?payroll=1"}>
          Import CSV or repeat a run <ArrowUpRight size={15} />
        </Link>
        <Link className="back-link" href={base + "/people"}>
          Manage signers and recipient limits
        </Link>
      </div>
    </main>
  );
}
