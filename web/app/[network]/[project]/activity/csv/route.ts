import { describe } from "@/components/app/account/activity-list";
import { csv, quantity, tokenOf } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { projectContext, projectHistoryRead } from "@/lib/server/project";

/** The account's transactions as CSV, one row per asset moved; cells guarded against formulas (SEC-04). */
export async function GET(_: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return new Response("Not found", { status: 404 });
  const read = await projectHistoryRead(ctx.view);
  if (read.failed) return new Response("The history couldn't be read from the network just now, so nothing was exported. Try again in a moment.", { status: 503 });
  const history = read.items;
  const rows: unknown[][] = [["time (UTC)", "kind", "description", "asset", "change to the account", "of which network fee", "transaction", "network"]];
  for (const h of history) {
    const deltas = h.delta.length ? h.delta : [{ unit: "lovelace", quantity: "0" }];
    for (const d of deltas) {
      const t = tokenOf(d.unit);
      rows.push([new Date(h.time).toISOString(), h.kind, describe(h, ctx.view), t.ticker === "₳" ? "ADA" : t.ticker, quantity(d.quantity, t.decimals).replace(/,/g, "").replace("−", "-"), d.unit === "lovelace" && h.fee ? "-" + quantity(h.fee, 6).replace(/,/g, "") : "", h.hash, NETWORK[network as Network].label]);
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
