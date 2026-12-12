// The bell (NOTE-01): one row per person per event, keyed by the payment key that should see it, so
// a signer sees it on any device once they sign in with that wallet. A person who saved an email in
// Settings also gets each new row by email (D-MAIL), sent after the row exists so the bell never waits.

import "server-only";
import {category} from "../preferences";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { notifications, profiles } from "../db/schema";
import type { Network } from "../networks";
import { clean } from "../format";
import { publishApp } from "./app-events";
import { emailBody, emailOn, sendEmail } from "./email";
import { log } from "./log";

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
  if (inserted.length) {
    await publishApp({ kind: "notification", network: n.network, recipient: n.recipientKey });
    if (emailOn()) void emailNotification(inserted[0]!.id, n).catch((e) => log.warn("notification email failed", e));
  }
}

async function emailNotification(id: number, n: Parameters<typeof notify>[0]) {
  const { db } = await getDb();
  const rows = await db
    .select({ email: profiles.notifyEmail, muted:profiles.mutedEmail })
    .from(profiles)
    .where(and(eq(profiles.network, n.network), eq(profiles.keyHash, n.recipientKey)));
  const to = [...new Set(rows.filter(r=>!r.muted.includes(category(n.kind))).map((r) => r.email).filter((e): e is string => Boolean(e)))];
  if (!to.length) return;
  const title = clean(n.title, 160);
  const { text, html } = emailBody({
    heading: title,
    lines: n.body ? [clean(n.body, 280)] : [],
    action: { label: "Open in Yakusoku", href: n.href ?? `/${n.network}/home` },
    footer: "You get these because you saved this address in Yakusoku's Settings. Clear it there to stop them.",
  });
  for (const addr of to) await sendEmail({ to: addr, subject: title, text, html, key: `note/${id}/${addr}` });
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
