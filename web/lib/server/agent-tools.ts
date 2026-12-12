import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { randomUUID, createHash } from "node:crypto";
import { type Agent, type Grant, agentCards, walletFor } from "./agents";
import { buildCardAction } from "./cards";
import { prepareOperation, submitOperation, reconcile } from "./operations";
import { notify } from "./notifications";
import { agentEvents as events, agentClients as clients, requests, projectAgents } from "../db/schema";
import { getDb, type Db } from "../db";
import { parseAmount, moneyShort } from "../format";
import { isNetwork } from "../networks";
import { transferCheck } from "../agent-rules";

const payment = {
  recipient: { type: "string", description: "Approved Cardano payment address" },
  ada: { type: "string", description: "Decimal ADA, e.g. 2.50" },
  request_id: { type: "string", description: "Unique stable identifier for this intent. Use it again when retrying." },
};
export const toolDefinitions = [
  {
    name: "read",
    description: "Read project recipients, card limits and remaining test ADA.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "propose",
    description: "Send a payment proposal to the signers for review. Moves no funds.",
    inputSchema: {
      type: "object",
      properties: { ...payment, reason: { type: "string" } },
      required: ["recipient", "ada", "request_id", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "pay",
    description: "Spend from the approved test card. Fees count against the limit. Check status before retrying.",
    inputSchema: { type: "object", properties: payment, required: Object.keys(payment), additionalProperties: false },
  },
  {
    name: "status",
    description: "Check a past request by its stable identifier.",
    inputSchema: {
      type: "object",
      properties: { request_id: payment.request_id },
      required: ["request_id"],
      additionalProperties: false,
    },
  },
];
type Auth = { agent: Agent; grant: Grant };
async function allowed(tx: Db, { agent: a, grant: g }: Auth) {
  const [active] = await tx
    .select({ id: clients.id })
    .from(clients)
    .innerJoin(projectAgents, eq(clients.agent, projectAgents.id))
    .where(
      and(
        eq(clients.id, g.id),
        eq(clients.agent, a.id),
        isNull(projectAgents.revokedAt),
        isNull(clients.revokedAt),
        gt(clients.expires, new Date()),
      ),
    )
    .for("update");
  if (!active) throw Error("disconnected");
}
export async function runTool(auth: Auth, name: string, args: Record<string, unknown>) {
  const { agent: a, grant: g } = auth;
  const n = a.network,
    p = a.project;
  if (!isNetwork(n) || n === "mainnet") throw Error("Test network required.");
  const { db } = await getDb();
  const id = randomUUID(),
    path = "/" + n + "/" + p + "/agents#" + a.id;
  const get = (key: string) => (typeof args[key] === "string" ? args[key].trim() : "");
  const request = get("request_id"),
    recipient = get("recipient"),
    amount = get("ada"),
    reason = get("reason");
  const valid = /^[\w.-]{8,80}$/.test(request);
  const permitted = toolDefinitions.some((t) => t.name === name) && g.scope.split(" ").includes(name === "status" ? "read" : name);
  const intent = permitted && ["pay", "propose"].includes(name);
  const input = { recipient: recipient.slice(0, 140), amount: amount.slice(0, 24), reason: reason.slice(0, 120) };
  const [created] = await db
    .insert(events)
    .values({
      id,
      agent: a.id,
      client: g.id,
      operation: name.slice(0, 32),
      input,
      request: intent && valid ? request : null,
      state: "checking",
      detail: "Received",
    })
    .onConflictDoNothing()
    .returning({ id: events.id });
  const finish = async (state: string, detail: string, extra: Record<string, unknown> = {}) => {
    await db.update(events).set({ state, detail }).where(eq(events.id, id));
    return { state, detail, path, ...extra };
  };
  const refuse = (code: string, message: string, extra: Record<string, unknown> = {}) =>
    finish("refused", message, { code, ...extra });
  try {
    await db.update(clients).set({ lastUse: new Date() }).where(eq(clients.id, g.id));
    const prior = async () => {
      const [e] = await db
        .select()
        .from(events)
        .where(and(eq(events.agent, a.id), eq(events.request, request)));
      if (!e) return { state: "unknown", detail: "No matching request." };
      if (e.operation === "propose") {
        const [proposal] = await db
          .select({ phase: requests.phase, payment: requests.payment })
          .from(requests)
          .where(eq(requests.id, e.id));
        if (proposal?.phase === "declined") {
          e.state = "declined";
          e.detail = "A signer declined this proposal.";
        } else if (proposal?.payment) {
          e.state = "in_review";
          e.detail = "The signers opened a payment. Check its receipt.";
        }
      }
      if (e.txHash && e.state === "submitted" && (await reconcile(n, e.txHash).catch(() => false))) {
        await db.update(events).set({ state: "confirmed", detail: "Payment confirmed." }).where(eq(events.id, e.id));
        e.state = "confirmed";
        e.detail = "Payment confirmed.";
      }
      return {
        state: e.state,
        detail: e.detail,
        txHash: e.txHash,
        operation: e.operation,
        original: e.input as typeof input,
        path: e.operation === "propose" ? "/" + n + "/" + p + "/members#" + e.id : path,
      };
    };
    if (!created) {
      const past = await prior();
      const same =
        past.operation === name &&
        JSON.stringify([past.original?.recipient, past.original?.amount, past.original?.reason]) ===
          JSON.stringify([input.recipient, input.amount, input.reason]);
      await db
        .insert(events)
        .values({
          id,
          agent: a.id,
          client: g.id,
          operation: name,
          input,
          state: same ? "replayed" : "refused",
          detail: same ? "Repeated request. Returned original status." : "Request ID already used.",
        });
      return same ? past : { state: "refused", code: "id_conflict", detail: "Choose a unique request ID for each new intent." };
    }
    if (!permitted) return refuse("scope", "The connection does not include this action.");
    if ((intent || name === "status") && !valid)
      return refuse("request", "Use a request ID of 8 to 80 letters, digits, dots, hyphens or underscores.");
    if (name === "status") return finish("checked", "Checked request status.", { result: await prior() });
    const { view, cards } = await agentCards(n, p);
    if (!view.members.some((m) => m.key === g.approvedBy) || view.closed || view.paused || view.mode === "community")
      return refuse("authority", "Check the approving signer and account rules.");
    const owned = cards.filter((c) => c.holder.key === a.keyHash && c.state !== "abandoned");
    const card = owned.find((c) => c.id === g.card);
    const describe = (c: (typeof owned)[number]) => ({
      number: c.number,
      state: c.state,
      limit: c.cap,
      used: c.spent,
      available: c.spendable,
      period: c.periodLabel,
      resets: c.resetsAt,
      until: c.until,
      payees: c.payees,
      unit: "lovelace",
    });
    if (name === "read")
      return finish("ok", "Read the allowance.", {
        project: view.name,
        agent: a.name,
        network: n,
        payees: view.payees.map((t) => ({ address: t.address, label: t.label })),
        cards: owned.map(describe),
        payCard: card?.number ?? null,
      });
    const to = view.payees.find((x) => x.address === recipient && x.key !== a.keyHash);
    if (!to) return refuse("recipient", "Choose a named project recipient.");
    if (name === "propose") {
      const q = /^\d{1,10}(\.\d{1,6})?$/.test(amount) && parseAmount(amount, 6);
      if (!q || BigInt(q) < 1000000n || !reason || reason.length > 120 || /[\x00-\x1f]/.test(reason))
        return refuse("terms", "Use at least 1 ADA and a short payment reason.");
      const payload = {
        author: a.name + " (agent)",
        access: "agent/" + a.id,
        address: to.address,
        label: to.label,
        amount: String(q),
        reason,
      };
      const detail = "Proposed " + moneyShort("lovelace", q).text + " for " + to.label;
      await db.transaction(async (tx) => {
        await allowed(tx, auth);
        await tx
          .insert(requests)
          .values({
            network: n,
            project: p,
            id,
            kind: "proposal",
            subject: id,
            owner: a.keyHash,
            payload,
            fingerprint: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
          });
        await tx.update(events).set({ state: "review", detail }).where(eq(events.id, id));
      });
      const href = "/" + n + "/" + p + "/members#" + id;
      await Promise.allSettled(
        view.members.map((m) =>
          notify({
            network: n,
            project: p,
            recipientKey: m.key,
            kind: "proposal",
            item: id,
            title: a.name + " proposed a payment to " + to.label,
            href,
          }),
        ),
      );
      return { state: "review", detail, path: href };
    }
    const check = transferCheck(card, recipient, amount);
    if (!card || !check.lovelace || !a.sealed)
      return refuse(check.code ?? "wallet", check.message ?? "This wallet must sign outside the hosted service.", {
        available: card?.spendable,
        unit: "lovelace",
      });
    const wallet = await walletFor(a);
    const built = await buildCardAction(
      n,
      p,
      { kind: "card-pay", card: card.id, payouts: [{ address: recipient, lovelace: check.lovelace }] },
      { kind: "browser", address: a.address, utxos: [] },
      { keyHash: a.keyHash, address: a.address },
      wallet,
    );
    if (BigInt(check.lovelace) + built.fee > BigInt(card.spendable))
      return refuse("fee", "The amount plus the fee exceeds the allowance.", { available: card.spendable, fee: String(built.fee) });
    await prepareOperation(n, p, built.txHash, "card-pay", built.effect);
    const witnesses = await wallet.signTx(built.tx, true, false);
    const detail = "Submitted " + moneyShort("lovelace", check.lovelace).text + " for " + to.label + ". Check confirmation.";
    await submitOperation(n, p, built.tx, witnesses, false, async (tx) => {
      await allowed(tx, auth);
      await tx.update(events).set({ state: "submitted", txHash: built.txHash, detail }).where(eq(events.id, id));
    });
    return { state: "submitted", txHash: built.txHash, detail, path };
  } catch {
    const [current] = await db.select().from(events).where(eq(events.id, id));
    if (current?.txHash || current?.state === "review")
      return { state: current.state, txHash: current.txHash, detail: current.detail, path };
    return refuse("unavailable", "Check the card, collateral, connection and project status. No confirmed payment.");
  }
}
