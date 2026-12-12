import "server-only";
import { eq, and, ne, desc, or, isNull, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { requests, payments } from "../db/schema";
import type { NeedsYou } from "./home";
import { loadProject, projectRow } from "./accounts";
import type { Network } from "../networks";
import { type Invoice, type Delivery, type GrantPlan, statusOf } from "../business";
import type { Entry } from "./portfolio";

export async function pendingWork(network: Network, key: string): Promise<NeedsYou[]> {
  const { db } = await getDb();
  const data = await db
    .select({ row: requests, state: payments.state })
    .from(requests)
    .leftJoin(payments, eq(payments.id, requests.payment))
    .where(
      and(
        eq(requests.network, network),
        ne(requests.phase, "declined"),
        inArray(requests.kind, ["invoice", "delivery", "proposal"]),
        or(isNull(requests.payment), inArray(payments.state, ["discarded", "stale", "expired", "failed"])),
      ),
    );
  const result: NeedsYou[] = [];
  const candidates = data.filter(({ row }) => {
    if (row.kind === "invoice" || row.kind==="proposal") return true;
    const d = row.payload as Delivery;
    return (d.reviewers.includes(key) || d.arbiter === key) && d.deadline > Date.now();
  });
  for (const project of new Set(candidates.map((d) => d.row.project))) {
    const account = await projectRow(network, project);
    if (!account || account.state !== "open") continue;
    const view = await loadProject(account)
      .then((a) => a.view)
      .catch(() => null);
    if (!view) continue;
    for (const { row, state } of candidates.filter((d) => d.row.project === project)) {
      const proposal = row.kind==="proposal";
      if(proposal){
        if(!view.members.some(m=>m.key===key))continue;
        const data = row.payload as import("./access").Proposal;
        result.push({
          id:row.id,project,projectName:view.name,projectColor:view.color,number:0,kind:"proposal",place:"pay",
          reason:data.author+" proposes paying "+data.label,payouts:[{unit:"lovelace",amount:data.amount,label:data.label}],
          signed:0,needed:view.threshold,validUntil:0,state:"review",signedBy:[],caps:[],
          step:{href:"/"+network+"/"+project+"/members#"+row.id,button:"Review proposal"}
        });
        continue;
      }
      const invoice = row.kind === "invoice",
        a = row.payload as Invoice,
        d = row.payload as Delivery;
      if (invoice ? !view.members.some((m) => m.key === key) : !d.reviewers.includes(key) && d.arbiter !== key) continue;
      const status = statusOf(row.phase, row.payment, state ?? undefined, a.due);
      if (status !== "Sent" && status !== "Overdue") continue;
      const href = "/" + network + "/" + project + "/pay/" + (invoice ? "invoices?id=" + row.id : "milestones?id=" + d.grant);
      result.push({
        id: row.id,
        project,
        projectName: view.name,
        projectColor: view.color,
        number: 0,
        kind: row.kind,
        place: "pay",
        reason: invoice ? (a.adjustment ? a.adjustment+" · " : "Invoice ") + a.reference + " · " + a.label : "Milestone evidence · Tranche " + (d.index + 1),
        payouts: invoice ? [{ unit: a.token.unit, amount: a.amount, label: a.label }] : [],
        signed: 0,
        needed: 0,
        validUntil: invoice ? Date.parse(a.due) + 86400000 : d.deadline,
        state: "review",
        signedBy: [],
        caps: [],
        step: { href, button: invoice ? (status === "Overdue" ? "Review overdue invoice" : "Review invoice") : "Review evidence" },
      });
    }
  }
  return result;
}
export async function myWork(network: Network, key: string): Promise<Entry[]> {
  const { db } = await getDb();
  const data = await db
    .select({ row: requests, state: payments.state })
    .from(requests)
    .leftJoin(payments, eq(payments.id, requests.payment))
    .where(and(eq(requests.network, network), eq(requests.kind, "invoice"), eq(requests.owner, key)))
    .orderBy(desc(requests.createdAt));
  const grants = await db
    .select({ id: payments.id, project: payments.project, detail: payments.detail })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.kind, "grant"), eq(payments.state, "confirmed")));
  const result: Entry[] = data.map(({ row, state }) => {
    const a = row.payload as Invoice;
    return {
      title: "Invoice " + a.reference,
      line: row.project + " · Due " + a.due,
      value: statusOf(row.phase, row.payment, state ?? undefined, a.due),
      href: "/" + network + "/" + row.project + "/pay/invoices?id=" + row.id,
    };
  });
  for (const item of grants) {
    const a = item.detail as GrantPlan;
    if (a.owner === key || a.reviewers.includes(key) || a.arbiter === key)
      result.push({
        title: a.title,
        line: item.project,
        value: a.owner === key ? "Vendor" : a.arbiter === key ? "Arbiter" : "Reviewer",
        href: "/" + network + "/" + item.project + "/pay/milestones?id=" + item.id,
      });
  }
  return result;
}
