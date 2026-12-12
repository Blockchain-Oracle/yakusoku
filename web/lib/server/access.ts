import "server-only";
import { and, eq, isNull, isNotNull } from "drizzle-orm";
import { getDb } from "../db";
import { projectAccess as access } from "../db/schema";
import type { Network } from "../networks";

export const appRoles = {
  proposer: "Propose payments to approved recipients",
  bookkeeper: "Read and export statements",
  viewer: "Follow this treasury and its public activity",
} as const;
export async function accessFor(network: string, project: string, key?: string) {
  if (!key) return null;
  const { db } = await getDb();
  const [r] = await db
    .select()
    .from(access)
    .where(
      and(
        eq(access.network, network),
        eq(access.project, project),
        eq(access.keyHash, key),
        isNull(access.endedAt),
        isNotNull(access.joinedAt),
      ),
    );
  return r ?? null;
}
export async function directory(network: Network, project: string) {
  const { db } = await getDb();
  return db
    .select()
    .from(access)
    .where(and(eq(access.network, network), eq(access.project, project), isNull(access.endedAt)));
}
export async function openAccess(network: Network, code: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const { db } = await getDb();
  const [r] = await db
    .select()
    .from(access)
    .where(and(eq(access.network, network), eq(access.invite, code), isNull(access.endedAt), isNull(access.joinedAt)));
  return r && Date.now() - r.createdAt.getTime() < 7 * 86400000 ? r : null;
}
export type Proposal = { author: string; access: string; address: string; label: string; amount: string; reason: string };
