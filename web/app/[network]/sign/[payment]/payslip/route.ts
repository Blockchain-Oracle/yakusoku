import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import { isNetwork, NETWORK } from "@/lib/networks";
import { payslipsFor, receiptMatchesSlip } from "@/lib/payslip";
import { loadProject, projectRow, roleOf } from "@/lib/server/accounts";
import { viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { governOf } from "@/lib/server/govern";
import { getPayment, paymentView } from "@/lib/server/payments";
import { payslipPdf } from "@/lib/server/payslip-pdf";
import { belongsTo, type AssetLabels } from "@/lib/server/wallet-receipts";
import { inspectWalletReceipt } from "@/lib/server/wallet-report";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const hidden = () => new Response("Payslip unavailable for this wallet.", { status: 404, headers });

export async function GET(request: Request, { params }: { params: Promise<{ network: string; payment: string }> }) {
  const { network, payment } = await params;
  const indices = new URL(request.url).searchParams.getAll("output");
  if (
    !isNetwork(network) ||
    !availability(network).open ||
    !/^[0-9a-f]{12}$/.test(payment) ||
    indices.length !== 1 ||
    !/^(0|[1-9]\d{0,4})$/.test(indices[0])
  )
    return hidden();
  const me = await viewer(request.headers);
  if (!me || me.network !== network || !belongsTo(network, me.keyHash, me.address))
    return new Response("Sign in to the wallet that received or manages this payment.", { status: 401, headers });
  try {
    const row = await getPayment(network, payment);
    if (!row || row.state !== "confirmed" || row.kind !== "payment") return hidden();
    const project = await projectRow(network, row.project);
    if (!project) return hidden();
    // Recheck authority at download time. A past signing role or a watched wallet is insufficient.
    const { view } = await loadProject(project, { fresh: true });
    const account = view.addresses.wallet;
    const p = paymentView(row);
    const line = payslipsFor(network, p, account, me.keyHash, roleOf(view, me.keyHash) === "signer").find(
      (s) => s.index === Number(indices[0]),
    );
    if (!line || !account) return hidden();

    const labels: AssetLabels = new Map();
    const stable = NETWORK[network].stable;
    if (stable) labels.set(stable.unit, stable);
    // Without a matching confirmed issuance, show the token in base units only.
    if (line.unit !== "lovelace" && !labels.has(line.unit)) {
      const { db } = await getDb();
      const launches = await db
        .select({ detail: payments.detail })
        .from(payments)
        .where(
          and(
            eq(payments.network, network),
            eq(payments.project, row.project),
            eq(payments.kind, "launch"),
            eq(payments.state, "confirmed"),
          ),
        );
      const remember = (token: { ticker?: string; decimals: number }) => {
        if (
          token.ticker &&
          /^[A-Za-z0-9._-]{1,24}$/.test(token.ticker) &&
          !/^(?:t?ada|lovelace)$/i.test(token.ticker) &&
          Number.isInteger(token.decimals) &&
          token.decimals >= 0 &&
          token.decimals <= 18
        )
          labels.set(line.unit, { ticker: token.ticker, decimals: token.decimals });
      };
      // Early confirmed mints recorded the precision with the project's token setup.
      const legacy = governOf(project).token;
      if (launches.length && legacy?.unit === line.unit) remember(legacy.terms);
      for (const launch of launches) {
        const { ticker, issuance } = launch.detail as { ticker?: string; issuance?: { unit: string; decimals: number } };
        if (issuance?.unit === line.unit) remember({ ticker, decimals: issuance.decimals });
      }
    }
    // Re-read the confirmed transaction, its project input and this recipient's exact output.
    const [receipt] = await inspectWalletReceipt(
      network,
      line.key,
      {
        project: view.slug,
        kind: "Payment",
        hash: p.txHash,
        lines: [line],
      },
      labels,
      account,
    );
    if (!receipt || !receiptMatchesSlip(receipt, line)) throw new Error("Output mismatch.");
    const pdf = await payslipPdf(network, p.number, account, receipt);
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="yakusoku-${network}-payment-${p.number}-output-${line.index}.pdf"`,
      },
    });
  } catch {
    return new Response("Couldn’t verify and prepare this payslip. Return to the payment and try again.", {
      status: 503,
      headers,
    });
  }
}
