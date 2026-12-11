// What Home and the project switcher list (ACC-19, NOTE-01): every account a key belongs to, its
// role, and what needs that key now (payments waiting for its signature).

import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { payments, projects } from "../db/schema";
import type { Network } from "../networks";
import { loadProject, projectRow } from "./accounts";

export type MyProject = { slug: string; name: string; color: string | null; role: "signer" | "overseer" | "payee" | null; state: string; template: string; purpose: string };

export async function switcherProjects(network: Network, keyHash: string | null): Promise<MyProject[]> {
  const { db } = await getDb();
  const rows = await db.select().from(projects).where(and(eq(projects.network, network), inArray(projects.state, ["open", "opening"])));
  return rows
    .map((r) => {
      const people = (r.people ?? {}) as Record<string, { role: string }>;
      const setup = (r.setup ?? {}) as { payees?: { address: string }[]; purpose?: string; addresses?: Record<string, string> };
      let role: MyProject["role"] = null;
      if (keyHash && people[keyHash]?.role === "signer") role = "signer";
      else if (keyHash && people[keyHash]?.role === "overseer") role = "overseer";
      else if (keyHash && ((r.keys as string[]) ?? []).includes(keyHash)) role = "payee";
      return { slug: r.slug, name: r.name, color: r.color, role, state: r.state, template: r.template, purpose: setup.purpose ?? "" };
    })
    .filter((p) => p.state === "open" || p.role);
}

export type NeedsYou = {
  id: string;
  project: string;
  projectName: string;
  projectColor: string | null;
  number: number;
  /** payment, vesting, change, card-wallet…: the sentence says what signing does. */
  kind: string;
  reason: string;
  payouts: { label: string; unit: string; amount: string }[];
  signed: number;
  needed: number;
  validUntil: number;
  state: string;
  /** Who has signed already, for their identicons and names. */
  signedBy: { label: string; seed: string }[];
  /** Per capped unit: the cap and what is left of it once this payment lands. */
  caps: { unit: string; cap: string; leftAfter: string }[];
};

export async function needsYou(network: Network, keyHash: string): Promise<NeedsYou[]> {
  const { db } = await getDb();
  const open = await db.select().from(payments).where(and(eq(payments.network, network), inArray(payments.state, ["collecting", "ready"])));
  const mine = open.filter((p) => (p.signers as string[]).includes(keyHash) && !(p.signed as string[]).includes(keyHash));
  if (!mine.length) return [];
  const rows = new Map((await db.select({ slug: projects.slug, name: projects.name, color: projects.color }).from(projects).where(eq(projects.network, network))).map((r) => [r.slug, r]));
  const views = new Map<string, Awaited<ReturnType<typeof loadProject>>["view"] | null>();
  await Promise.all(
    [...new Set(mine.map((p) => p.project))].map(async (slug) => {
      const row = await projectRow(network, slug).catch(() => null);
      views.set(slug, row ? await loadProject(row).then((r) => r.view).catch(() => null) : null);
    }),
  );
  return mine.map((p) => {
    const view = views.get(p.project) ?? null;
    const people = new Map((view?.members ?? []).concat(view?.overseers ?? []).map((m) => [m.key, m]));
    const outs = p.payouts as NeedsYou["payouts"];
    const caps = (view?.limits ?? [])
      .filter((l) => l.cap !== null && outs.some((o) => o.unit === l.unit))
      .map((l) => {
        // The payment's own network fee counts against the ada limit, as the chain's rule counts it.
        const amount = outs.filter((o) => o.unit === l.unit).reduce((a, o) => a + BigInt(o.amount), 0n) + (l.unit === "lovelace" ? BigInt(p.fee) : 0n);
        const left = BigInt(l.cap!) - BigInt(l.spent) - amount;
        return { unit: l.unit, cap: l.cap!, leftAfter: (left > 0n ? left : 0n).toString() };
      });
    return {
    id: p.id,
    project: p.project,
    projectName: rows.get(p.project)?.name ?? p.project,
    projectColor: rows.get(p.project)?.color ?? null,
    number: p.number,
    kind: p.kind,
    reason: p.reason,
    payouts: p.payouts as NeedsYou["payouts"],
    signed: (p.signed as string[]).length,
    needed: (p.signers as string[]).length,
    validUntil: p.validUntil,
    state: p.state,
    signedBy: (p.signed as string[]).map((k) => ({ label: people.get(k)?.label ?? `${k.slice(0, 8)}…`, seed: people.get(k)?.address ?? k })),
    caps,
    };
  });
}

/** What a Home card shows of an account: its money, this period's spend against the cap, what waits. */
export type AccountCard = MyProject & {
  lovelace: string | null;
  spent: string | null;
  cap: string | null;
  resetsAt: number | null;
  threshold: number | null;
  members: number | null;
  paused: boolean;
  /** Payments waiting for this person's signature here. */
  toSign: number;
  /** Payments open here that wait on someone else (this person signed, or isn't asked). */
  waiting: number;
};

export async function accountCards(network: Network, mine: MyProject[], keyHash: string): Promise<AccountCard[]> {
  const { db } = await getDb();
  const open = await db
    .select({ project: payments.project, signers: payments.signers, signed: payments.signed })
    .from(payments)
    .where(and(eq(payments.network, network), inArray(payments.state, ["collecting", "ready"])));
  return Promise.all(
    mine.map(async (p): Promise<AccountCard> => {
      const here = open.filter((x) => x.project === p.slug);
      const toSign = here.filter((x) => (x.signers as string[]).includes(keyHash) && !(x.signed as string[]).includes(keyHash)).length;
      const waiting = here.length - toSign;
      const empty = { ...p, lovelace: null, spent: null, cap: null, resetsAt: null, threshold: null, members: null, paused: false, toSign, waiting };
      if (p.state !== "open") return empty;
      try {
        const row = await projectRow(network, p.slug);
        if (!row) return empty;
        const { view } = await loadProject(row);
        const limit = view.limits.find((l) => l.unit === "lovelace");
        return {
          ...p,
          lovelace: view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0",
          spent: limit?.spent ?? null,
          cap: limit?.cap ?? null,
          resetsAt: limit?.resetsAt ?? null,
          threshold: view.threshold,
          members: view.members.length,
          paused: view.paused,
          toSign,
          waiting,
        };
      } catch {
        // The chain didn't answer: the card still names the account and links to it.
        return empty;
      }
    }),
  );
}

/** The open account a visitor is shown: the one with the most payments landed, else the first open one. */
export async function liveExample(network: Network): Promise<string | null> {
  const { db } = await getDb();
  const open = await db.select({ slug: projects.slug }).from(projects).where(and(eq(projects.network, network), eq(projects.state, "open")));
  if (!open.length) return null;
  const paid = await db.select({ project: payments.project }).from(payments).where(and(eq(payments.network, network), eq(payments.state, "confirmed")));
  const count = new Map<string, number>();
  for (const p of paid) count.set(p.project, (count.get(p.project) ?? 0) + 1);
  return [...open].sort((a, b) => (count.get(b.slug) ?? 0) - (count.get(a.slug) ?? 0))[0]!.slug;
}
