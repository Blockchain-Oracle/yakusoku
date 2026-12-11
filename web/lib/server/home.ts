// What Home and the project switcher list (ACC-19, NOTE-01): every account a key belongs to, its
// role, and what needs that key now (payments waiting for its signature).

import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { payments, projects } from "../db/schema";
import type { Network } from "../networks";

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

export type NeedsYou = { id: string; project: string; projectName: string; number: number; reason: string; payouts: { label: string; unit: string; amount: string }[]; signed: number; needed: number; validUntil: number; state: string };

export async function needsYou(network: Network, keyHash: string): Promise<NeedsYou[]> {
  const { db } = await getDb();
  const open = await db.select().from(payments).where(and(eq(payments.network, network), inArray(payments.state, ["collecting", "ready"])));
  const mine = open.filter((p) => (p.signers as string[]).includes(keyHash) && !(p.signed as string[]).includes(keyHash));
  if (!mine.length) return [];
  const names = new Map((await db.select({ slug: projects.slug, name: projects.name }).from(projects).where(eq(projects.network, network))).map((r) => [r.slug, r.name]));
  return mine.map((p) => ({
    id: p.id,
    project: p.project,
    projectName: names.get(p.project) ?? p.project,
    number: p.number,
    reason: p.reason,
    payouts: p.payouts as NeedsYou["payouts"],
    signed: (p.signed as string[]).length,
    needed: (p.signers as string[]).length,
    validUntil: p.validUntil,
    state: p.state,
  }));
}
