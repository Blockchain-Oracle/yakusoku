import "server-only";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { and, eq, desc, inArray, gt, sql } from "drizzle-orm";
import { getDb } from "../db";
import { decodeAddress } from "../address";
import { payAgreements as people, payCycles, payments, projects as accounts, requests } from "../db/schema";
import { dueNow, dayMs, today, validateTerms, cycle, type TermsForm } from "../pay-cycle";
import { money } from "../format";
import { type Network } from "../networks";
import { viewer, chosenName } from "./auth";
import { freshPayments } from "./project";
import { actor, records } from "./work-requests";
import { notify } from "./notifications";
import { emailBody, sendEmail } from "./email";
import { offchainServer } from "./offchain";
import { draftChange } from "./changes";
import { type PayerInput } from "./opening";
import { type AccountView, projectRow, loadProject } from "./accounts";
import { type NeedsYou } from "./home";
import { draftPayment, refreshPayment, paymentView, type PaymentRow } from "./payments";
import { adaPrice } from "./prices";
import { payslipsFor } from "../payslip";
import { publishApp } from "./app-events";
import { cleanText, type Invoice, statusOf } from "../business";
import { DEAD } from "../payment-states";

export type Agreement = typeof people.$inferSelect;
const secret = () => randomBytes(32).toString("base64url");
const payroll = (r: Agreement) => "/" + r.network + "/" + r.project + "/payroll";
const myPay = (n: string) => "/" + n + "/explore/wallet/pay";
const where = (n: string, p: string) => and(eq(people.network, n), eq(people.project, p));
const retryable = [...DEAD, "discarded"];
async function signer(n: Network, p: string, payer?: PayerInput) {
  const ctx = await actor(n, p, payer);
  if (ctx.role !== "signer" || ctx.view.mode === "community" || ctx.view.closed)
    throw Error("Only signers of an open team or company can manage payroll.");
  return ctx;
}
// A payout wallet change keeps the original agreement and all old receipts intact.
async function settleTransfer(row: Agreement) {
  const active = row.stage === "active";
  if (!active && !["returned", "cancelled"].includes(row.stage)) return;
  const { db } = await getDb();
  await db.transaction(async (tx) => {
    const [transfer] = await tx
      .update(requests)
      .set({ phase: active ? "complete" : "declined" })
      .where(and(eq(requests.kind, "wallet-change"), eq(requests.id, row.id), eq(requests.phase, "sent")))
      .returning();
    if (active && transfer)
      await tx
        .update(people)
        .set({ stage: "replaced" })
        .where(and(eq(people.id, transfer.subject), eq(people.payee, transfer.owner), eq(people.stage, "active")));
  });
}
async function changed(row: Agreement) {
  await settleTransfer(row);
  await publishApp({ kind: "project", network: row.network as Network, project: row.project });
}
export const invitationPath = (r: Agreement) => "/" + r.network + "/join/pay/" + r.invite;
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function acceptance(r: Agreement, address: string, name: string) {
  return (
    "Yakusoku · Accept pay terms · " +
    r.network +
    "\nSHA-256 " +
    hash(JSON.stringify([r.id, r.project, r.author, r.terms, address, name]))
  );
}

async function deliver(row: Agreement, project: string) {
  if (!row.email) return;
  const t = row.terms;
  const body = emailBody({
    heading: project + " wants to pay you",
    lines: [
      row.lead + " invited you to join as " + t.role + ".",
      money(t.token.unit, t.amount, t.token).text + " · " + (t.kind === "Fixed" ? t.frequency : t.kind) + " · Starts " + t.start,
      ...(t.kind === "Fixed"
        ? ["First payment on " + cycle(t, t.start).due + " · " + money(t.token.unit, cycle(t, t.start).amount, t.token).text]
        : []),
      ...(t.note ? [t.note] : []),
      "Connect your own wallet on " + row.network + ". Accepting costs no network fee.",
    ],
    action: { label: "Review terms", href: invitationPath(row) },
    footer:
      "Private invitation for " +
      t.name +
      ". This link expires " +
      row.expiresAt.toISOString().slice(0, 16).replace("T", " ") +
      " UTC.",
  });
  const result = await sendEmail({
    to: row.email,
    subject: "Your pay agreement with " + project,
    ...body,
    key: "pay-invite/" + row.id + "/" + row.revision,
  });
  const { db } = await getDb();
  await db
    .update(people)
    .set(result.sent ? { emailedAt: new Date(), emailError: null } : { emailError: result.reason, emailedAt: null })
    .where(and(eq(people.id, row.id), eq(people.revision, row.revision)));
}

export async function invite(n: Network, p: string, form: TermsForm, replacing?: string, draft = false) {
  const { view, user, viewer: v } = await signer(n, p);
  const { terms, email } = validateTerms(form, view);
  const { db } = await getDb();
  const now = new Date();
  const row = await db.transaction(async (tx) => {
    if (replacing) {
      const [transfer] = await tx
        .select({ id: requests.id })
        .from(requests)
        .where(and(eq(requests.kind, "wallet-change"), eq(requests.id, replacing)));
      if (transfer) throw Error("A wallet change keeps the terms already signed. Cancel it before issuing a different agreement.");
      const [old] = await tx
        .update(people)
        .set({ stage: "replaced", invite: null })
        .where(and(where(n, p), eq(people.id, replacing), inArray(people.stage, ["invited", "returned", "draft"])))
        .returning({ id: people.id });
      if (!old) throw Error("These terms changed. Refresh before editing.");
    }
    const [r] = await tx
      .insert(people)
      .values({
        id: randomUUID(),
        network: n,
        project: p,
        terms,
        author: user.keyHash,
        lead: chosenName(v!) ?? view.members.find((m) => m.key === user.keyHash)?.label ?? "A signer",
        email: email || null,
        stage: draft ? "draft" : "invited",
        invite: draft ? null : secret(),
        sentAt: now,
        expiresAt: new Date(+now + 7 * dayMs),
      })
      .returning();
    return r;
  });
  if (!draft) await deliver(row, view.name);
  await changed(row);
  return row.id;
}

export async function pendingInvite(n: Network, code: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const { db } = await getDb();
  const [r] = await db
    .select()
    .from(people)
    .where(and(eq(people.network, n), eq(people.invite, code), eq(people.stage, "invited"), gt(people.expiresAt, new Date())));
  if (r?.payee) {
    const signed = await viewer();
    if (signed?.keyHash !== r.payee || signed.network !== n || signed.address !== r.address) return null;
  }
  return r ?? null;
}

export async function accept(n: Network, code: string, typed: string, email: string, proof: { key: string; signature: string }) {
  const v = await viewer();
  const r = await pendingInvite(n, code);
  if (!v || v.network !== n || !r) throw Error("This link is no longer available or your session has ended.");
  const signedName = cleanText(typed, "your full name", 80);
  if (r.email && email.trim().toLowerCase() !== r.email) throw Error("Use the email this invitation was sent to.");
  const message = acceptance(r, v.address, signedName);
  if (
    ![proof?.key, proof?.signature].every((x) => typeof x === "string" && /^[a-f0-9]{2,4096}$/i.test(x)) ||
    !(await (await offchainServer()).verifySignIn(message, proof, v.address))
  )
    throw Error("The wallet signature did not match these terms. Review and sign again.");
  const project = await projectRow(n, r.project);
  if (!project) throw Error("Project unavailable.");
  const { view } = await loadProject(project);
  if (view.overseers.some((m) => m.key === v.keyHash) || view.members.some((m) => m.key === v.keyHash))
    throw Error("A signer or overseer cannot approve their own pay. Choose a separate recipient wallet.");
  const { db } = await getDb();
  const [saved] = await db
    .update(people)
    .set({
      stage: "accepted",
      invite: null,
      signedName,
      proof: { key: proof.key, signature: proof.signature, message },
      payee: v.keyHash,
      address: v.address,
      acceptedAt: new Date(),
      revision: r.revision + 1,
    })
    .where(and(eq(people.id, r.id), eq(people.invite, code), eq(people.stage, "invited"), gt(people.expiresAt, new Date())))
    .returning({ id: people.id })
    .catch(() => {
      throw Error("This wallet may already have an agreement here. Check My pay before trying again.");
    });
  if (!saved) throw Error("This invitation changed or expired.");
  await Promise.allSettled(
    view.members.map((m) =>
      notify({
        network: n,
        project: r.project,
        recipientKey: m.key,
        kind: "payee",
        item: r.id,
        title: "New payee to approve · " + r.terms.name,
        body: view.name + " · " + r.terms.role,
        href: payroll(r) + "?review=" + r.id,
      }),
    ),
  );
  await changed(r);
}

export async function requestEdits(n: Network, code: string, email: string, reason: string) {
  const v = await viewer();
  const r = await pendingInvite(n, code);
  if (!v || v.network !== n || !r) throw Error("Open the current link and connect your wallet.");
  if (r.email && email.trim().toLowerCase() !== r.email) throw Error("Use the invited email address.");
  const decision = cleanText(reason, "a reason", 280);
  const { db } = await getDb();
  const [moved] = await db
    .update(people)
    .set({ stage: "returned", invite: null, payee: v.keyHash, decision, revision: r.revision + 1 })
    .where(and(eq(people.id, r.id), eq(people.invite, code), eq(people.stage, "invited"), gt(people.expiresAt, new Date())))
    .returning();
  if (!moved) throw Error("The invitation changed. Ask for a new link.");
  await notify({
    network: n,
    project: r.project,
    recipientKey: r.author,
    kind: "pay-edit",
    item: r.id,
    title: r.terms.name + " requested new terms",
    body: decision,
    href: payroll(r) + "?review=" + r.id,
  });
  await changed(moved);
}

export type Decision = "approve" | "deny" | "cancel" | "remind";
export async function decide(
  n: Network,
  p: string,
  id: string,
  decision: Decision,
  revision: number,
  reason: string,
  signers: string[],
  payer?: PayerInput,
) {
  const { view, user } = await signer(n, p, payer);
  const { db } = await getDb();
  const [row] = await db
    .select()
    .from(people)
    .where(and(where(n, p), eq(people.id, id), eq(people.revision, revision)));
  const moved = "This agreement has changed. Refresh to check the latest version.";
  if (!row) throw Error(moved);
  const update = async (fields: Partial<Agreement>) => {
    const [updated] = await db
      .update(people)
      .set({ ...fields, revision: revision + 1 })
      .where(and(eq(people.id, id), eq(people.stage, row.stage), eq(people.revision, revision)))
      .returning();
    if (!updated) throw Error(moved);
    await changed(updated);
    return updated;
  };
  if (row.stage === "invited" || row.stage === "draft") {
    if (decision === "cancel") {
      await update({ stage: "cancelled", invite: null });
      return;
    }
    if (row.stage === "draft" || decision !== "remind") throw Error(moved);
    if (+row.sentAt + dayMs > Date.now() && !row.emailError) throw Error("You can send a reminder once every 24 hours.");
    const updated = await update({
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * dayMs),
      invite: secret(),
      emailedAt: null,
      emailError: null,
    });
    await deliver(updated, view.name);
    return;
  }
  if (row.stage !== "accepted" || !row.address || !row.payee || row.payee === user.keyHash) throw Error(moved);
  if (decision === "deny") {
    await update({ stage: "returned", decision: cleanText(reason, "a reason", 280) });
    await notify({
      network: n,
      project: p,
      recipientKey: row.payee,
      kind: "pay-returned",
      item: id,
      title: "Changes requested by " + view.name,
      href: myPay(n),
    });
    return;
  }
  if (decision !== "approve" || row.approvedBy.includes(user.keyHash)) throw Error(moved);
  if (!view.payees.some((payee) => payee.address === row.address)) {
    if (!payer) throw Error("Connect your signer wallet to propose the recipient change.");
    const result = await draftChange(
      n,
      p,
      user,
      {
        purpose: { kind: "recipients" },
        what: "Approve payee",
        settings: {},
        recipients: [{ address: row.address, label: row.terms.name, total: reason }],
      },
      signers,
      payer,
      { id, revision },
    );
    return "/" + n + "/sign/" + result.id;
  }
  const approvedBy = [...row.approvedBy.filter((k) => view.members.some((m) => m.key === k)), user.keyHash];
  const active = approvedBy.length >= view.threshold;
  const updated = await update({ stage: active ? "active" : "accepted", approvedBy });
  if (active) await announceActive(updated, view);
}

async function announceActive(r: Agreement, view: AccountView) {
  await Promise.allSettled(
    [r.payee!, ...view.members.map((m) => m.key)].map((key) =>
      notify({
        network: view.network,
        project: view.slug,
        recipientKey: key,
        kind: "pay-active",
        item: r.id,
        title: "Payroll active · " + view.name,
        body: r.terms.name + " · " + r.terms.role,
        href: key === r.payee ? myPay(view.network) : payroll(r),
      }),
    ),
  );
}

// Only activate a new wallet after the recipient change is confirmed AND in force.
async function reconcile(r: Agreement, view: AccountView) {
  if (r.stage !== "pending" || !r.changeId) return r;
  const payment = await refreshPayment(view.network, r.changeId);
  const active = payment?.state === "confirmed" && view.payees.some((p) => p.address === r.address);
  if (!active && !retryable.includes(payment?.state ?? "")) return r;
  const { db } = await getDb();
  const [updated] = await db
    .update(people)
    .set({ stage: active ? "active" : "accepted", changeId: active ? r.changeId : null, revision: r.revision + 1 })
    .where(and(eq(people.id, r.id), eq(people.revision, r.revision), eq(people.stage, "pending")))
    .returning();
  if (active && updated) {
    await settleTransfer(updated);
    await announceActive(updated, view);
  }
  return updated ?? r;
}
export async function roster(view: AccountView, key?: string) {
  const { db } = await getDb();
  const rows = await db
    .select()
    .from(people)
    .where(and(where(view.network, view.slug), key ? eq(people.payee, key) : undefined))
    .orderBy(desc(people.createdAt));
  const current = await Promise.all(rows.map((r) => reconcile(r, view)));
  const held = await db
    .select({ id: requests.id, previous: requests.subject, stage: people.stage })
    .from(requests)
    .innerJoin(people, eq(people.id, requests.id))
    .where(
      and(
        eq(requests.kind, "wallet-change"),
        eq(requests.phase, "sent"),
        eq(requests.network, view.network),
        eq(requests.project, view.slug),
      ),
    );
  const history = current.length
    ? await db
        .select({ cycle: payCycles, item: payments })
        .from(payCycles)
        .innerJoin(payments, eq(payCycles.payment, payments.id))
        .where(
          inArray(
            payCycles.agreement,
            current.map((r) => r.id),
          ),
        )
        .orderBy(desc(payCycles.due))
    : [];
  return current.map((r) => {
    const lines = history.filter((h) => h.cycle.agreement === r.id && !retryable.includes(h.item.state));
    const pending = lines.find((h) => h.item.state !== "confirmed")?.item;
    const last = lines.find((h) => h.item.state === "confirmed")?.cycle.due ?? null;
    const timing = dueNow(r.terms, last, today());
    const approved = view.payees.some((p) => p.address === r.address);
    const transfer = held.find((x) => x.previous === r.id);
    const eligible = !transfer && r.stage === "active" && approved && !pending && timing.dates.length > 0;
    const paid = [...new Map(lines.filter((h) => h.item.state === "confirmed").map((h) => [h.item.id, h])).values()].map((h) => {
      const slip = payslipsFor(view.network, paymentView(h.item), view.addresses.wallet, r.payee ?? undefined, false).find(
        (s) => s.address === r.address,
      );
      return { id: h.item.id, date: h.cycle.due, output: slip?.index, amount: slip?.amount, rate: h.cycle.rate };
    });
    return {
      row: r,
      transfer,
      approved,
      eligible,
      timing,
      pending: pending ? { id: pending.id, state: pending.state } : null,
      paid,
    };
  });
}
export type PersonPay = Awaited<ReturnType<typeof roster>>[number];

export async function payTasks(n: Network, key: string): Promise<NeedsYou[]> {
  const { db } = await getDb();
  const rows = await db
    .select()
    .from(people)
    .where(and(eq(people.network, n), eq(people.stage, "accepted")));
  const tasks: NeedsYou[] = [];
  for (const r of rows) {
    if (r.approvedBy.includes(key)) continue;
    const project = await projectRow(n, r.project);
    if (!project || (project.people as Record<string, { role: string }> | null)?.[key]?.role !== "signer") continue;
    const { view } = await loadProject(project);
    if (view.closed || !view.members.some((m) => m.key === key)) continue;
    tasks.push({
      id: r.id,
      project: r.project,
      projectName: view.name,
      projectColor: view.color,
      number: 0,
      kind: "payee",
      place: "pay",
      reason: "New payee to approve · " + r.terms.name,
      payouts: [{ label: r.terms.name, unit: r.terms.token.unit, amount: r.terms.amount }],
      signed: r.approvedBy.length,
      needed: view.threshold,
      validUntil: 0,
      state: "review",
      signedBy: [],
      caps: [],
      step: { href: payroll(r) + "?review=" + r.id, button: "Review pay terms" },
    });
  }
  return tasks;
}
export async function payFor(key: string, n: Network) {
  const { db } = await getDb();
  const [signed, named, submitted] = await Promise.all([
    db
      .selectDistinct({ slug: people.project })
      .from(people)
      .where(and(eq(people.network, n), eq(people.payee, key))),
    db
      .select({ slug: accounts.slug })
      .from(accounts)
      .where(and(eq(accounts.network, n), eq(accounts.state, "open"), sql`${accounts.keys} @> ${JSON.stringify([key])}::jsonb`)),
    db
      .selectDistinct({ slug: requests.project })
      .from(requests)
      .where(and(eq(requests.network, n), eq(requests.owner, key), inArray(requests.kind, ["invoice", "contract"]))),
  ]);
  const projects = [...new Set([...signed, ...submitted, ...named].map((row) => row.slug))];
  const groups = await Promise.all(
    projects.map(async (slug) => {
      const project = await projectRow(n, slug);
      if (!project) return null;
      const { view } = await loadProject(project);
      const recipients = view.payees.filter((person) => person.key === key);
      if (!recipients.length && !signed.some((x) => x.slug === slug) && !submitted.some((x) => x.slug === slug)) return null;
      await freshPayments(n, slug);
      const [agreements, work, items, contracts] = await Promise.all([
        roster(view, key),
        records(n, slug, "invoice"),
        db
          .select()
          .from(payments)
          .where(and(eq(payments.network, n), eq(payments.project, slug), inArray(payments.kind, ["payment", "vesting", "grant"])))
          .orderBy(desc(payments.createdAt)),
        records(n, slug, "contract"),
      ]);
      const invoices = work
        .filter((w) => w.owner === key)
        .map((w) => {
          const a = w.payload as Invoice;
          return {
            id: w.id,
            reference: (a.adjustment ? a.adjustment + " · " : "") + a.reference,
            amount: money(a.token.unit, a.amount, a.token).text,
            status: statusOf(w.phase, w.payment, items.find((s) => s.id === w.payment)?.state, a.due),
            payment: w.payment,
          };
        });
      const history = items.flatMap((item) => {
        if (item.kind !== "payment" || item.state !== "confirmed") return [];
        const lines = payslipsFor(n, paymentView(item), view.addresses.wallet, key, false);
        return lines.map((line) => ({
          id: item.id,
          output: line.index,
          date: today(+(item.confirmedAt ?? item.createdAt)),
          reason: item.reason,
          amount: money(
            line.unit,
            line.amount,
            view.tokens.find((t) => t.unit === line.unit),
          ).text,
          rate: agreements.flatMap((x) => x.paid).find((x) => x.id === item.id)?.rate,
          file: contracts.find((c) => c.payment === item.id && c.owner === key)?.id,
          invoice: invoices.find((a) => a.payment === item.id)?.id,
        }));
      });
      const files = contracts
        .filter((c) => c.owner === key)
        .flatMap((c) => {
          const tx = items.find((i) => i.id === c.payment && i.state === "confirmed");
          return tx
            ? [{ id: c.id, payment: tx.id, title: tx.reason, hash: c.fingerprint, date: today(+(tx.confirmedAt ?? tx.createdAt)) }]
            : [];
        });
      const scheduled = items.some(
        (i) =>
          i.kind === "vesting" &&
          i.state === "confirmed" &&
          decodeAddress(String((i.detail as { recipient?: string }).recipient ?? ""))?.paymentHash === key,
      );
      const streams = scheduled
        ? await (
            await import("./vesting")
          )
            .schedulesOf(project)
            .then(({ found }) =>
              found
                .filter((x) => x.view.recipient.key === key)
                .map(({ view: s }) => ({
                  id: s.id,
                  kind: s.kind,
                  end: today(s.end),
                  available: money(
                    s.unit,
                    s.claimable,
                    view.tokens.find((t) => t.unit === s.unit),
                  ).text,
                  total: money(
                    s.unit,
                    s.total,
                    view.tokens.find((t) => t.unit === s.unit),
                  ).text,
                })),
            )
            .catch(() => null)
        : [];
      return {
        slug,
        name: view.name,
        logo: project.logo,
        rows: agreements,
        history,
        files,
        streams,
        invoices,
        needed: view.threshold,
        canRequest: !view.closed && !!recipients.length,
        totals: recipients.flatMap((person) => person.totals),
        tokens: view.tokens,
        addresses: recipients.map((person) => person.address),
      };
    }),
  );
  return groups.filter((project) => project !== null);
}

export function runFile(
  n: string,
  p: string,
  lines: { agreement: string; dates: string[]; address: string; unit: string; amount: string }[],
) {
  return JSON.stringify({
    version: 1,
    network: n,
    project: p,
    lines: lines.map(({ agreement, dates, address, unit, amount }) => [agreement, dates, address, unit, amount]),
  });
}
export async function makeRun(
  n: Network,
  p: string,
  selection: { id: string; amount: string; through: string }[],
  signers: string[],
  payer: PayerInput,
) {
  const { view, user } = await signer(n, p, payer);
  const rows = await roster(view);
  const included = rows.filter((x) =>
    selection.some((s) => s.id === x.row.id && s.amount === x.timing.amount && s.through === x.timing.dates.at(-1)),
  );
  if (
    !included.length ||
    included.length !== selection.length ||
    included.some((x) => !x.eligible || signers.includes(x.row.payee!))
  )
    throw Error("Pay dates or eligibility changed. Review the due list again.");
  const lines = included.map((x) => ({
    agreement: x.row.id,
    dates: x.timing.dates,
    address: x.row.address!,
    unit: x.row.terms.token.unit,
    amount: x.timing.amount,
  }));
  const evidence = { kind: "file" as const, sha256: hash(runFile(n, p, lines)) };
  const rate = await adaPrice(n);
  const result = await draftPayment(
    n,
    p,
    user,
    {
      payouts: lines.map(({ address, unit, amount }, i) => ({ address, unit, amount, label: included[i].row.terms.name })),
      reason: "Payroll · " + today() + " · " + evidence.sha256.slice(0, 8),
      signers,
      evidence,
    },
    payer,
    undefined,
    { lines, rate },
  );
  if (!result.ok) throw Error(result.refusal.message);
  return "/" + n + "/sign/" + result.payment.id;
}

export async function payrollLanded(payment: PaymentRow) {
  const { db } = await getDb();
  const n = payment.network as Network;
  const rows = await db
    .select({ r: people })
    .from(payCycles)
    .innerJoin(people, eq(people.id, payCycles.agreement))
    .where(eq(payCycles.payment, payment.id));
  const project = await projectRow(n, payment.project);
  if (!project) return;
  const { view } = await loadProject(project);
  const slips = payslipsFor(n, paymentView(payment), view.addresses.wallet, payment.drafterKey, true);
  for (const { r } of new Map(rows.map((x) => [x.r.id, x])).values()) {
    const slip = slips.find((s) => s.address === r.address);
    if (!slip || !r.payee) continue;
    await notify({
      network: n,
      project: r.project,
      recipientKey: r.payee,
      kind: "payslip",
      item: payment.id,
      title: "Payslip ready · " + project.name,
      body: "Your payroll payment is confirmed. Open My pay to check the receipt and download your payslip.",
      href: myPay(n),
    });
  }
}
