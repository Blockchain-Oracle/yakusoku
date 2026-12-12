import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { projectAgents as agents, agentClients as clients, agentEvents as events } from "../db/schema";
import { addressProblem, decodeAddress } from "../address";
import { isNetwork, type Network } from "../networks";
import { protect, reveal } from "./work-requests";
import { projectRow, loadProject } from "./accounts";
import { cardRows, cardView } from "./cards";
import { listPayments } from "./payments";
import { offchainServer } from "./offchain";
import { availability, getChain } from "./chain";

export type Agent = typeof agents.$inferSelect;
export type Grant = typeof clients.$inferSelect;
export const digest = (value: string) => createHash("sha256").update(value).digest("base64url");

export async function byAgent(id: string) {
  const { db } = await getDb();
  const [a] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, id), isNull(agents.revokedAt)));
  if (!a || !isNetwork(a.network) || !availability(a.network).open || a.network === "mainnet") return null;
  return a;
}
export async function walletFor(a: Agent) {
  if (!a.sealed || !isNetwork(a.network) || a.network === "mainnet") throw Error("No hosted test wallet.");
  const wallet = await (
    await offchainServer()
  ).mnemonicWallet(await getChain(a.network), JSON.parse(reveal("agent/" + a.id, a.sealed).toString()));
  if ((await wallet.getChangeAddress()) !== a.address) throw Error("This agent needs its original wallet.");
  return wallet;
}
export async function createAgent(network: Network, project: string, createdBy: string, name: string, external?: string) {
  const { db } = await getDb();
  const row = await projectRow(network, project);
  if (!row || row.state !== "open" || network === "mainnet") throw Error("Use a test network.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(createdBy) || view.closed || view.paused || view.mode === "community")
    throw Error("A signer on an active team or company account must add the agent.");
  if (!name || name.length > 45 || /[\u0000-\u001f]/.test(name)) throw Error("Enter a name up to 45 characters.");
  let address = external?.trim(),
    sealed: string | null = null;
  const id = randomUUID();
  if (!address) {
    const lib = await offchainServer(),
      words = lib.newMnemonic();
    const wallet = await lib.mnemonicWallet(await getChain(network), words);
    address = await wallet.getChangeAddress();
    sealed = protect("agent/" + id, Buffer.from(JSON.stringify(words)));
  }
  if (addressProblem(address, network, { key: true })) throw Error("Use a payment wallet on this network.");
  const keyHash = decodeAddress(address)!.paymentHash;
  if (
    loaded.signers.members.includes(keyHash) ||
    view.payees.some((p) => p.key === keyHash) ||
    view.overseers.some((p) => p.key === keyHash)
  )
    throw Error("Use a separate agent wallet.");
  const [made] = await db
    .insert(agents)
    .values({ id, network, project, name, address, keyHash, sealed, createdBy })
    .onConflictDoNothing()
    .returning({ id: agents.id });
  if (!made) throw Error("That wallet is already assigned to an agent.");
  return made.id;
}
export async function agentCards(network: Network, project: string) {
  const row = await projectRow(network, project);
  if (!row || row.state !== "open") throw Error("Account unavailable.");
  const [{ view, loaded }, rows, items] = await Promise.all([
    loadProject(row, { fresh: true }),
    cardRows(network, project),
    listPayments(network, project),
  ]);
  const cards = await Promise.all(
    rows.filter((c) => c.state !== "abandoned").map((c) => cardView(network, row, c, loaded, view, items)),
  );
  return { cards, view };
}
export async function agentDirectory(network: Network, project: string) {
  const { db } = await getDb();
  const list = await db
    .select()
    .from(agents)
    .where(and(eq(agents.network, network), eq(agents.project, project)))
    .orderBy(desc(agents.createdAt));
  return Promise.all(
    list.map(async (a) => {
      const grants = await db
        .select({
          id: clients.id,
          scope: clients.scope,
          label: clients.label,
          expires: clients.expires,
          last: clients.lastUse,
          revoked: clients.revokedAt,
          code: clients.codeHash,
        })
        .from(clients)
        .where(eq(clients.agent, a.id))
        .orderBy(desc(clients.createdAt));
      const log = await db.select().from(events).where(eq(events.agent, a.id)).orderBy(desc(events.createdAt)).limit(30);
      return {
        id: a.id,
        name: a.name,
        address: a.address,
        key: a.keyHash,
        hosted: !!a.sealed,
        revoked: a.revokedAt,
        grants: grants.filter((g) => !g.code).map(({ code, ...visible }) => visible),
        log,
      };
    }),
  );
}
export async function disconnect(a: Agent, client?: string) {
  const { db } = await getDb(),
    now = new Date();
  await db.transaction(async (tx) => {
    if (!client) await tx.update(agents).set({ revokedAt: now }).where(eq(agents.id, a.id));
    await tx
      .update(clients)
      .set({ revokedAt: now, tokenHash: null, codeHash: null })
      .where(and(eq(clients.agent, a.id), isNull(clients.revokedAt), client ? eq(clients.id, client) : undefined));
  });
}
export async function grantFor(token: string) {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const { db } = await getDb();
  const [grant] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.tokenHash, digest(token)), isNull(clients.revokedAt), gt(clients.expires, new Date())));
  if (!grant) return null;
  const agent = await byAgent(grant.agent);
  return agent ? { agent, grant } : null;
}
