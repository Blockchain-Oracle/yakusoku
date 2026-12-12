// A script's code, for the proof page's in-browser check (PROOF-01): read from the chain when the
// chain holds it (it ran in a transaction or sits as a reference script), else derived from the
// published blueprint and the account's seeds, and labelled as such. Scripts never change, so
// answers are kept.

import { isNetwork } from "@/lib/networks";
import { loadProject, projectRow } from "@/lib/server/accounts";
import { availability, getChain } from "@/lib/server/chain";
import { partScriptByHash } from "@/lib/server/part-scripts";

export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __ykScripts?: Map<string, { name: string; cbor: string; source: "chain" | "derived" }> };

export async function GET(_: Request, { params }: { params: Promise<{ network: string; project: string; hash: string }> }) {
  const { network, project, hash } = await params;
  if (!isNetwork(network) || !availability(network).open || !/^[0-9a-f]{56}$/.test(hash)) return Response.json({ error: "Not found" }, { status: 404 });
  g.__ykScripts ??= new Map();
  const key = `${network}:${hash}`;
  const hit = g.__ykScripts.get(key);
  if (hit) return Response.json(hit, { headers: { "cache-control": "public, max-age=86400, immutable" } });

  const row = await projectRow(network, project);
  if (!row || row.state !== "open") return Response.json({ error: "Not found" }, { status: 404 });
  const { loaded } = await loadProject(row);
  // The account's own scripts, then its parts' (a card's, the vote's, the token's).
  let entry = Object.entries(loaded.scripts.scripts).find(([, s]) => (s as { hash?: string } | null)?.hash === hash) as [string, { code: string }] | undefined;
  if (!entry) {
    const part = await partScriptByHash(network, row, loaded, hash);
    if (part) entry = [part.name, { code: part.code }];
  }
  if (!entry) return Response.json({ error: "Not one of this account's scripts" }, { status: 404 });

  const chain = await getChain(network);
  const onChain = (await chain.provider.get(`scripts/${hash}/cbor`).catch(() => null)) as { cbor?: string | null } | null;
  const answer = onChain?.cbor ? { name: entry[0], cbor: onChain.cbor, source: "chain" as const } : { name: entry[0], cbor: entry[1].code, source: "derived" as const };
  g.__ykScripts.set(key, answer);
  return Response.json(answer, { headers: { "cache-control": "public, max-age=86400, immutable" } });
}
