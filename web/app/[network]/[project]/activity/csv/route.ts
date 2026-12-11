import { describe } from "@/components/app/account/activity-list";
import { csv, quantity, tokenOf } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { projectContext, projectHistory } from "@/lib/server/project";

/** The account's transactions as CSV, one row per asset moved; cells guarded against formulas (SEC-04). */
export async function GET(_: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return new Response("Not found", { status: 404 });
  const history = await projectHistory(ctx.view);
  const rows: unknown[][] = [["time (UTC)", "kind", "description", "asset", "change to the account", "transaction", "network"]];
  for (const h of history) {
    const deltas = h.delta.length ? h.delta : [{ unit: "lovelace", quantity: "0" }];
    for (const d of deltas) {
      const t = tokenOf(d.unit);
      rows.push([new Date(h.time).toISOString(), h.kind, describe(h, ctx.view), t.ticker === "₳" ? "ADA" : t.ticker, quantity(d.quantity, t.decimals).replace(/,/g, "").replace("−", "-"), h.hash, NETWORK[network as Network].label]);
    }
  }
  return new Response(csv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${project}-activity-${new Date().toISOString().slice(0, 10)}.csv"`,
      "x-content-type-options": "nosniff",
    },
  });
}
