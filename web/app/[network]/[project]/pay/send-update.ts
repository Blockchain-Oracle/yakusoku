"use server";
import { and, eq } from "drizzle-orm";
import type { Network } from "@/lib/networks";
import { actor, findWork } from "@/lib/server/work-requests";
import { decodeAddress } from "@/lib/address";
import { getPayment } from "@/lib/server/payments";
import { getDb } from "@/lib/db";
import { profiles } from "@/lib/db/schema";
import { emailBody, sendEmail } from "@/lib/server/email";
import type { GrantPlan, Invoice } from "@/lib/business";

// Resolve the destination and private link from the authenticated project.
// Neither an email address nor a message is accepted from the browser.
export async function sendUpdate(n: Network, p: string, kind: "invoice" | "grant" | "receipt" | "review", id: string) {
  try {
    const { view, role, user } = await actor(n, p);
    const base = "/" + n + "/" + p + "/pay/";
    let owner: string, title: string, href: string, version: string;
    if (kind === "receipt" || kind === "review") {
      const item = await getPayment(n, id);
      if (!item || item.kind !== "payment" || item.project !== p) throw Error();
      const review = kind === "review";
      if (review) {
        if (
          item.state !== "collecting" ||
          !(item.signers as string[]).includes(user.keyHash) ||
          (item.signed as string[]).includes(user.keyHash) ||
          item.validUntil <= Date.now()
        )
          throw Error();
      } else {
        if (
          item.state !== "confirmed" ||
          !(item.payouts as { address: string }[]).some((line) => decodeAddress(line.address)?.paymentHash === user.keyHash)
        )
          throw Error();
      }
      owner = user.keyHash;
      href = "/" + n + "/sign/" + item.id;
      title = (review ? "Review payment " : "Payment receipt ") + item.number + " · " + view.name;
      version = item.txHash + "-" + owner;
    } else if (kind === "invoice") {
      const row = await findWork(n, p, id);
      if (row.kind !== "invoice") throw Error();
      owner = row.owner;
      title = "Invoice " + (row.payload as Invoice).reference + " · " + view.name;
      href = base + "invoices?id=" + row.id;
      version = String(row.revision);
    } else if (kind === "grant") {
      const grant = await getPayment(n, id);
      if (!grant || grant.kind !== "grant" || grant.state !== "confirmed" || grant.project !== p) throw Error();
      const plan = grant.detail as GrantPlan;
      owner = plan.owner;
      title = plan.title + " · " + view.name;
      href = base + "milestones?id=" + grant.id;
      version = grant.txHash;
    } else throw Error();
    if (role !== "signer" && owner !== user.keyHash) throw Error();
    const { db } = await getDb();
    const [profile] = await db
      .select({ email: profiles.notifyEmail })
      .from(profiles)
      .where(and(eq(profiles.keyHash, owner), eq(profiles.network, n)));
    if (!profile?.email)
      return {
        sent: false,
        reason:
          owner === user.keyHash
            ? "Add an email for notifications in Settings."
            : "The payee hasn’t saved a notification email in Settings.",
      };
    const msg = emailBody({
      heading: title,
      lines: [
        kind === "receipt"
          ? "Open the confirmed payment for your receipt and payslip."
          : kind === "review"
            ? "Review this request in Yakusoku. Sign with your invited wallet or decline with a reason."
            : kind === "invoice"
              ? "Open your private invoice for the PDF and payment status."
              : "Review this grant’s delivery, approvals and payment history.",
      ],
      action: {
        label:
          kind === "receipt"
            ? "Open receipt"
            : kind === "review"
              ? "Review payment"
              : kind === "invoice"
                ? "Open invoice"
                : "View grant",
        href,
      },
      footer:
        kind === "review"
          ? "Sign in to Yakusoku with the wallet asked to approve this payment."
          : "Use your payee wallet to sign in. Manage your email in Settings.",
    });
    const result = await sendEmail({ to: profile.email, subject: title, ...msg, key: ["business", n, kind, id, version].join("/") });
    return result.sent ? { sent: true } : { sent: false, reason: result.reason };
  } catch {
    return { sent: false, reason: "Open this request with its payee or a project signer wallet." };
  }
}
