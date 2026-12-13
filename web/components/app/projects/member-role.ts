// The viewer's role on a project for the role-based view (W13): the chain's (signer, overseer,
// payee, holder) first, else the directory's (an app member, a card holder). Null is a visitor.

import "server-only";
import type { Network } from "@/lib/networks";
import { switcherProjects } from "@/lib/server/home";

export async function memberRole(network: Network, slug: string, keyHash: string | null | undefined, chainRole: string | null): Promise<string | null> {
  if (chainRole) return chainRole;
  if (!keyHash) return null;
  const mine = await switcherProjects(network, keyHash).catch(() => []);
  return mine.find((p) => p.slug === slug)?.role ?? null;
}
