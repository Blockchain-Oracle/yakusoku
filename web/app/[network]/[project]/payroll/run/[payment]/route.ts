import { projectContext } from "@/lib/server/project";
import { getPayment, paymentView } from "@/lib/server/payments";
import { hash, runFile } from "@/lib/server/pay-agreements";
import { payAgreements, payCycles } from "@/lib/db/schema";
import { getDb } from "@/lib/db";
import { eq, and, asc } from "drizzle-orm";

export async function GET(_request: Request, { params }: RouteContext<"/[network]/[project]/payroll/run/[payment]">) {
  const { network, project, payment } = await params;
  const ctx = await projectContext(network, project);
  const missing = () => new Response("Pay run unavailable", { status: 404 });
  if (ctx.kind !== "open" || ctx.role !== "signer" || !ctx.viewer) return missing();
  const row = await getPayment(ctx.view.network, payment);
  if (!row || row.project !== project || row.kind !== "payment") return missing();
  const p = paymentView(row);
  if (!p.detail.payRun || p.evidence?.kind !== "file") return missing();
  const { db } = await getDb();
  const periods = await db
    .select({ due: payCycles.due, agreement: payCycles.agreement, address: payAgreements.address })
    .from(payCycles)
    .innerJoin(payAgreements, eq(payAgreements.id, payCycles.agreement))
    .where(and(eq(payCycles.payment, payment), eq(payAgreements.network, network), eq(payAgreements.project, project)))
    .orderBy(asc(payCycles.due));
  const lines = p.payouts.map(({ address, unit, amount }) => {
    const items = periods.filter((x) => x.address === address);
    return { agreement: items[0]?.agreement ?? "", address, unit, amount, dates: items.map((x) => x.due) };
  });
  const body = runFile(network, project, lines);
  if (hash(body) !== p.evidence.sha256) return new Response("Could not verify the pay run against this transaction.", { status: 409 });
  return new Response(body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="pay-run-' + payment + '.json"',
    },
  });
}
