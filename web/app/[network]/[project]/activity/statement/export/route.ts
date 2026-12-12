import { isNetwork } from "@/lib/networks";
import { period, statementCsv } from "@/lib/statement";
import { availability } from "@/lib/server/chain";
import { viewer } from "@/lib/server/auth";
import { belongsTo } from "@/lib/server/wallet-receipts";
import { documentOrigin } from "@/lib/server/document-origin";
import { projectRow } from "@/lib/server/accounts";
import { statement } from "@/lib/server/statement";
import { statementPdf } from "@/lib/server/statement-pdf";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
const fail = (message: string, status: number) => new Response(message, { status, headers });

export async function GET(request: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  const hidden = () => fail("Statement unavailable for this wallet.", 404);
  if (!isNetwork(network) || !availability(network).open) return hidden();
  const me = await viewer(request.headers);
  if (!me || me.network !== network || !belongsTo(network, me.keyHash, me.address))
    return fail("Sign in with a signer, overseer or bookkeeper wallet.", 401);
  const q = new URL(request.url).searchParams;
  const format = q.get("format") ?? "preview";
  if (
    format !== "preview" &&
    format !== "pdf" &&
    format !== "journal" &&
    format !== "xero" &&
    format !== "quickbooks" &&
    format !== "koinly"
  )
    return fail("Choose a statement format.", 400);
  let range;
  try {
    range = period(q.get("from") ?? "", q.get("through") ?? "");
  } catch (e) {
    return fail((e as Error).message, 400);
  }
  try {
    const row = await projectRow(network, project);
    if (!row || row.state !== "open") return hidden();
    const s = await statement(row, me.keyHash, range);
    if (!s) return hidden();
    if (q.has("check") && q.get("check") !== s.fingerprint)
      return fail("The statement changed. Refresh and review the new balances before downloading.", 409);
    if (format === "preview") return Response.json(s, { headers });
    const origin = documentOrigin(request, network);
    const unit = q.get("unit") ?? "lovelace";
    const slug = project.startsWith("yakusoku-") ? project : "yakusoku-" + project;
    const name = [
      slug,
      network,
      range.from,
      range.through,
      format === "pdf" ? "statement" : format,
      ...(format === "xero" || format === "quickbooks" ? [unit === "lovelace" ? "ada" : unit.slice(0, 8) + "-" + unit.slice(56)] : []),
    ]
      .join("-")
      .replace(/[^a-z0-9-]/gi, "_");
    let data;
    if (format === "pdf") data = new Uint8Array(await statementPdf(s, origin));
    else {
      try {
        data = statementCsv(s, format, origin, unit);
      } catch (e) {
        return fail((e as Error).message, 422);
      }
    }
    return new Response(data, {
      headers: {
        ...headers,
        "Content-Type": format === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="' + name + (format === "pdf" ? ".pdf" : ".csv") + '"',
      },
    });
  } catch (e) {
    console.warn("Statement verification failed", network, project, e instanceof Error ? e.name : "unknown");
    return fail("We couldn’t reconcile this period with the network. No file was issued. Please try again.", 503);
  }
}
