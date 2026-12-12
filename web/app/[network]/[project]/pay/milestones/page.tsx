import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { CopyLink } from "@/components/app/business/actions";
import { GrantForm, ReviewTranche } from "@/components/app/business/grant-form";
import { CheckEvidence } from "@/components/app/pay/payment-evidence";
import { SignInButton } from "@/components/app/ctas";
import { listPayments } from "@/lib/server/payments";
import { projectContext, freshPayments } from "@/lib/server/project";
import { trail } from "@/lib/server/milestones";
import { records, canRead } from "@/lib/server/work-requests";
import { chainNow } from "@/lib/server/chain";
import { type Delivery } from "@/lib/business";
import { money, exactMoment } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { shortAddress } from "@/lib/address";
import { readTx } from "@/lib/tx-read";

export const metadata = { title: "Milestone grants" };
export default async function Milestones({ params, searchParams }: PageProps<"/[network]/[project]/pay/milestones">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return null;
  const { view, role, viewer } = ctx;
  const key = viewer?.keyHash;
  const { id, new: create } = await searchParams;
  const base = "/" + network + "/" + project,
    here = base + "/pay/milestones";
  const nav = (
    <nav>
      <Link href={base + "/pay"}>
        <ArrowLeft size={15} /> Payments
      </Link>
      <span>
        <ShieldCheck size={16} /> {view.name} · {network}
      </span>
    </nav>
  );
  const signer = role === "signer" && view.mode !== "community";
  if (create)
    return (
      <main className="work-page">
        {nav}
        <header>
          <h1>New milestone grant</h1>
          <Link className="pill" href={here}>
            All grants
          </Link>
        </header>
        {key && signer ? <GrantForm view={view} you={key} /> : <SignInButton label="Sign in with an account signer" />}
      </main>
    );
  await freshPayments(network, project);
  const rows = await listPayments(network, project);
  const grants = rows.filter((p) => p.kind === "grant" && p.state === "confirmed");
  const name = (k: string) => [...view.members, ...view.payees, ...view.overseers].find((p) => p.key === k)?.label ?? k.slice(0, 10);
  const proof = (hash: string) => explorerTx(network, hash) ?? "/" + network + "/explore/proof?receipt=" + hash;
  if (!id || !grants.some((g) => g.id === id))
    return (
      <main className="work-page">
        {nav}
        <header>
          <h1>Milestones</h1>
          {signer && (
            <Link className="pill primary" href={here + "?new=1"}>
              New grant
            </Link>
          )}
        </header>
        <div className="work-grid">
          <section className="ledger-box">
            <h2>Funded grants · {grants.length}</h2>
            {id && <p>This grant hasn’t been confirmed here. Check the network and approvals.</p>}
            {grants.map((g) => {
              const info = trail(rows, g.id),
                a = info.plan;
              return (
                <Link href={here + "?id=" + g.id} key={g.id} className="work-rowline">
                  <div>
                    <strong>{a.title}</strong>
                    <small>
                      {a.label} · {info.index} of {a.tranches.length} released
                    </small>
                  </div>
                  <span className="work-state">
                    {info.recovery ? "Returned" : info.finished ? "Complete" : info.pending ? "Approving" : "Funded"}
                  </span>
                </Link>
              );
            })}
            {!grants.length && <p>Confirmed grants will appear here.</p>}
          </section>
          <aside className="work-aside ledger-box">
            <h2>Work in stages</h2>
            <p>
              The account sets funds aside up front. Reviewers check the work and sign each release. Anyone can verify payments without
              opening the files.
            </p>
          </aside>
        </div>
      </main>
    );
  const grant = String(id);
  const { plan, origin, index, pending, finished, releases, recovery } = trail(rows, grant);
  const deliveries = (await records(network, project, "delivery")).filter((r) => (r.payload as Delivery).grant === id);
  const now = await chainNow(network);
  const expired = now > plan.deadline;
  const current = deliveries.find((r) => r.subject === grant + "/" + index);
  const allowed = key && (key === plan.owner || plan.reviewers.includes(key) || plan.arbiter === key || signer || role === "overseer");
  const pretty = (q: string | bigint) => money(plan.unit, q, plan.token).text;
  const approved = (p: typeof origin) => (p.signed as string[]).map(name).join(", ");
  const label = finished
    ? recovery
      ? "Returned"
      : "Complete"
    : expired
      ? "Deadline passed"
      : pending
        ? "Awaiting signatures"
        : current && current.phase !== "declined"
          ? "In review"
          : "Awaiting delivery";
  return (
    <main className="work-page">
      {nav}
      <header>
        <h1>{plan.title}</h1>
        <div>
          <CopyLink path={here + "?id=" + grant} />
          <Link className="pill" href={here}>
            All grants
          </Link>
        </div>
      </header>
      <div className="work-grid">
        <div className="work-stack">
          <section className="ledger-box work-paper">
            <div className="work-total">
              <span className="work-state">{label}</span>
              <small>Original grant · {plan.label}</small>
              <strong>{pretty(plan.tranches.reduce((s, t) => s + BigInt(t.amount), 0n))}</strong>
              <span>
                {index} of {plan.tranches.length} released · Plus {money("lovelace", plan.reserve).text} reserve
              </span>
            </div>
            <dl>
              {[
                ["Vendor", plan.label + " · " + shortAddress(plan.address)],
                ["Deadline", exactMoment(plan.deadline)],
                ["Reviewers", plan.needed + " of " + plan.reviewers.length + " · " + plan.reviewers.map(name).join(", ")],
                ["Arbiter", plan.arbiter ? name(plan.arbiter) : "None"],
                ["Funded by", approved(origin)],
                ["Asset", plan.unit],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="work-links">
              <Link className="pill" href={"/" + network + "/sign/" + grant}>
                Funding receipt
              </Link>
              <a href={proof(origin.txHash)} target="_blank" rel="noreferrer">
                Explorer ↗
              </a>
            </div>
            {plan.contract && (
              <>
                <small>Agreement</small>
                <CheckEvidence evidence={{ kind: "file", sha256: plan.contract }} scope="the grant agreement" />
                {allowed && (
                  <a className="pill" href={base + "/pay/files/" + (origin.detail as { contractId: string }).contractId}>
                    Download agreement
                  </a>
                )}
              </>
            )}
          </section>
          {plan.tranches.map((t, i) => {
            const p = releases[i],
              active = !finished && i === index;
            const evidence = deliveries.filter((r) => r.subject === grant + "/" + i);
            const vest = p && t.start ? readTx(p.tx).outputs.find((o) => o.address === view.addresses.vesting) : undefined;
            return (
              <section className="ledger-box" key={i} data-current={active}>
                <small>
                  Tranche {i + 1} · {p ? "Released" : recovery ? "Returned" : active ? label : "Upcoming"}
                </small>
                <div className="work-rowline">
                  <h2>{t.title}</h2>
                  <strong>{pretty(t.amount)}</strong>
                </div>
                <p>{t.start ? "Vesting from " + exactMoment(t.start) + " to " + exactMoment(t.end!) : "Paid immediately on approval"}</p>
                {p && (
                  <>
                    <p>
                      {(p.detail as { ruling: boolean }).ruling ? "Ruled for vendor by " : "Approved by "}
                      {approved(p)}
                    </p>
                    <div className="work-links">
                      <Link className="pill" href={"/" + network + "/sign/" + p.id}>
                        Release receipt
                      </Link>
                      <a href={proof(p.txHash)} target="_blank" rel="noreferrer">
                        Explorer ↗
                      </a>
                      {vest && (
                        <Link className="pill primary" href={base + "/vesting/" + p.txHash + "-" + vest.index}>
                          View vesting and claim
                        </Link>
                      )}
                    </div>
                  </>
                )}
                {evidence.map((r, j) => {
                  const privateView = key && canRead(r, view, key);
                  return (
                    <div key={r.id} className="mt-4">
                      <small>
                        Submission {evidence.length - j} · {exactMoment(r.createdAt.getTime())}{" "}
                        {r.decision ? "· Changes requested by " + name(r.decidedBy!) : ""}
                      </small>
                      {privateView && (
                        <>
                          <p>{(r.payload as Delivery).note}</p>
                          {r.decision && <p>Feedback · {r.decision}</p>}
                          <a className="pill my-2" href={base + "/pay/files/" + r.id}>
                            Download evidence
                          </a>
                        </>
                      )}
                      <CheckEvidence
                        evidence={{ kind: "file", sha256: r.fingerprint }}
                        scope={p && r.payment === p.id ? "the released tranche" : "this submission"}
                      />
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
        <aside className="ledger-box work-aside">
          <h2>{finished ? label : "Tranche " + (index + 1)}</h2>
          {finished ? (
            recovery ? (
              <>
                <p>
                  {pretty(plan.tranches.slice(index).reduce((n, t) => n + BigInt(t.amount), 0n))} plus the{" "}
                  {money("lovelace", plan.reserve).text} reserve returned to the account.
                </p>
                <Link className="pill" href={"/" + network + "/sign/" + recovery.id}>
                  Return receipt
                </Link>
                <a className="pill" href={proof(recovery.txHash)}>
                  Verify return ↗
                </a>
              </>
            ) : (
              <p>All tranches have been released. The account recovered the reserve.</p>
            )
          ) : (
            <>
              <strong>
                {plan.tranches[index].title} · {pretty(plan.tranches[index].amount)}
              </strong>
              {pending ? (
                <>
                  <p>
                    {(pending.signed as string[]).length} of {(pending.signers as string[]).length} signed ·{" "}
                    {(pending.signers as string[]).map(name).join(", ")}
                  </p>
                  <Link className="pill primary" href={"/" + network + "/sign/" + pending.id}>
                    Open approval
                  </Link>
                </>
              ) : !key ? (
                <SignInButton />
              ) : (
                <ReviewTranche
                  key={current?.id + ":" + current?.revision + ":" + index}
                  view={view}
                  you={key}
                  plan={plan}
                  id={grant}
                  index={index}
                  expired={expired}
                  record={current?.id}
                  revision={current?.revision}
                  declined={current?.phase === "declined"}
                />
              )}
            </>
          )}
          {allowed && (
            <details>
              <summary>Email preview · not sent</summary>
              <p>
                {plan.title} · {label}. Open the grant to review the delivery and approvals.
              </p>
              <Link href={here + "?id=" + grant}>View grant</Link>
            </details>
          )}
        </aside>
      </div>
    </main>
  );
}
