import { csv } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { checksOf } from "@/lib/server/checks";
import { projectContext, projectHistory } from "@/lib/server/project";

/** Every check as CSV (PROOF-01); cells guarded against spreadsheet formulas (SEC-04). */
export async function GET(_: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open") return new Response("Not found", { status: 404 });
  const lines = await checksOf(network as Network, ctx.view, await projectHistory(ctx.view));
  const rows = [
    ["time (UTC)", "kind", "what", "amount", "result", "rules checked", "transaction", "network"],
    ...lines.map((l) => [new Date(l.at).toISOString(), l.kind, l.text, l.amount, l.result, l.rules, l.hash ?? "", NETWORK[network as Network].label]),
  ];
  return new Response(csv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${project}-proof-${new Date().toISOString().slice(0, 10)}.csv"`,
      "x-content-type-options": "nosniff",
    },
  });
}
