import Link from "next/link";
import { notFound } from "next/navigation";
import { directory, accessFor, appRoles, type Proposal } from "@/lib/server/access";
import { projectContext, freshPayments } from "@/lib/server/project";
import { records } from "@/lib/server/work-requests";
import { listPayments } from "@/lib/server/payments";
import { SignInButton } from "@/components/app/ctas";
import { CopyLink } from "@/components/app/business/actions";
import { retryable } from "@/lib/business";
import { shortAddress } from "@/lib/address";
import { money, moneyShort } from "@/lib/format";
import { membership } from "./actions";
import { Decide } from "./review";

export const metadata = { title: "App members" };
export default async function Members({ params, searchParams }: PageProps<"/[network]/[project]/members">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") notFound();
  const { view, viewer, role } = ctx,
    n = view.network,
    signer = role === "signer",
    base = "/" + n + "/" + project;
  const personal = await accessFor(n, project, viewer?.keyHash);
  const manage = membership.bind(null, n, project);
  const { error } = await searchParams;
  const all = signer ? await directory(n, project) : [];
  const canReview = signer || personal?.role === "proposer";
  if (canReview) await freshPayments(n, project);
  const entries = canReview ? (await records(n, project, "proposal")).filter((x) => signer || x.owner === viewer?.keyHash) : [];
  const payments = entries.length ? await listPayments(n, project) : [];
  return (
    <main className="desk stack account-body payroll">
      <div className="desk-row">
        <div>
          <h2>App members</h2>
          <p>Share work on {view.name}. These roles never grant a signature or move money.</p>
        </div>
        <Link className="pill" href={base + "/people"}>
          On-chain roles
        </Link>
      </div>
      {typeof error === "string" && <p role="alert">{error.slice(0, 180)}</p>}
      {personal && (
        <section className="panel desk-row">
          <div>
            <h2>
              {personal.label} · {personal.role}
            </h2>
            <p>{appRoles[personal.role as keyof typeof appRoles]}</p>
            <Link className="back-link" href={base + (personal.role === "bookkeeper" ? "/activity/statement" : "/activity")}>
              {personal.role === "bookkeeper" ? "Account statement" : "Treasury activity"}
            </Link>
          </div>
          <details>
            <summary>Leave project</summary>
            <form action={manage}>
              <input type="hidden" name="id" value={personal.id} />
              <button className="pill" name="action" value="leave">
                Confirm leaving
              </button>
            </form>
          </details>
        </section>
      )}
      {signer && (
        <div className="pay-split">
          <section className="panel stack">
            <h2>Members · {all.filter((m) => m.joinedAt).length}</h2>
            {!all.length && <p>No team members have joined yet. Signers and overseers hold separate on-chain permissions.</p>}
            {all.map((m) => (
              <div key={m.id} className="stack">
                <div className="desk-row">
                  <b>
                    {m.label} · {m.role}
                  </b>
                  <span>{m.joinedAt ? "Joined" : Date.now() - m.createdAt.getTime() >= 604800000 ? "Expired" : "Invited"}</span>
                </div>
                <small>
                  {appRoles[m.role as keyof typeof appRoles]} · {m.keyHash.slice(0, 8)}…
                </small>
                {m.delivery && <small>{m.delivery}</small>}
                {m.invite && Date.now() - m.createdAt.getTime() < 604800000 && (
                  <CopyLink path={"/" + n + "/join/member/" + m.invite} label="Copy member invite" />
                )}
                {m.invite && <details>
                  <summary>Resend invitation</summary>
                  <form action={manage} className="stack">
                    <input type="hidden" name="id" value={m.id}/>
                    <label>Send to email (optional)<input type="email" name="email" maxLength={254} placeholder="name@example.com"/></label>
                    <small>The previous link will stop working. Leave the email blank to copy the new link yourself.</small>
                    <button className="pill" name="action" value="resend">Create fresh link</button>
                  </form>
                </details>}
                <details>
                  <summary>{m.joinedAt ? "Remove access" : "Cancel invitation"}</summary>
                  <form action={manage}>
                    <input type="hidden" name="id" value={m.id} />
                    <button className="pill" name="action" value="remove">
                      Confirm removal
                    </button>
                  </form>
                </details>
              </div>
            ))}
          </section>
          {!view.closed && (
            <form className="panel pay-fields" action={manage}>
              <h2>Invite a member</h2>
              <label>
                Member name
                <input name="name" maxLength={48} required />
              </label>
              <label>
                App role
                <select name="role">
                  {Object.entries(appRoles)
                    .filter(([role]) => role !== "proposer" || view.mode !== "community")
                    .map(([key]) => (
                      <option value={key} key={key}>
                        {key}
                      </option>
                    ))}
                </select>
              </label>
              <small>
                Proposers draft payments. Bookkeepers can read and export private statements. Viewers follow public activity.
              </small>
              <label>
                Wallet address
                <textarea name="address" placeholder={n === "mainnet" ? "addr1…" : "addr_test1…"} required />
              </label>
              <label>
                Email (optional)
                <input name="email" type="email" />
              </label>
              <small>Only the named wallet can accept. Invitations expire in seven days.</small>
              <button className="pill primary" name="action" value="invite">
                Create member invite
              </button>
            </form>
          )}
        </div>
      )}
      {!personal && !signer && (
        <section className="panel">
          <h2>Open a member invitation</h2>
          <p>Sign in with your invited wallet to see your access.</p>
          {!viewer && <SignInButton />}
        </section>
      )}
      {personal?.role === "proposer" && view.mode !== "community" && !view.closed && (
        <form action={manage} className="panel pay-fields">
          <h2>Propose a payment</h2>
          <label>
            Approved recipient
            <select name="to" required>
              {view.payees
                .filter((x) => x.key !== viewer?.keyHash)
                .map((x) => (
                  <option key={x.address} value={x.address}>
                    {x.label} · {shortAddress(x.address)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Amount in ADA
            <input required name="amount" inputMode="decimal" placeholder="0.00" />
          </label>
          <label>
            Payment reason
            <input name="reason" maxLength={120} required />
          </label>
          <small>The reason appears on the public receipt. Leave out private details.</small>
          <small>Signers review the amount, destination and reason before a transaction is prepared.</small>
          <button className="pill primary" name="action" value="propose" disabled={view.paused}>
            Send to signers
          </button>
        </form>
      )}
      {entries.map((r) => {
        const a = r.payload as Proposal,
          p = payments.find((x) => x.id === r.payment),
          review = r.phase !== "declined" && (!r.payment || retryable(p?.state));
        return (
          <section className="panel stack scroll-mt-32" id={r.id} key={r.id}>
            <div className="desk-row">
              <h2>
                {a.author} proposed paying {a.label}
              </h2>
              <strong title={money("lovelace", a.amount).text}>{moneyShort("lovelace", a.amount).text}</strong>
            </div>
            <p>{a.reason}</p>
            <small className="break-all">{a.address}</small>
            {r.phase === "declined" ? <p>Declined · {r.decision}</p> : review ? <p>Awaiting review</p> : null}
            {p && (
              <Link href={"/" + n + "/sign/" + p.id} className="back-link">
                Payment {p.number} · {p.state}
              </Link>
            )}
            {review && signer && viewer && <Decide {...{ view, id: r.id, you: viewer.keyHash }} />}
          </section>
        );
      })}
    </main>
  );
}
