// Every open project on a network as the directory and the Treasury home list it (W01, W02): read
// from the database in two queries, so the list stays quick with hundreds of projects. Balances
// come from the chain only for the few rows a page shows, each with a time limit.

import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import type { Network } from "@/lib/networks";
import { allProjects, loadProject, type ProjectRow } from "@/lib/server/accounts";
import { governOf } from "@/lib/server/govern";
import { switcherProjects } from "@/lib/server/home";

export type ProjectKind = "team" | "company" | "community" | "custom";

export type DirectoryEntry = {
  slug: string;
  name: string;
  logo: string | null;
  color: string | null;
  purpose: string;
  kind: ProjectKind;
  dao: boolean;
  /** The project's token, when it has one. */
  ticker: string | null;
  /** Campaigns or memberships have paid from it. */
  rewards: boolean;
  /** Confirmed transactions from its treasury. */
  activity: number;
  /** When its treasury last paid someone (ms). */
  lastPaid: number | null;
  openedAt: number;
  signers: number;
  role: string | null;
};

const KINDS: Record<string, ProjectKind> = { team: "team", company: "company", community: "community" };

export async function projectDirectory(network: Network, keyHash: string | null): Promise<DirectoryEntry[]> {
  const { db } = await getDb();
  const [rows, settled, mine] = await Promise.all([
    allProjects(network),
    db
      .select({ project: payments.project, kind: payments.kind, at: payments.confirmedAt })
      .from(payments)
      .where(and(eq(payments.network, network), eq(payments.state, "confirmed"))),
    keyHash ? switcherProjects(network, keyHash).catch(() => []) : Promise.resolve([]),
  ]);
  const roles = new Map(mine.map((p) => [p.slug, p.role]));
  const stats = new Map<string, { activity: number; lastPaid: number | null; rewards: boolean }>();
  for (const p of settled) {
    const s = stats.get(p.project) ?? { activity: 0, lastPaid: null, rewards: false };
    s.activity++;
    if (p.kind === "campaign" || p.kind === "membership") s.rewards = true;
    if (p.kind === "payment" && p.at) s.lastPaid = Math.max(s.lastPaid ?? 0, p.at.getTime());
    stats.set(p.project, s);
  }
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return rows
    .filter((r) => r.state === "open" && !r.archived)
    .map((r): DirectoryEntry => {
      const setup = (r.setup ?? {}) as { purpose?: string };
      const g = governOf(r);
      const root = (r.brandOf ? bySlug.get(r.brandOf) : null) ?? r;
      const people = (r.people ?? {}) as Record<string, { role?: string }>;
      const s = stats.get(r.slug);
      return {
        slug: r.slug,
        name: r.name,
        logo: root.logo ?? null,
        color: r.color,
        purpose: (setup.purpose || root.brand?.description || "").trim(),
        kind: KINDS[r.template] ?? "custom",
        dao: !!g.dao,
        ticker: g.token ? g.token.terms.ticker || "Token" : null,
        rewards: !!s?.rewards,
        activity: s?.activity ?? 0,
        lastPaid: s?.lastPaid ?? null,
        openedAt: (r.openedAt ?? r.createdAt).getTime(),
        signers: Object.values(people).filter((p) => p.role === "signer").length,
        role: roles.get(r.slug) ?? null,
      };
    });
}

/** Ada held by each of a few projects, or null where the chain didn't answer in time. */
export async function treasuryBalances(network: Network, slugs: string[], ms = 4_000): Promise<Map<string, string | null>> {
  const rows = new Map((await allProjects(network)).map((r) => [r.slug, r] as [string, ProjectRow]));
  const out = new Map<string, string | null>();
  await Promise.all(
    slugs.map(async (slug) => {
      const row = rows.get(slug);
      if (!row) return out.set(slug, null);
      const read = loadProject(row).then((r) => r.view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0");
      const late = new Promise<null>((done) => setTimeout(() => done(null), ms));
      out.set(slug, await Promise.race([read.catch(() => null), late]));
    }),
  );
  return out;
}
