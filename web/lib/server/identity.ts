import "server-only";
import { eq, and, or } from "drizzle-orm";
import type { ProjectRow } from "./accounts";
import { projects } from "@/lib/db/schema";
import { getDb } from "@/lib/db";

export async function identity(row: ProjectRow) {
  const root = row.brandOf ?? row.slug;
  const { db } = await getDb();
  const group = await db
    .select({ slug: projects.slug, name: projects.name, label: projects.accountLabel, logo: projects.logo, brand: projects.brand })
    .from(projects)
    .where(
      and(eq(projects.network, row.network), eq(projects.state, "open"), or(eq(projects.brandOf, root), eq(projects.slug, root))),
    )
    .orderBy(projects.name);
  const origin = group.find((r) => r.slug === root);
  return {
    root,
    name: origin?.brand?.name ?? origin?.name ?? row.name,
    logo: origin?.logo,
    description: origin?.brand?.description ?? "",
    links: origin?.brand?.links ?? {},
    group: group.map(({ slug, name, label }) => ({ slug, name, label })),
  };
}
