// The bell (NOTE-01): one row per person per event, keyed by the payment key that should see it, so
// a signer sees it on any device once they sign in with that wallet. Email sends arrive in S05.

import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { notifications } from "../db/schema";
import type { Network } from "../networks";
import { clean } from "../format";
import { publishApp } from "./app-events";

export async function notify(n: {
  network: Network;
  recipientKey: string;
  kind: string;
  project?: string;
  item?: string;
  title: string;
  body?: string;
  href?: string;
}) {
  const { db } = await getDb();
  const inserted = await db
    .insert(notifications)
    .values({ ...n, title: clean(n.title, 160), body: n.body ? clean(n.body, 280) : null })
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  if (inserted.length) await publishApp({ kind: "notification", network: n.network, recipient: n.recipientKey });
}

export async function bell(network: Network, keyHash: string, limit = 30) {
  const { db } = await getDb();
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.network, network), eq(notifications.recipientKey, keyHash)))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    network: r.network,
    kind: r.kind,
    title: r.title,
    body: r.body,
    href: r.href,
    createdAt: r.createdAt.toISOString(),
    read: r.readAt !== null,
  }));
}

export async function markRead(network: Network, keyHash: string, id?: number) {
  const { db } = await getDb();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.network, network),
        eq(notifications.recipientKey, keyHash),
        id !== undefined ? eq(notifications.id, id) : isNull(notifications.readAt),
      ),
    );
}
