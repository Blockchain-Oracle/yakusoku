"use server";
import { redirect } from "next/navigation";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projectAccess as access, requests } from "@/lib/db/schema";
import { appRoles, openAccess, accessFor, type Proposal } from "@/lib/server/access";
import { actor, findWork } from "@/lib/server/work-requests";
import { draftPayment, getPayment } from "@/lib/server/payments";
import { emailBody, sendEmail } from "@/lib/server/email";
import { notify } from "@/lib/server/notifications";
import type { PayerInput } from "@/lib/server/opening";
import { decodeAddress } from "@/lib/address";
import { cleanText, retryable } from "@/lib/business";
import { parseAmount } from "@/lib/format";
import { EMAIL } from "@/lib/profile";
import { NETWORK, type Network } from "@/lib/networks";

const route = (n: Network, p: string) => "/" + n + "/" + p + "/members";
const issue = "Your permissions or this request changed. Refresh to check its status.";
export async function membership(n: Network, p: string, form: FormData) {
  const { user, role, view } = await actor(n, p);
  const read = (k: string) => String(form.get(k) ?? "").trim();
  const { db } = await getDb();
  const action = read("action");
  let error = "";
  try {
    if (view.closed) throw Error(issue);
    if (action === "join") {
      const r = await openAccess(n, read("code"));
      if (!r || r.project !== p || r.keyHash !== user.keyHash) throw Error("Connect the invited wallet and use the latest link.");
      const [accepted] = await db
        .update(access)
        .set({ invite: null, joinedAt: new Date() })
        .where(and(eq(access.id, r.id), eq(access.invite, read("code")), isNull(access.endedAt)))
        .returning();
      if (!accepted) throw Error(issue);
    } else if (action === "remove" || action === "leave") {
      if (action === "remove" && role !== "signer") throw Error(issue);
      await db.transaction(async (tx) => {
        const [ended] = await tx
          .update(access)
          .set({ invite: null, endedAt: new Date() })
          .where(
            and(
              eq(access.id, read("id")),
              eq(access.project, p),
              eq(access.network, n),
              isNull(access.endedAt),
              action === "leave" ? eq(access.keyHash, user.keyHash) : undefined,
            ),
          )
          .returning();
        if (!ended) throw Error(issue);
        await tx
          .update(requests)
          .set({ phase: "declined", decision: "App access ended", decidedBy: user.keyHash })
          .where(
            and(
              eq(requests.network, n),
              eq(requests.project, p),
              eq(requests.kind, "proposal"),
              eq(requests.owner, ended.keyHash),
              eq(requests.phase, "sent"),
            ),
          );
      });
    } else if (action === "resend" && role === "signer") {
      const email = read("email");
      if (email && (!EMAIL.test(email) || email.length > 254)) throw Error("Check the email address.");
      const code = randomBytes(32).toString("base64url");
      const [r] = await db.update(access).set({invite:code,createdAt:new Date(),delivery:null})
        .where(and(eq(access.network,n),eq(access.project,p),eq(access.id,read("id")),isNull(access.joinedAt),isNull(access.endedAt)))
        .returning();
      if (!r) throw Error(issue);
      const href = "/" + n + "/join/member/" + code;
      const title = "Join " + view.name + " as a " + r.role;
      const revision = r.id + "-" + r.createdAt.getTime();
      if (email) {
        const body = emailBody({heading:title,lines:[r.label + ", use this new invitation with the invited wallet.",
          appRoles[r.role as keyof typeof appRoles] + ". This role grants no signing rights."],
          action:{href,label:"Review membership"},footer:"This link replaces the previous invitation and expires in seven days."});
        const sent = await sendEmail({to:email,subject:title,...body,key:"access/"+revision});
        await db.update(access).set({delivery:sent.sent?"Email accepted by Resend":"Email not sent · "+sent.reason})
          .where(and(eq(access.id,r.id),eq(access.invite,code)));
      }
      await notify({network:n,project:p,recipientKey:r.keyHash,kind:"membership-invite",item:revision,href,title});
    } else if (action === "invite" && role === "signer") {
      const address = decodeAddress(read("address")),
        email = read("email"),
        label = cleanText(read("name"), "a name", 48),
        accessRole = read("role");
      if (!address?.keyPayment || address.networkId !== NETWORK[n].networkId) throw Error("Enter a payment wallet on this network.");
      if (!Object.hasOwn(appRoles, accessRole) || (accessRole === "proposer" && view.mode === "community")) throw Error(issue);
      if ([...view.members, ...view.overseers].some((x) => x.key === address.paymentHash))
        throw Error("This wallet already has an on-chain role.");
      if (email && (!EMAIL.test(email) || email.length > 254)) throw Error("Check the email address.");
      const id = randomUUID(),
        code = randomBytes(32).toString("base64url");
      const [added] = await db
        .insert(access)
        .values({
          id,
          network: n,
          project: p,
          keyHash: address.paymentHash,
          label,
          role: accessRole,
          createdBy: user.keyHash,
          invite: code,
        })
        .onConflictDoNothing()
        .returning();
      if (!added) throw Error("This wallet has a membership or a pending invitation already.");
      const href = "/" + n + "/join/member/" + code;
      if (email) {
        const subject = "Join " + view.name + " as a " + accessRole;
        const body = emailBody({
          heading: subject,
          lines: [
            label + ", connect your invited wallet to accept.",
            appRoles[accessRole as keyof typeof appRoles] + ". This role grants no signing rights.",
          ],
          action: { href, label: "Review membership" },
          footer: "Only the invited wallet can accept. The link expires in seven days.",
        });
        const sent = await sendEmail({ to: email, subject, ...body, key: "access/" + id });
        await db
          .update(access)
          .set({ delivery: sent.sent ? "Email accepted by Resend" : "Email not sent · " + sent.reason })
          .where(eq(access.id, id));
      }
      await notify({
        network: n,
        project: p,
        recipientKey: address.paymentHash,
        kind: "membership-invite",
        item: id,
        href,
        title: "Join " + view.name + " as a " + accessRole,
      });
    } else if (action === "propose") {
      const member = await accessFor(n, p, user.keyHash);
      if (member?.role !== "proposer" || view.mode === "community" || view.paused) throw Error(issue);
      const to = view.payees.find((x) => x.address === read("to")),
        amount = parseAmount(read("amount"), 6);
      if (!to || to.key === user.keyHash || !amount || BigInt(amount) <= 0n || BigInt(amount) > 45000000000000000n)
        throw Error("Choose a different recipient and enter a positive amount.");
      const id = randomUUID();
      const payload: Proposal = {
        author: member.label,
        access: member.id,
        address: to.address,
        label: to.label,
        amount: String(amount),
        reason: cleanText(read("reason"), "a reason", 120),
      };
      await db
        .insert(requests)
        .values({
          network: n,
          project: p,
          id,
          kind: "proposal",
          subject: id,
          owner: user.keyHash,
          payload,
          fingerprint: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
        });
      await Promise.allSettled(
        view.members.map((x) =>
          notify({
            network: n,
            project: p,
            recipientKey: x.key,
            kind: "proposal",
            item: id,
            title: member.label + " proposed a payment to " + to.label,
            href: route(n, p) + "#" + id,
          }),
        ),
      );
    } else throw Error(issue);
  } catch (e) {
    error =
      e instanceof Error && e.message.length < 180 && !/query|select|insert|update |constraint|connection|https?:/i.test(e.message)
        ? e.message
        : issue;
  }
  redirect(route(n, p) + (error ? "?error=" + encodeURIComponent(error) : ""));
}
export async function decideProposal(n: Network, p: string, id: string, signers: string[], reason: string, payer?: PayerInput) {
  try {
    const { view, user, role } = await actor(n, p, payer);
    const r = await findWork(n, p, id);
    if (
      role !== "signer" ||
      r.kind !== "proposal" ||
      r.phase === "declined" ||
      r.owner === user.keyHash ||
      view.mode === "community" ||
      view.closed
    )
      throw Error(issue);
    const a = r.payload as Proposal;
    if (r.payment && !retryable((await getPayment(n, r.payment))?.state)) throw Error(issue);
    let href = route(n, p) + "#" + id;
    if (!payer) {
      const { db } = await getDb();
      const [changed] = await db
        .update(requests)
        .set({ phase: "declined", decision: cleanText(reason, "a reason", 140), revision: r.revision + 1, decidedBy: user.keyHash })
        .where(and(eq(requests.id, id), eq(requests.revision, r.revision)))
        .returning();
      if (!changed) throw Error(issue);
    } else {
      const agent=a.access.startsWith("agent/")?await (await import("@/lib/server/agents")).byAgent(a.access.slice(6)):null;
      const delegated=!!agent&&agent.network===n&&agent.project===p&&agent.keyHash===r.owner;
      const active = delegated?null:await accessFor(n, p, r.owner);
      const recipient = view.payees.find((x) => x.address === a.address);
      if (
        (!delegated && (active?.id !== a.access || active?.role !== "proposer")) ||
        !recipient ||
        signers.includes(recipient.key) ||
        signers.includes(r.owner)
      )
        throw Error(issue);
      const result = await draftPayment(
        n,
        p,
        user,
        { signers, reason: a.reason, payouts: [{ address: a.address, label: recipient.label, unit: "lovelace", amount: a.amount }] },
        payer,
        { id, revision: r.revision, proposal: true },
      );
      if (!result.ok) return { error: result.refusal.message };
      href = "/" + n + "/sign/" + result.payment.id;
    }
    await notify({
      network: n,
      project: p,
      recipientKey: r.owner,
      kind: "proposal-decision",
      item: id + "-" + r.revision,
      title: view.name + (payer ? " opened your proposal for signatures" : " declined your proposal"),
      href: route(n, p) + "#" + id,
    });
    return { href };
  } catch {
    return { error: issue };
  }
}
