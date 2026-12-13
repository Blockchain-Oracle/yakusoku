import Link from "next/link";
import { projectContext, freshPayments } from "@/lib/server/project";
import { roster } from "@/lib/server/pay-agreements";
import { adaPrice } from "@/lib/server/prices";
import { feeEstimate } from "@/lib/server/payments";
import { RunReview } from "@/components/app/payroll/run";
import { SignInButton } from "@/components/app/ctas";
import { memberRole } from "@/components/app/projects/member-role";
import type { Network } from "@/lib/networks";
import { PayrollPrivate } from "../private";

export const metadata = { title: "Pay run" };
export default async function Run({ params }: PageProps<"/[network]/[project]/payroll/run">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  const base = "/" + network + "/" + project;
  if (ctx.kind === "missing") return null;
  if (!(await memberRole(network as Network, project, ctx.viewer?.keyHash, ctx.role)))
    return <PayrollPrivate name={ctx.row.name} base={base} signedIn={!!ctx.viewer} />;
  if (ctx.kind !== "open" || !ctx.viewer || ctx.role !== "signer" || ctx.view.mode === "community")
    return (
      <main className="desk stack account-body">
        <section className="panel">
          <h2>Signers only</h2>
          <p>Connect a project signer to review the people due.</p>
          <SignInButton />
        </section>
      </main>
    );
  const { view, viewer } = ctx;
  await freshPayments(view.network, project);
  const [all, price, fee] = await Promise.all([roster(view), adaPrice(view.network), feeEstimate(view.network, project)]);
  const due = all
    .filter((x) => x.eligible)
    .map(({ row: r, timing }) => ({
      id: r.id,
      name: r.terms.name,
      role: r.terms.role,
      address: r.address!,
      token: r.terms.token,
      amount: timing.amount,
      through: timing.dates.at(-1)!,
      count: timing.dates.length,
    }));
  const pending = Array.from(new Set(all.flatMap((x) => (x.pending ? [x.pending.id] : []))));
  return (
    <main className="desk stack account-body payroll">
      <div className="desk-row">
        <h2>Review pay run</h2>
        <Link className="pill" href={base + "/pay/new?payroll=1"}>
          Off-cycle payment
        </Link>
      </div>
      {pending.map((id) => (
        <Link className="panel back-link" href={"/" + network + "/sign/" + id} key={id}>
          Payment in progress · Check signatures and confirmation
        </Link>
      ))}
      {due.length ? (
        <RunReview key={JSON.stringify(due)} {...{ view, due, price, you: viewer.keyHash, fee: String(fee) }} />
      ) : (
        <section className="panel">
          <h2>Nothing due today</h2>
          <p>Every approved fixed agreement appears here on its due date. Pending payments stay out of new runs.</p>
          <Link className="pill mt-4" href={base + "/payroll"}>
            Review people
          </Link>
        </section>
      )}
    </main>
  );
}
