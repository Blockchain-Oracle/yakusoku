"use server";
import { randomUUID, randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { payAgreements as people, requests, payCycles, payments } from "@/lib/db/schema";
import { dayMs, today } from "@/lib/pay-cycle";
import { NETWORK, type Network } from "@/lib/networks";
import { decodeAddress } from "@/lib/address";
import { actor } from "@/lib/server/work-requests";
import { roster, hash, invitationPath } from "@/lib/server/pay-agreements";
import { notify } from "@/lib/server/notifications";
import { offchainServer } from "@/lib/server/offchain";

async function check(network: Network, project: string, id: string, address: string) {
  const { view, user } = await actor(network, project);
  const row = (await roster(view, user.keyHash)).find((x) => x.row.id === id);
  if (!row || view.closed || row.row.stage !== "active" || !row.approved || !row.row.address || row.transfer)
    throw Error("Refresh your active agreement.");
  if (row.pending || row.timing.dates.length) throw Error("The current pay run is locked. Wait for payment confirmation.");
  const target = decodeAddress(address);
  if (!target?.keyPayment || target.networkId !== NETWORK[network].networkId || target.paymentHash === user.keyHash)
    throw Error("Enter a different payment wallet on this network.");
  if ([...view.members, ...view.overseers].some((x) => x.key === target.paymentHash))
    throw Error("Choose a wallet separate from this team’s approvers.");
  const { db } = await getDb();
  const [other] = await db
    .select({ id: people.id })
    .from(people)
    .where(
      and(
        eq(people.network, network),
        eq(people.project, project),
        eq(people.payee, target.paymentHash),
        inArray(people.stage, ["accepted", "pending", "active", "invited"]),
      ),
    );
  if (other) throw Error("That wallet already has an agreement or an invitation with this team.");
  const message = [
    "Yakusoku · Request payout wallet change · " + network,
    project,
    id + " · version " + row.row.revision,
    "From " + row.row.address,
    "To " + address,
  ].join("\n");
  return { message, view, user, old: row.row, key: target.paymentHash };
}
const failed = (e: unknown) => ({
  ok: false as const,
  error: e instanceof Error && e.message.length < 140 ? e.message : "Couldn’t confirm the request. Refresh My pay.",
});
export async function openChange(n: Network, p: string, id: string, address: string) {
  try {
    return { ok: true as const, message: (await check(n, p, id, address)).message };
  } catch (e) {
    return failed(e);
  }
}
export async function authorizeChange(
  n: Network,
  p: string,
  id: string,
  address: string,
  proof: { key: string; signature: string },
) {
  try {
    const { message, view, user, old, key } = await check(n, p, id, address);
    if (
      ![proof?.key, proof?.signature].every((s) => typeof s === "string" && /^[0-9a-f]{2,4096}$/i.test(s)) ||
      !(await (await offchainServer()).verifySignIn(message, proof, user.address))
    )
      throw Error("Sign with your current payout wallet.");
    const { db } = await getDb();
    const next = await db.transaction(async (tx) => {
      const [held] = await tx
        .update(people)
        .set({ revision: old.revision + 1 })
        .where(and(eq(people.id, id), eq(people.stage, "active"), eq(people.revision, old.revision)))
        .returning();
      if (!held) throw Error("Refresh your agreement before signing.");
      const runs = await tx
        .select({ date: payCycles.due, state: payments.state })
        .from(payCycles)
        .innerJoin(payments, eq(payCycles.payment, payments.id))
        .where(eq(payCycles.agreement, id));
      if (runs.some((r) => !["confirmed", "stale", "expired", "failed", "discarded"].includes(r.state)))
        throw Error("Payment already in progress.");
      const last = runs
        .filter((r) => r.state === "confirmed")
        .map((r) => r.date)
        .sort()
        .at(-1);
      const start = last ? today(Date.parse(last) + dayMs) : old.terms.start;
      if (old.terms.end && old.terms.end < start) throw Error("This agreement ended.");
      const now = new Date(),
        newId = randomUUID();
      const [request] = await tx
        .insert(requests)
        .values({
          id: newId,
          kind: "wallet-change",
          network: n,
          project: p,
          subject: id,
          payload: { message, proof, address },
          owner: user.keyHash,
          fingerprint: hash(message),
        })
        .onConflictDoNothing()
        .returning();
      if (!request) throw Error("This agreement already has an open request.");
      const [r] = await tx
        .insert(people)
        .values({
          id: newId,
          network: n,
          project: p,
          terms: { ...old.terms, start, ...(last ? { first: "Calculated" as const, custom: "" } : {}) },
          author: old.author,
          lead: old.lead,
          stage: "invited",
          invite: randomBytes(32).toString("base64url"),
          address,
          payee: key,
          sentAt: now,
          expiresAt: new Date(+now + 7 * dayMs),
        })
        .returning();
      return r;
    });
    await notify({
      network: n,
      project: p,
      kind: "payee",
      item: next.id,
      recipientKey: key,
      title: "Confirm your payout address for " + view.name,
      href: invitationPath(next),
    });
    return { ok: true as const };
  } catch (e) {
    return failed(e);
  }
}
export async function cancelTransfer(n: Network, p: string, id: string) {
  const { user } = await actor(n, p);
  const { db } = await getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(requests)
      .set({ phase: "declined" })
      .where(
        and(
          eq(requests.id, id),
          eq(requests.network, n),
          eq(requests.project, p),
          eq(requests.kind, "wallet-change"),
          eq(requests.owner, user.keyHash),
          eq(requests.phase, "sent"),
        ),
      )
      .returning();
    if (!row) throw Error("Request changed. Refresh My pay.");
    const [cancelled] = await tx
      .update(people)
      .set({ stage: "cancelled", invite: null })
      .where(and(eq(people.id, row.id), eq(people.stage, "invited")))
      .returning();
    if (!cancelled) throw Error("The wallet already signed. Ask the team to decline the change.");
  });
  revalidatePath("/" + n + "/explore/wallet/pay");
}
