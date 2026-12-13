import { isNetwork } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { documentOrigin } from "@/lib/server/document-origin";
import { paymentRecord } from "@/lib/server/payment-record";
import { receiptPdf } from "@/lib/server/receipt-pdf";
import { belongsTo } from "@/lib/server/wallet-receipts";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

const hidden = () => new Response("Receipt unavailable for this wallet.", { status: 404, headers });

export async function GET(request: Request, { params }: { params: Promise<{ network: string; payment: string }> }) {
  const { network, payment } = await params;
  if (!isNetwork(network) || !availability(network).open || !/^(?:[a-f0-9]{12}|preprod-[a-f0-9]{24})$/.test(payment)) return hidden();
  const me = await viewer(request.headers);
  if (!me || me.network !== network || !belongsTo(network, me.keyHash, me.address))
    return new Response("Sign in with a current project signer wallet.", { status: 401, headers });
  try {
    const record = await paymentRecord(network, payment, me.keyHash);
    if (!record) return hidden();
    const pdf = await receiptPdf(record, documentOrigin(request, network));
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="yakusoku-${network}-payment-${record.number}-receipt.pdf"`,
      },
    });
  } catch {
    return new Response("Couldn’t verify and prepare this receipt. Return to the payment and try again.", { status: 503, headers });
  }
}
