import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db";
import { payments, operations } from "../db/schema";
import {reserveQuote} from "./minswap";
import { holdings } from "./token-distribution";
import { decodeAddress } from "../address";
import { quantity } from "../format";
import { itemTitle } from "../item-words";
import type { Network } from "../networks";
import { allProjects, loadProject } from "./accounts";
import { governOf, governView, type ProposalView } from "./govern";
import { listPayments } from "./payments";
import { publicActivity, type RecordItem } from "./public-activity";
import { adaPrice } from "./prices";
import type { ClaimEffect } from "./campaigns";

export type Listing = { demonstration?:boolean; logo?:string|null; name: string; slug: string; color: string | null; signer: boolean; dao: boolean };
export type Issue = {
  logo?:string;
  project: Listing;
  name: string;
  ticker: string;
  supply: string;
  unit: string | null;
  at: number;
  id: string;
  hash: string;
  distributed: boolean;
  wallets: number|null;
  adaPerToken:number|null;
};
export type Decision = {
  project: Listing;
  id: string;
  title: string;
  status: string;
  at: number;
  deadline: number | null;
  requiredYes?: string;
  reached?: number;
  leading?: "Yes"|"No"|"Tie";
  yes: string | null;
  no: string | null;
  token: string | null;
  support: number | null;
  detail: string;
};

export async function directory(network: Network, key?: string) {
  const rows = (await allProjects(network)).filter((row) => row.state === "open");
  const accounts: Listing[] = rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    color: row.color,
    logo:row.logo,
    demonstration: network==="preprod" && ((row.setup as {purpose?:string})?.purpose??"").startsWith("Preprod demonstration"),
    dao: row.template === "community" && !!governOf(row).dao,
    signer: !!key && (row.people as Record<string, { role: string }>)?.[key]?.role === "signer",
  }));
  return { rows, accounts };
}
async function settledItems(network: Network) {
  const { db } = await getDb();
  return db
    .select({
      id: payments.id,
      slug: payments.project,
      kind: payments.kind,
      number: payments.number,
      payouts:payments.payouts,
      hash: payments.txHash,
      at: payments.confirmedAt,
    })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.state, "confirmed")))
    .orderBy(desc(payments.confirmedAt));
}
export async function issues(network: Network, { accounts, rows }: Awaited<ReturnType<typeof directory>>) {
  const settled = await settledItems(network);
  const issued: Issue[] = [];
  const plans: string[] = [];
  for (const [index, row] of rows.entries()) {
    const project = accounts[index];
    const { token, handout } = governOf(row);
    const receipt=token?.issuance;
    const mint = settled.find((p) => p.slug === row.slug && p.kind === "launch") ??
      (receipt&&/^[a-f0-9]{64}$/.test(receipt.hash)?{at:new Date(receipt.at),id:"",hash:receipt.hash}:null);
    if (!token || !mint) {
      if (project.signer && token) plans.push(row.slug);
      continue;
    }
    const { name, ticker, supply, decimals } = token.terms;
    issued.push({
      project,
      logo:token.terms.logo,
      name,
      ticker,
      unit: token.unit ?? null,
      supply: quantity(supply, decimals),
      at: mint.at?.getTime() ?? 0,
      id: mint.id,
      hash: mint.hash,
      wallets: null,
      adaPerToken:null,
      distributed: !!receipt?.distribution || (!!handout && settled.some((x) => x.slug === row.slug && x.id === handout)),
    });
  }
  // Keep the board bounded. Older issues still have a dedicated distribution page.
  const recent=issued.sort((a,b)=>b.at-a.at).slice(0,10);
  await Promise.all(recent.map(async entry=>{
    if(!entry.unit)return;
    const row=rows.find(x=>x.slug===entry.project.slug);
    const token=row && governOf(row).token;
    if(!token)return;
    const [current,pair]=await Promise.all([holdings(network,entry.unit,String(token.terms.supply)).catch(()=>null),reserveQuote(network,entry.unit,token.terms.decimals).catch(()=>null)]);
    if(pair)entry.adaPerToken=pair.adaPerToken;
    if(!current)return;
    entry.wallets=new Set(current.flatMap(h=>{
      const a=decodeAddress(h.address);
      return a?.keyPayment?[a.paymentHash]:[];
    })).size;
    if(entry.wallets>0)entry.distributed=true;
  }));
  return { issued: issued.sort((a, b) => b.at - a.at), plans };
}

function decision(project: Listing, p: ProposalView, token: { ticker: string; decimals: number } | null): Decision {
  // Match the detail page. Once counting starts, pending ballots have not
  // contributed to the enforceable result and must not inflate it.
  const pending = p.ended || p.phase==="counting" || p.phase==="decided" ? [] : p.uncounted;
  const weight = (option: number, base: string) =>
    pending.reduce((s, v) => (v.option === option ? s + BigInt(v.stake) : s), BigInt(base));
  const yes = weight(0, p.counted.yes),
    no = weight(1, p.counted.no);
  const status =
    p.ended?.how === "executed"
      ? "Executed"
      : p.ended
        ? "Closed"
        : {
            draft: "Gathering support",
            missed: "Missed threshold",
            voting: "Voting",
            closing: "Voting ended",
            counting: "Counting",
            decided: p.outcome.carries && p.outcome.winner === 0 ? "Passed" : "Rejected",
          }[p.phase];
  const deadline = p.ended
    ? null
    : p.phase === "draft"
      ? p.bounds.draftEnd
      : p.phase === "voting"
        ? p.bounds.votingEnd
        : p.phase === "counting"
          ? p.bounds.tallyEnd
          : null;
  const show = token && p.phase !== "draft" && p.phase !== "missed";
  return {
    project,
    id: p.id,
    title: p.title,
    status,
    deadline,
    at: p.ended?.at ?? p.bounds.start,
    leading: yes===no?"Tie":yes>no?"Yes":"No",
    ...(show ? {requiredYes: quantity(p.thresholds.execute, token.decimals),
      reached: BigInt(p.thresholds.execute)>0n?Math.min(100,Number(yes*10000n/BigInt(p.thresholds.execute))/100):100} : {}),
    yes: show ? quantity(yes, token.decimals) : null,
    no: show ? quantity(no, token.decimals) : null,
    token: token?.ticker ?? null,
    support: show && yes + no > 0n ? Number((yes * 10000n) / (yes + no)) / 100 : null,
    detail:
      p.phase === "draft" && token
        ? quantity(p.cosigned, token.decimals) + " " + token.ticker + " backing"
        : p.pays.length + " " + (p.pays.length === 1 ? "payment" : "payments"),
  };
}
export async function decisions(network: Network, { accounts, rows }: Awaited<ReturnType<typeof directory>>) {
  const motions: Decision[] = [],
    missing: Listing[] = [];
  // Each DAO reads several script addresses. Bound concurrency on shared public providers.
  for (const [index, row] of rows.entries()) {
    const project = accounts[index];
    if (!project.dao) continue;
    try {
      const [{ loaded, view }, items] = await Promise.all([loadProject(row), listPayments(network, row.slug)]);
      const g = await governView(network, row, loaded, view, items);
      for (const p of g.proposals) motions.push(decision(project, p, g.token));
      for (const p of g.ended) {
        if (g.proposals.some((o) => o.id === p.id)) continue;
        motions.push(
          p.view
            ? decision(project, p.view, g.token)
            : {
                project,
                id: p.id,
                title: p.title,
                at: p.at,
                status: p.how === "executed" ? "Executed" : "Closed",
                deadline: null,
                support: null,
                yes: null,
                no: null,
                token: null,
                detail: "Decision recorded",
              },
        );
      }
    } catch {
      missing.push(project);
    }
  }
  return { motions: motions.sort((a, b) => Number(b.status === "Voting") - Number(a.status === "Voting") || b.at - a.at), missing };
}
export type { RecordItem } from "./public-activity";
export async function publicRecords(network: Network,projects:Awaited<ReturnType<typeof directory>>) {
  const { db } = await getDb();
  const [shared, wallet] = await Promise.all([
    settledItems(network),
    db
      .select({
        slug: operations.project,
        hash: operations.hash,
        kind: operations.kind,
        at: operations.confirmedAt,
        effect: operations.effect,
      })
      .from(operations)
      .where(and(eq(operations.network, network), eq(operations.state, "confirmed"))),
  ]);
  const {transferLines,movementSummary}=await import("./explorer");
  const payouts=new Map(shared.map(r=>[r.hash,transferLines(r.payouts)]));
  for(const op of wallet){
    const e=op.effect as ClaimEffect|import("./vesting").ScheduleEffect|null;
    if(e?.area==="rewards")payouts.set(op.hash,transferLines(e.lines.map(l=>({address:e.address,amount:l.paid,unit:l.unit}))));
    if(e?.area==="schedule"&&"released" in e)payouts.set(op.hash,transferLines([{address:e.destination,unit:e.unit,amount:e.released}]));
  }
  const describe=await movementSummary(network,projects.rows,[...payouts.values()].flat().map(x=>x.unit));
  const entries: RecordItem[] = shared.map((r) => ({
    slug: r.slug,
    hash: r.hash,
    title: itemTitle(r.kind, r.number),
    at: r.at?.getTime() ?? 0,
    outputs: [],
    kind: "account",
    signId: r.id,
  }));
  for (const op of wallet) {
    const outputs = op.kind === "campaign-claim" ? (op.effect as ClaimEffect).lines.map((l) => l.outputIndex) : [];
    const title = outputs.length ? "Reward claim" : op.kind.replace(/-/g, " ").replace(/^./, (s) => s.toUpperCase());
    entries.push({ slug: op.slug, hash: op.hash, title, at: op.at?.getTime() ?? 0, outputs, kind: op.kind === "campaign-claim" ? "reward" : "wallet" });
  }
  for(const item of entries)item.movement=describe(item.slug,payouts.get(item.hash)??[]);
  return publicActivity(network, entries, network === "mainnet" ? (await adaPrice(network))?.adaUsd ?? null : null);
}
