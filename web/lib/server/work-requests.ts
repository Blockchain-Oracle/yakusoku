import "server-only";
import { createHash, createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { and, eq, desc, ne } from "drizzle-orm";
import { getDb } from "../db";
import { requests, workFiles } from "../db/schema";
import { getSecrets } from "./secrets";
import { cleanText, fileLimit, invoiceOf, retryable, type Delivery, type Invoice } from "../business";
import { projectContext } from "./project";
import { notify } from "./notifications";
import { refreshPayment, draftPayment } from "./payments";
import type { Network } from "../networks";
import type { AccountView } from "./accounts";
import type { PayerInput } from "./opening";
import { quantity } from "../format";
import { paymentPaper, left, span } from "./payment-paper";
import { decodeAddress } from "../address";
import { devnetWallets } from "./devnet-wallets";
export type WorkRow = typeof requests.$inferSelect;
const docKey = () => Buffer.from(hkdfSync("sha256", getSecrets().agentKeySecret, "yakusoku", "business-documents-v1", 32));
export const hashFile = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export function protect(id: string, bytes: Buffer) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", docKey(), iv);
  cipher.setAAD(Buffer.from(id));
  const result = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), result]).toString("base64");
}
export function reveal(id: string, encrypted: string) {
  const b = Buffer.from(encrypted, "base64"),
    reader = createDecipheriv("aes-256-gcm", docKey(), b.subarray(0, 12));
  reader.setAAD(Buffer.from(id));
  reader.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([reader.update(b.subarray(28)), reader.final()]);
}
export async function attachment(form: FormData, onlyPdf = false) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return null;
  if (file.size > fileLimit) throw Error("Choose a file up to 4 MB.");
  const b = Buffer.from(await file.arrayBuffer());
  if (onlyPdf && (!b.subarray(0, 5).equals(Buffer.from("%PDF-")) || !b.subarray(-1024).includes("%%EOF")))
    throw Error("Choose a valid PDF.");
  return b;
}
export async function privateContract(form: FormData, address: string) {
  const bytes = await attachment(form, true);
  const person = decodeAddress(address);
  if (!bytes || !person?.keyPayment) throw Error("A contract needs a PDF and a recipient wallet.");
  const id = randomUUID();
  return {
    id, owner: person.paymentHash, fingerprint: hashFile(bytes),
    encrypted: protect(id, bytes), payload: { reviewers: [] },
  };
}

export async function actor(network: Network, slug: string, payer?: PayerInput) {
  const ctx = await projectContext(network, slug);
  if (ctx.kind !== "open" || !ctx.viewer || ctx.viewer.network !== network) throw Error("Sign in with the wallet for this account.");
  const user = ctx.viewer;
  let address = user.address;
  if (payer) {
    if (payer.kind === "browser") address = payer.address;
    else if (network === "devnet") address = (await devnetWallets()).find((w) => w.name === payer.name)?.address ?? "";
    else throw Error("Choose a wallet on this network.");
    if (decodeAddress(address)?.paymentHash !== user.keyHash) throw Error("Reconnect the wallet you signed in with.");
  }
  return { ...ctx, user: { keyHash: user.keyHash, address } };
}
export function canRead(row: WorkRow, view: AccountView, key: string) {
  if (row.network !== view.network || row.project !== view.slug || !key) return false;
  if (!["invoice","delivery","contract","proposal"].includes(row.kind)) return false;
  const reviewer = row.payload as Delivery;
  if (row.owner === key) return true;
  if (row.kind === "proposal") return view.members.some(m=>m.key===key);
  if (row.kind !== "invoice" && (reviewer.reviewers.includes(key) || reviewer.arbiter === key)) return true;
  return row.kind !== "delivery" && [...view.members, ...view.overseers].some((m) => m.key === key);
}
export async function records(network: Network, project: string, kind: string) {
  const { db } = await getDb();
  return db
    .select()
    .from(requests)
    .where(and(eq(requests.network, network), eq(requests.project, project), eq(requests.kind, kind)))
    .orderBy(desc(requests.createdAt));
}
export async function findWork(network: Network, project: string, id: string) {
  const { db } = await getDb();
  const [row] = await db
    .select()
    .from(requests)
    .where(and(eq(requests.network, network), eq(requests.project, project), eq(requests.id, id)));
  if (!row) throw Error("Request unavailable.");
  return row;
}
export async function businessNotice(
  network: Network,
  project: string,
  keys: string[],
  id: string,
  kind: string,
  title: string,
  href: string,
) {
  await Promise.allSettled(
    [...new Set(keys)].map((recipientKey) => notify({ network, project, recipientKey, kind, item: id, title, href })),
  );
}
export async function saveWork(row: typeof requests.$inferInsert, bytes: Buffer) {
  const { db } = await getDb();
  const encrypted = protect(row.id, bytes);
  await db.transaction(async (tx) => {
    const [saved] = await tx.insert(requests).values(row).onConflictDoNothing().returning({ id: requests.id });
    if (!saved) throw Error("This request already exists. Open the existing record before continuing.");
    await tx.insert(workFiles).values({ id: row.id, encrypted });
  });
}
export async function makeInvoice(network: Network, name: string, a: Invoice, now: number) {
  const { page, put, balance, label, rule, code, wrap, finish } = paymentPaper(network, "Invoice " + a.reference, now);
  page("Invoice", a.reference, "Issued " + new Date(now).toISOString().slice(0, 10));
  balance("Amount requested", quantity(a.amount, a.token.decimals) + " " + a.token.ticker, "Due " + a.due + "  /  Payment request", false);
  label("Bill to", left, 296);
  put(name, left, 317, { font: "display", size: 18, width: 246 });
  label("From", 312, 296);
  put(a.label, 312, 317, { font: "display", size: 18, width: 245 });
  rule(358);
  label("Service period", left, 382);
  put(a.start + "  to  " + a.end, left, 404, { size: 15 });
  label("Description", left, 453);
  wrap(a.description, span, "regular", 12).forEach((line, i) => put(line, left, 480 + i * 17, { size: 12 }));
  rule(595);
  label("Payment address", left, 615);
  code(a.address, left, 638);
  label("Asset ID", left, 700);
  code(a.token.unit, left, 724);
  return finish("Private invoice. Check the confirmed payment receipt for proof of settlement.");
}
export async function submitInvoice(network: Network, project: string, form: FormData) {
  const { view, user } = await actor(network, project);
  const a = invoiceOf(form, view, user.keyHash);
  const parent = String(form.get("parent") || "") || null;
  if (parent) {
    const old = await findWork(network, project, parent);
    if (old.kind !== "invoice" || old.owner !== user.keyHash || old.phase !== "declined")
      throw Error("Only your declined invoice can be revised.");
  }
  const file = await attachment(form,true);
  if (a.adjustment==="Expense" && !file) throw Error("Attach the expense receipt as a PDF.");
  const id = randomUUID(), bytes = file ?? await makeInvoice(network,view.name,a,Date.now());
  const subject = user.keyHash + "/" + a.reference.toLowerCase();
  await saveWork(
    { id, network, project, owner: user.keyHash, parent, kind: "invoice", subject, payload: a, fingerprint: hashFile(bytes) },
    bytes,
  );
  await businessNotice(
    network,
    project,
    view.members.map((m) => m.key),
    id,
    "invoice",
    (a.adjustment ? a.adjustment + " request for " : "New invoice for ") + view.name,
    "/" + network + "/" + project + "/pay/invoices?id=" + id,
  );
  return id;
}
export async function available(row: WorkRow) {
  if (row.phase === "declined") return false;
  if (!row.payment) return true;
  const p = await refreshPayment(row.network as Network, row.payment);
  return !!p && p.project === row.project && retryable(p.state);
}
export async function decline(row: WorkRow, key: string, why: string) {
  const reason = cleanText(why, "a reason", 320);
  const { db } = await getDb();
  const [changed] = await db
    .update(requests)
    .set({ phase: "declined", decision: reason, decidedBy: key, revision: row.revision + 1 })
    .where(and(eq(requests.id, row.id), ne(requests.phase, "declined"), eq(requests.revision, row.revision)))
    .returning({ id: requests.id });
  if (!changed) throw Error("This request changed. Refresh and check its status.");
  const invoice = row.kind === "invoice";
  await businessNotice(
    row.network as Network,
    row.project,
    [row.owner],
    row.id,
    "revision",
    invoice ? "Invoice declined · review the reason" : "Changes requested on your milestone",
    "/" +
      row.network +
      "/" +
      row.project +
      "/pay/" +
      (invoice ? "invoices?id=" + row.id : "milestones?id=" + (row.payload as Delivery).grant),
  );
}
export async function reviewInvoice(network: Network, project: string, id: string, revision: number, payer?: PayerInput) {
  const ctx = await actor(network, project, payer);
  const row = await findWork(network, project, id);
  if (
    ctx.role !== "signer" ||
    ctx.view.mode === "community" ||
    row.kind !== "invoice" ||
    row.revision !== revision ||
    !(await available(row))
  )
    throw Error("This invoice cannot be reviewed. Refresh and check the connected signer.");
  return { ...ctx, row };
}
export async function invoicePayment(
  network: Network,
  project: string,
  id: string,
  revision: number,
  payer: PayerInput,
  signers: string[],
) {
  const { view, user, row } = await reviewInvoice(network, project, id, revision, payer);
  const a = row.payload as Invoice;
  if (!view.payees.some((m) => m.key === row.owner && m.address === a.address)) throw Error("The invoicing address is no longer approved.");
  return draftPayment(
    network,
    project,
    user,
    {
      payouts: [{ label: a.label, address: a.address, unit: a.token.unit, amount: a.amount }],
      reason: "Invoice payment",
      evidence: { kind: "file", sha256: row.fingerprint },
      signers,
    },
    payer,
    { id, revision },
  );
}
