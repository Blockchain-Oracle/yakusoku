// Invites (PPL-04): the account already names each signer and overseer by key; an invite is how
// they hear about it and join, by connecting the wallet with that key. When the signer gives an
// email and email is on (D-MAIL), the link goes out through Resend and the invite records whether
// it did; otherwise the signer shares the link themselves.

import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { invites, profiles, payments } from "../db/schema";
import type { Network } from "../networks";
import { loadProject, projectRow, roleOf } from "./accounts";
import { notify } from "./notifications";
import { emailBody, emailOn, sendEmail } from "./email";

export type InviteRow = typeof invites.$inferSelect;

/** Only confirmed records can appear in a public signature history. */
export async function approvalsByKey(network: Network, project: string) {
  const {db}=await getDb();
  const rows = await db.select({
    id:payments.id,number:payments.number,kind:payments.kind,signed:payments.signed,
    reason:payments.reason,confirmedAt:payments.confirmedAt,hash:payments.txHash
  }).from(payments).where(and(
    eq(payments.network,network),eq(payments.project,project),eq(payments.state,"confirmed")
  )).orderBy(desc(payments.confirmedAt));
  const records=new Map<string, typeof rows>();
  for (const row of rows) {
    for (const key of new Set(row.signed as string[])) {
      const items = records.get(key)??[];
      items.push(row);
      records.set(key,items);
    }
  }
  return records;
}

export async function invitesOf(network: Network, slug: string): Promise<InviteRow[]> {
  const { db } = await getDb();
  return db.select().from(invites).where(and(eq(invites.network, network), eq(invites.project, slug), isNull(invites.cancelledAt)));
}

/** Keys that have signed in to Yakusoku on this network: they've joined. */
export async function joinedKeys(network: Network, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const { db } = await getDb();
  const rows = await db.select({ k: profiles.keyHash }).from(profiles).where(and(eq(profiles.network, network), inArray(profiles.keyHash, keys)));
  return new Set(rows.map((r) => r.k));
}

export async function createInvite(network: Network, slug: string, by: string, keyHash: string, email: string | null): Promise<InviteRow> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { view } = await loadProject(row);
  if (roleOf(view, by) !== "signer") throw new Error("Only the account's signers invite people.");
  if(network === "preprod" && (await (await import("./practice")).practiceKeys([keyHash])).has(keyHash))
    throw new Error("The practice signer already signs with its owner. It cannot accept an invitation.");
  const role = roleOf(view, keyHash);
  if (role !== "signer" && role !== "overseer") throw new Error("Invites are for the account's signers and overseers.");
  const label = (view.members.find((m) => m.key === keyHash) ?? view.overseers.find((m) => m.key === keyHash))!.label;
  const { db } = await getDb();
  const open = (await invitesOf(network, slug)).find((i) => i.keyHash === keyHash && !i.acceptedAt);
  if (open) {
    const [u] = await db.update(invites).set({ email, sentAt: new Date() }).where(eq(invites.id, open.id)).returning();
    return emailInvite(u!, view.name);
  }
  const [i] = await db
    .insert(invites)
    .values({ id: randomBytes(9).toString("base64url"), network, project: slug, role, keyHash, label, email, createdBy: by, sentAt: new Date() })
    .returning();
  await notify({
    network,
    recipientKey: keyHash,
    kind: "invite",
    project: slug,
    item: i!.id,
    title: `You're ${role === "signer" ? "a signer" : "an overseer"} on ${view.name}`,
    href: `/${network}/join/${i!.id}`,
  });
  return emailInvite(i!, view.name);
}

/** Send the invite's email when it has one and email is on, and record what happened. */
async function emailInvite(i: InviteRow, accountName: string): Promise<InviteRow> {
  if (!i.email || !emailOn()) return i;
  const role = i.role === "signer" ? "a signer" : "an overseer";
  const { text, html } = emailBody({
    heading: `You're ${role} on ${accountName}`,
    lines: [
      `${accountName} named your wallet as one of its ${i.role === "signer" ? "signers" : "overseers"}.`,
      "Open the invite and connect that wallet to join. No money moves when you join.",
    ],
    action: { label: "Open the invite", href: `/${i.network}/join/${i.id}` },
    footer: `You got this because a signer on ${accountName} entered this address. If you weren't expecting it, ignore it: nothing happens unless you connect the wallet.`,
  });
  const r = await sendEmail({ to: i.email, subject: `You're ${role} on ${accountName}`, text, html, key: `invite/${i.id}/${i.sentAt?.getTime() ?? 0}` });
  const { db } = await getDb();
  const [u] = await db
    .update(invites)
    .set(r.sent ? { emailedAt: new Date(), emailError: null } : { emailedAt: null, emailError: r.reason })
    .where(eq(invites.id, i.id))
    .returning();
  return u!;
}

export async function cancelInvite(network: Network, id: string, by: string) {
  const { db } = await getDb();
  const [i] = await db.select().from(invites).where(and(eq(invites.id, id), eq(invites.network, network)));
  if (!i) throw new Error("No such invite.");
  const row = await projectRow(network, i.project);
  const { view } = await loadProject(row!);
  if (roleOf(view, by) !== "signer") throw new Error("Only the account's signers cancel invites.");
  await db.update(invites).set({ cancelledAt: new Date() }).where(eq(invites.id, id));
}

export async function getInvite(network: Network, id: string): Promise<InviteRow | null> {
  const { db } = await getDb();
  const [i] = await db.select().from(invites).where(and(eq(invites.id, id), eq(invites.network, network)));
  return i ?? null;
}

/** Whether a dead invite's person has a newer invite still open: its link was replaced, the invite stands. */
export async function wasReplaced(i: InviteRow): Promise<boolean> {
  const { db } = await getDb();
  const newer = await db
    .select({ id: invites.id })
    .from(invites)
    .where(and(eq(invites.network, i.network), eq(invites.project, i.project), eq(invites.keyHash, i.keyHash), gt(invites.createdAt, i.createdAt), isNull(invites.cancelledAt)))
    .limit(1);
  return newer.length > 0;
}

export async function acceptInvite(network: Network, id: string, keyHash: string): Promise<InviteRow> {
  const i = await getInvite(network, id);
  if (!i || i.cancelledAt) throw new Error("This invite was cancelled.");
  if (i.keyHash !== keyHash) throw new Error("This wallet isn't the one the invite names.");
  if (i.acceptedAt) return i;
  const { db } = await getDb();
  const [u] = await db.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, id)).returning();
  return u!;
}
