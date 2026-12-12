// What every tab of a project needs, read once per request: the row, the account as the chain has
// it, who is looking and their role, and the open payments. The layout and the page share it.

import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "../db";
import { payments } from "../db/schema";
import { isNetwork, type Network } from "../networks";
import type { Slot } from "@/components/yk/promise-row";
import { day } from "../format";
import { decodeAddress } from "../address";
import { loadProject, projectRow, roleOf, type AccountView, type ProjectRow } from "./accounts";
import { viewer, type Viewer } from "./auth";
import { availability } from "./chain";
import { accountHistory, type HistoryItem } from "./history";
import { log } from "./log";
import { placeOfKind } from "../account-tabs";

export type Role = "signer" | "overseer" | "payee" | "holder" | null;

export type ProjectContext =
  | { kind: "missing" }
  | { kind: "opening"; row: ProjectRow; viewer: Viewer | null; role: Role }
  | { kind: "error"; row: ProjectRow; viewer: Viewer | null; role: Role; message: string }
  | { kind: "open"; row: ProjectRow; view: AccountView; viewer: Viewer | null; role: Role; openPayments: number; needsMe: number; needsByPlace: Partial<Record<string, number>> };

export const projectContext = cache(async (networkParam: string, slug: string): Promise<ProjectContext> => {
  if (!isNetwork(networkParam) || !availability(networkParam).open) return { kind: "missing" };
  const network = networkParam as Network;
  const row = await projectRow(network, slug);
  if (!row || row.state === "abandoned") return { kind: "missing" };
  const user = await viewer();
  const v = user?.network === network ? user : null;
  const people = (row.people ?? {}) as Record<string, { role: string }>;
  const role: Role = v ? ((people[v.keyHash]?.role as Role) ?? (((row.keys as string[]) ?? []).includes(v.keyHash) ? "payee" : null)) : null;
  if (row.state === "opening") return { kind: "opening", row, viewer: v, role };
  try {
    const { view } = await loadProject(row);
    const { db } = await getDb();
    const open = await db
      .select({ kind: payments.kind, detail: payments.detail, signers: payments.signers, signed: payments.signed, state: payments.state, validUntil: payments.validUntil })
      .from(payments)
      // Waiting means it can still be signed or sent: stale and expired ones need building again.
      .where(and(eq(payments.network, network), eq(payments.project, slug), inArray(payments.state, ["collecting", "ready", "sending"])));
    // A window that has closed counts as closed here too, before the page's refresh marks it expired.
    const now = Date.now();
    const mine = v ? open.filter((p) => p.state === "collecting" && p.validUntil > now && (p.signers as string[]).includes(v.keyHash) && !(p.signed as string[]).includes(v.keyHash)) : [];
    const needsMe = mine.length;
    // Each place also counts what waits on you there (Pay keeps the whole count).
    const needsByPlace: Partial<Record<string, number>> = {};
    for (const p of mine) {
      const place = placeOfKind(p.kind, p.detail);
      needsByPlace[place] = (needsByPlace[place] ?? 0) + 1;
    }
    // On an open account the chain says who is who. On the holders' vote there is no payee list: the
    // people it named as payees, and its token's first holders (listed by the token change), are its holders.
    const firstHolders = ((row.setup ?? {}) as { govern?: { token?: { holders?: { address: string }[] } } }).govern?.token?.holders ?? [];
    const named = (key: string) => people[key]?.role === "payee" || firstHolders.some((h) => decodeAddress(h.address)?.paymentHash === key);
    const chainRole = v ? (roleOf(view, v.keyHash) ?? (view.mode === "community" && named(v.keyHash) ? "holder" : null)) : null;
    return { kind: "open", row, view, viewer: v, role: chainRole, openPayments: open.filter((p) => p.state !== "collecting" || p.validUntil > now).length, needsMe, needsByPlace };
  } catch (e) {
    return { kind: "error", row, viewer: v, role, message: e instanceof Error ? e.message : String(e) };
  }
});

/**
 * The account's history from the chain, saying whether the read failed: on a page that proves or
 * exports something, a failed read must never pass for an empty history.
 */
export const projectHistoryRead = cache(
  async (view: AccountView): Promise<{ items: HistoryItem[]; failed: boolean }> =>
    accountHistory(view).then(
      (items) => ({ items, failed: false }),
      (e: unknown) => {
        log.warn(`[history] ${view.slug}: ${e instanceof Error ? e.message : String(e)}`);
        return { items: [], failed: true };
      },
    ),
);

/** The same for pages that use it only as background (a chart, a badge, a count): empty when unread. */
export const projectHistory = cache(async (view: AccountView): Promise<HistoryItem[]> => (await projectHistoryRead(view)).items);

/** Refusals the app caught before signing, by day, with the rule kind each broke. */
export async function refusalsOf(network: Network, slug: string): Promise<{ at: number; label: string; message: string }[]> {
  const { db } = await getDb();
  const rows = await db
    .select({ createdAt: payments.createdAt, error: payments.error })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, slug), eq(payments.state, "refused")));
  return rows.map((r) => {
    let parsed: { label?: string; message?: string } = {};
    try {
      parsed = JSON.parse(r.error ?? "{}");
    } catch {}
    return { at: r.createdAt.getTime(), label: parsed.label ?? "refused", message: parsed.message ?? "" };
  });
}

const KIND_OF_LABEL: Record<string, string> = {
  "over the period's cap": "cap",
  "not a payee": "payees",
  "needs a higher approval tier": "tier",
  "over a payee's total": "total",
  "not enough signers": "signers",
  "after the end date": "end",
  "fee over the cap": "fee",
};

/**
 * One slot per day since the account opened (the last 90): payments the chain checked that day,
 * and refusals caught before signing, against this rule kind.
 */
export function slotsFor(kind: string, opened: number, history: HistoryItem[], refusals: { at: number; label: string }[], now = Date.now()): Slot[] {
  const DAY = 86_400_000;
  // Always the last 90 days, so a bar is the same length on every account; days before it opened
  // stay empty.
  const end = Math.floor(now / DAY);
  const start = end - 89;
  const first = Math.floor(opened / DAY);
  const out: Slot[] = [];
  for (let d = start; d <= end; d++) {
    if (d < first) {
      out.push({ day: new Date(d * DAY).toISOString(), status: "before", value: `${day(d * DAY)} · before it opened` });
      continue;
    }
    const paid = history.filter((h) => h.kind === "payment" && Math.floor(h.time / DAY) === d).length;
    const refused = refusals.filter((r) => Math.floor(r.at / DAY) === d && KIND_OF_LABEL[r.label] === kind);
    const iso = new Date(d * DAY).toISOString();
    if (refused.length)
      out.push({ day: iso, status: "error", value: `Refused ${refused.length === 1 ? "an attempt" : `${refused.length} attempts`} · ${refused[0]!.label}${paid ? ` · ${paid} kept` : ""}` });
    else if (paid) out.push({ day: iso, status: "success", value: `Kept · ${paid} ${paid === 1 ? "payment" : "payments"} checked` });
    else out.push({ day: iso, status: "empty", value: `${day(d * DAY)} · no payments` });
  }
  return out;
}

const lastRefresh = new Map<string, number>();
/**
 * Moves open payments on (landed, stale, expired) at most every few seconds per account, so a page
 * refreshed on every block doesn't spend the provider's request budget.
 */
export async function freshPayments(network: Network, slug: string) {
  const key = `${network}:${slug}`;
  const every = network === "devnet" ? 2_000 : 15_000;
  if (Date.now() - (lastRefresh.get(key) ?? 0) < every) return;
  lastRefresh.set(key, Date.now());
  const [{ refreshOpenPayments }, { backfillCardNumbers }] = await Promise.all([import("./payments"), import("./cards")]);
  await Promise.all([refreshOpenPayments(network, slug).catch(() => undefined), backfillCardNumbers()]);
}
