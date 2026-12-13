// Changes with notice, as far as this stage's paths need them (ACC-10 depth is S05). A change
// proposes new terms, and the settings they derive from (payees, deposits), as an item the signers'
// threshold approves. Once it lands, its state is the chain's: waiting its notice → ready to apply
// (the overseers sign when the account has them, anyone otherwise) → rules to swap (anyone) → in
// force. The project's stored ref moves to the new one only once the wallet runs the new rules:
// loading with the old ref keeps working until then, building with it after the swap would not.

import "server-only";
import { and, desc, eq } from "drizzle-orm";
import type { Loaded } from "yakusoku-off-chain";
import { type DraftPayee } from "../draft";
import { decodeAddress } from "../address";
import { parseAmount } from "../format";
import { recipientIssues } from "../recipients";
import { getDb } from "../db";
import { payments, projects, departures } from "../db/schema";
import type { Network } from "../networks";
import { type AccountView, invalidate, loadProject, type Person, projectRow, type ProjectRow } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { type BuiltItem, type PaymentRow, storeItem } from "./payments";
import { publishApp } from "./app-events";
import { lastFeeOf } from "./chain-actions";

type Settings = { payees?: string[] | null; deposits?: [string, string[]][] };

export type RuleReview = {
  account: string;
  what: string;
  stage: "apply" | "swap";
  removed: string[];
  added: string[];
  previousBuild: boolean;
  registrationDelta?: string;
};

function reviewChange(loaded:Loaded,account:string,what:string,stage:RuleReview["stage"]):RuleReview {
  const current=loaded.wallet?.datum;
  const old=[...(current?.spenders??[]),...(current?.depositors??[])].map(r=>r.scriptHash);
  const terms=stage==="apply"? loaded.terms.pending:loaded.terms.record;
  if(!terms) throw new Error("Refresh to check the approved account rules.");
  const next=[...terms.rules,...terms.depositors];
  const removed=old.filter(h=>!next.includes(h));
  const added=next.filter(h=>!old.includes(h));
  const available=[...loaded.scripts.spenders,...loaded.scripts.depositors];
  return {account,what,stage,removed,added,previousBuild:removed.some(h=>!available.some(rule=>rule.hash===h))};
}

export type ChangeDetail = {
  adaCap?:{before:string|null;after:string};
  signerSet?: {members:string[]; threshold:number; addresses:Record<string,string>; previous:string[]};
  previousBuild?: boolean;
  /** The change in one sentence: "Add Kofi's card as a payee". */
  what: string;
  /** The settings the new terms derive from. */
  settings: Settings;
  /** Terms fields set directly (the mode). */
  terms?: { mode?: { kind: "team" } | { kind: "company" } | { kind: "community"; daoExecute: string } };
  /** Labels to add for new payees. */
  people?: Record<string, Person>;
  /** What started it, so its place can show it: a card, the governance setup. */
  recipients?: DraftPayee[];
  priorPayees?: string[];
  purpose?: {kind:"operating-mode"} | {kind:"spending-limit"} | {kind:"signers"} | {kind:"minswap"} | {kind:"recipients"} | {kind:"membership";season:string;name:string} | { kind: "card"; card: string } | { kind: "govern-token" } | { kind: "govern-switch" };
  /**
   * What the change puts in force, frozen when it is drafted: the rules and depositors the new
   * terms list, their mode, and the ref the project moves to. Its state is judged against this,
   * never against whatever ref the project holds by then.
   */
  target?: { rules: string[]; depositors: string[]; mode: string; ref: unknown };
};

const sortedJoin = (xs: readonly string[]) => [...xs].sort().join();

export type ChangeState =
  | { s: "collecting"; item: PaymentRow; applyAfter: number }
  | { s: "waiting"; item: PaymentRow; applyAfter: number }
  | { s: "apply"; item: PaymentRow; needsOverseers: boolean; overseers: string[]; overseerThreshold: number }
  | { s: "swap"; item: PaymentRow; publish:boolean }
  | { s: "in-force"; item: PaymentRow }
  | { s: "lost"; item: PaymentRow };

/**
 * The item as a built transaction, in the shape `storeItem` takes. Its window is the body's own;
 * a body with no upper bound never expires on chain, so the item doesn't either (`openEnded`):
 * only something it depends on being spent ends it.
 */
export function asItem(tx: unknown, from: number): BuiltItem {
  const t = tx as BuiltItem["tx"] & { fee: bigint; validity?: { from?: number; until?: number } };
  return { tx: t, fee: t.fee, from: t.validity?.from ?? from, until: t.validity?.until ?? openEnded };
}

/** Far enough ahead to mean "no deadline" in a timestamp column. */
const openEnded = Date.UTC(2100, 0, 1);

/**
 * How long the signers get to sign a change. The notice counts from the end of this window, so it
 * is kept short: one signer signs at once; several get an hour.
 */
export function signingWindow(threshold: number, horizonMs: number) {
  return Math.min(horizonMs, threshold <= 1 ? 10 * 60_000 : 60 * 60_000);
}

/** The next ref and terms a change would put in force. */
async function nextOf(loaded: Loaded, ref: ProjectRow["ref"], d: ChangeDetail) {
  const { accountWith, ADA } = await offchain();
  const next = accountWith(ref as never, d.settings as never);
  const terms = {
    ...loaded.terms.record,
    ...(d.terms ?? {}),
    ...(d.adaCap?{assets:loaded.terms.record.assets.map(a=>a.asset.policy===""?{...a,cap:BigInt(d.adaCap!.after)}:a)}:{}),
    ...(d.recipients ? {payees: [
      ...loaded.terms.record.payees,
      ...d.recipients.filter(p=>p.total).map(p=>({
        payee:{kind:"key" as const, hash:decodeAddress(p.address)!.paymentHash},
        asset:ADA,total:parseAmount(p.total,6)!
      })),
    ]} : {}),
    rules: next.scripts.spenders.map((x) => x.hash),
    depositors: next.scripts.depositors.map((x) => x.hash),
  };
  return { next, terms };
}

/** The signers propose a change; it waits the notice once it lands. */
export async function draftChange(
  network: Network,
  slug: string,
  drafter: { keyHash: string; address: string },
  detail: ChangeDetail,
  signers: string[],
  payerInput: PayerInput,
  agreement?: {id:string;revision:number},
): Promise<PaymentRow> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  if (!loaded.signers.members.includes(drafter.keyHash)) throw new Error("Only the account's signers propose changes.");
  if (loaded.signers.pending) throw Error("Finish the pending signer change first.");
  if (loaded.terms.pending) throw new Error("A change to the terms is already waiting its notice. Apply it first.");
  if(detail.purpose?.kind==="operating-mode"){
    const next=detail.terms?.mode?.kind;
    if(view.closed||view.paused||view.mode==="community"||!next||next==="community"||next===view.mode)
      throw Error("Refresh this account before changing who runs it.");
    if(view.noticeMs<=0)throw Error("Changing how this account runs requires a notice period.");
  }
  if(detail.adaCap){
    const limit=view.limits.find(a=>a.unit==="lovelace");
    if(!limit || view.paused || view.closed || view.mode==="community")throw Error("Open an active team or company with a spending period.");
    if(detail.adaCap.before!==limit.cap)throw Error("The cap changed. Review the latest amount.");
    if(detail.adaCap.after===limit.cap)throw Error("Enter a different limit.");
    if(!/^[1-9][0-9]{0,16}$/.test(detail.adaCap.after)||BigInt(detail.adaCap.after)>45000000000000000n)throw Error("Enter a valid positive ADA limit.");
    if(BigInt(detail.adaCap.after)<BigInt(limit.spent))throw Error("Choose a limit at least as high as spending this period.");
  }
  if(detail.signerSet){
    const change=detail.signerSet;
    if(view.closed||view.paused||view.mode==="community")throw Error("Use an active team or company.");
    if(change.members.length>12||new Set(change.members).size!==change.members.length||!Number.isSafeInteger(change.threshold)||change.threshold<1||change.threshold>change.members.length)throw Error("Choose distinct wallets and a threshold from 1 to the number of signers.");
    if(view.limits.some(l=>l.tiers.some(t=>t.needs!=="overseers"&&Number(t.needs)>change.members.length)))
      throw Error("The signer list would be too small to meet a spending tier.");
    if(change.members.some(k=>loaded.control.record.overseers.includes(k)))throw Error("An overseer must be independent of the signers.");
    if(sortedJoin(change.previous)!==sortedJoin(loaded.signers.members))throw Error("The signers changed. Refresh before continuing.");
    if(change.threshold===loaded.signers.threshold&&sortedJoin(change.members)===sortedJoin(loaded.signers.members))throw Error("The signer list and threshold are unchanged.");
  }
  if(detail.purpose?.kind==="recipients"){
    const listed=view.ref.settings.payees;
    if(!listed || view.mode==="community") throw new Error("The community chooses recipients by proposal.");
    if(view.paused||view.closed) throw new Error("This account is not active.");
    if(!Array.isArray(detail.recipients)||!detail.recipients.length) throw new Error("Choose at least one new recipient.");
    const recipients=detail.recipients.map(r=>({label:r.label.trim(),address:r.address.trim(),total:r.total.trim()}));
    const known=[...view.payees.map(p=>p.key), ...loaded.terms.record.payees.map(p=>p.payee.hash)];
    const issue=recipientIssues(recipients,known,network,view.overseers.map(o=>o.key)).flatMap(r=>Object.values(r)).find(Boolean);
    if(issue) throw new Error(issue);
    // Assemble the complete list from the current account, never a browser snapshot.
    detail={
      purpose:{kind:"recipients"},recipients,priorPayees:listed,
      what:recipients.length===1?"Approve "+recipients[0]!.label+" as a recipient":"Approve "+recipients.length+" new recipients",
      settings:{payees:[...listed,...recipients.map(r=>r.address)]},
      people:Object.fromEntries(recipients.map(r=>[r.address,{label:r.label,role:"payee"}])),
    };
  }
  const open = await openChange(network, slug);
  if (open && (open.s === "collecting" || open.s === "waiting" || open.s === "apply" || open.s === "swap"))
    throw new Error("Another change is still on its way. Finish it first.");
  const picked = [...new Set([drafter.keyHash, ...signers])].filter((k) => loaded.signers.members.includes(k));
  if (picked.length < loaded.signers.threshold) throw new Error(`Pick ${loaded.signers.threshold} signers, yourself among them.`);
  const chain = await getChain(network);
  const from = await buildFrom(network);
  const { buildProposal } = await offchain();
  const { next, terms } = await nextOf(loaded, row.ref, detail);
  const actual = loaded.wallet?.datum.spenders;
  const previousBuild = actual?.some(entry=>!loaded.scripts.spenders.some(s=>s.hash===entry.scriptHash));
  if(previousBuild){
    const {walletRules}=await offchain();
    walletRules(loaded);
    detail={...detail,previousBuild:true};
  }
  const payer = await payerFor(network, payerInput);
  // A proposal must land within its window; the notice counts from the window's end.
  const assisted=network==="preprod"&&loaded.signers.threshold===2&&(await (await import("./practice")).practiceKeys(picked.slice(0,2))).size===1;
  const ttl = signingWindow(assisted?1:loaded.signers.threshold, chain.horizonMs);
  const proposed=detail.signerSet;
  const built = await buildProposal(chain.builder, loaded, proposed?{which:"signers",members:proposed.members,threshold:proposed.threshold}:{ which: "terms", terms: terms as never }, picked.slice(0, loaded.signers.threshold), payer, from, ttl);
  const target = { rules: terms.rules, depositors: terms.depositors, mode: (terms.mode as { kind: string }).kind, ref: next.ref };
  return storeItem(
    network,
    slug,
    drafter,
    {
      kind: "change",
      detail: { ...detail, target } as unknown as Record<string, unknown>,
      payouts: [],
      reason: detail.what,
      reads: ["control", "signers", "terms"],
      ask: "a change",
      agreement,
    },
    asItem(built, from),
    loaded,
    view,
  );
}

/** The latest change of this project and where it stands on chain. */
export async function openChange(network: Network, slug: string, loaded?: Loaded): Promise<ChangeState | null> {
  const { db } = await getDb();
  const [item] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, slug), eq(payments.kind, "change")))
    .orderBy(desc(payments.number))
    .limit(1);
  if (!item) return null;
  if (item.state === "collecting" || item.state === "ready" || item.state === "sending") {
    // The notice counts from the end of the signing window (the proposal's upper bound).
    const r = await projectRow(network, slug);
    const notice = r ? (loaded ?? (await loadProject(r)).loaded).scripts.settings.noticeMs : 0;
    return { s: "collecting", item, applyAfter: item.validUntil + notice };
  }
  if (item.state !== "confirmed") return null;
  const row = await projectRow(network, slug);
  if (!row) return null;
  const l = loaded ?? (await loadProject(row)).loaded;
  return stateOf(l, item, row);
}

async function stateOf(loaded: Loaded, item: PaymentRow, row: ProjectRow): Promise<ChangeState> {
  const d = item.detail as unknown as ChangeDetail;
  // A local clock can pass the deadline before the latest block has. Mirror the builder.
  const noticeOver=async(at:number)=>Date.now()>=at && (await chainNow(row.network as Network).catch(()=>-1))>=at;
  if(d.signerSet){
    const match=(r:{members:string[];threshold:number})=>r.threshold===d.signerSet!.threshold&&sortedJoin(r.members)===sortedJoin(d.signerSet!.members);
    const s=loaded.signers;
    if(!s.pending)return match(s)?{s:"in-force",item}:{s:"lost",item}
    if(!match(s.pending))return {s:"lost",item}
    const at=s.applyAfter??0,c=loaded.control.record
    return !(await noticeOver(at))?{s:"waiting",item,applyAfter:at}:{s:"apply",item,needsOverseers:!!c.overseers.length,overseers:c.overseers,overseerThreshold:c.overseerThreshold}
  }
  // Changes drafted before targets were frozen fall back to deriving one from the project's ref.
  const target = d.target ?? (await (async () => {
    const { next, terms } = await nextOf(loaded, row.ref, d);
    return { rules: terms.rules, depositors: terms.depositors, mode: (terms.mode as { kind: string }).kind, ref: next.ref };
  })());
  const capMatches=(t:{assets:{asset:{policy:string};cap:bigint|null}[]})=>!d.adaCap||t.assets.find(a=>a.asset.policy==="")?.cap?.toString()===d.adaCap.after;
  const matches = (t: { assets:{asset:{policy:string};cap:bigint|null}[]; rules: readonly string[]; depositors: readonly string[]; mode: { kind: string } }) =>
    capMatches(t) && sortedJoin(t.rules) === sortedJoin(target.rules) && sortedJoin(t.depositors) === sortedJoin(target.depositors) && t.mode.kind === target.mode;
  const pending = loaded.terms.pending;
  if (pending) {
    // Another change waiting its notice is not this one.
    if (!matches(pending as never)) return { s: "lost", item };
    const at = loaded.terms.applyAfter ?? 0;
    if (!(await noticeOver(at))) return { s: "waiting", item, applyAfter: at };
    const c = loaded.control.record;
    return { s: "apply", item, needsOverseers: c.overseers.length > 0, overseers: c.overseers, overseerThreshold: c.overseerThreshold };
  }
  if (!matches(loaded.terms.record as never)) return { s: "lost", item };
  const running = loaded.wallet
    ? sortedJoin(loaded.wallet.datum.spenders.map((e) => e.scriptHash)) === sortedJoin(target.rules) &&
      sortedJoin(loaded.wallet.datum.depositors.map((e) => e.scriptHash)) === sortedJoin(target.depositors)
    : true;
  if(running)return {s:"in-force",item};
  // The two new rules together exceed the network limit for larger
  // recipient lists. Resolve both via their approved script hashes.
  const wallet=loaded.wallet;
  const changesBoth=wallet &&
    sortedJoin(wallet.datum.spenders.map(e=>e.scriptHash))!==sortedJoin(target.rules)&&
    sortedJoin(wallet.datum.depositors.map(e=>e.scriptHash))!==sortedJoin(target.depositors);
  let publish=false;
  if(changesBoth){
   const {storedScripts}=await offchain();
   const stored=await storedScripts((await getChain(row.network as Network)).provider,loaded.scripts.addresses.store);
   const current=new Set([...wallet.datum.spenders,...wallet.datum.depositors].map(x=>x.scriptHash));
   publish=[...target.depositors,...target.rules].some(hash=>!current.has(hash)&&!stored.has(hash));
  }
  return {s:"swap",item,publish};
}

/**
 * Called after every read of an account: once the wallet runs a confirmed change's rules, the
 * project's ref becomes the new one (and the change's labels are added). Returns true when it moved.
 */
export async function adoptChanges(row: ProjectRow, loaded: Loaded): Promise<boolean> {
  const network = row.network as Network;
  const { db } = await getDb();
  const setup = (row.setup ?? {}) as { adopted?: string[] };
  const [item] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, row.slug), eq(payments.kind, "change"), eq(payments.state, "confirmed")))
    .orderBy(desc(payments.number))
    .limit(1);
  if (!item || setup.adopted?.includes(item.id)) return false;
  const st = await stateOf(loaded, item, row);
  if (st.s !== "in-force") return false;
  const d = item.detail as unknown as ChangeDetail;
  const ref = d.signerSet ? row.ref : d.target?.ref ?? (await nextOf(loaded, row.ref, d)).next.ref;
  const people = { ...((row.people ?? {}) as Record<string, Person>), ...(d.people ?? {}) };
  // Keep the switcher in sync only after the new rule is active.
  const keys = new Set((row.keys ?? []) as string[]);
  for (const address of Object.keys(d.people??{})){
    const person=decodeAddress(address);
    if(person?.keyPayment)keys.add(person.paymentHash);
  }
  if(d.signerSet){
    const payees=new Set(((row.ref as {settings?:{payees?:string[]}}).settings?.payees??[]).map((a:string)=>decodeAddress(a)?.paymentHash))
    for(const key of d.signerSet.previous)if(!d.signerSet.members.includes(key)){
      if(!payees.has(key))keys.delete(key)
      await db.update(departures).set({endedAt:new Date()}).where(and(eq(departures.network,network),eq(departures.project,row.slug),eq(departures.keyHash,key)))
    }
    for(const key of d.signerSet.members)keys.add(key)
  }
  await db
    .update(projects)
    .set({ ref: ref as never, people, keys:[...keys], ...(d.terms?.mode?{template:d.terms.mode.kind}:{}), setup: { ...setup, ...(d.signerSet?{addresses:{...(setup as {addresses?:Record<string,string>}).addresses,...d.signerSet.addresses}}:{}), adopted: [...(setup.adopted ?? []), item.id] } })
    .where(and(eq(projects.network, network), eq(projects.slug, row.slug)));
  invalidate(network, row.slug);
  await publishApp({ kind: "project", network, project: row.slug });
  return true;
}

export async function draftControl(
  network:Network,slug:string,drafter:{keyHash:string;address:string},which:"pause"|"resume",picked:string[],payer:PayerInput
) {
  const row=await projectRow(network,slug);
  if (!row || row.state!=="open") throw Error("Account unavailable.");
  const {loaded,view}=await loadProject(row,{fresh:true});
  if(view.closed || which!==(view.paused?"resume":"pause"))
    throw Error("The account status changed. Check the latest balance and controls.");
  const {overseers,overseerThreshold}=loaded.control.record;
  const members=loaded.signers.members;
  const permitted=which==="pause"?[...members,...overseers]:overseers.length?overseers:members;
  const required=which==="pause"?1:overseers.length?overseerThreshold:loaded.signers.threshold;
  const signers=[...new Set(picked)];
  if (!signers.includes(drafter.keyHash) || !signers.every(key=>permitted.includes(key)) || signers.length!==required)
    throw Error("Choose the required approvers for this account, including yourself.");
  const chain=await getChain(network);
  const {buildControlChange}=await offchain();
  const tx=await buildControlChange(chain.builder,loaded,{kind:which},signers,await payerFor(network,payer));
  const reason=which==="pause"?"Pause outgoing treasury payments":"Resume outgoing treasury payments";
  return storeItem(network,slug,drafter,{
    kind:which,reason,detail:{},payouts:[],reads:["control","signers","terms"],ask:which==="pause"?"an account pause":"resuming payments"
  },asItem(tx,await buildFrom(network)),loaded,view);
}

async function applyContext(network: Network, slug: string) {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const { loaded, view } = await loadProject(row, { fresh: true });
  const active=await openChange(network,slug,loaded)
  if(active?.s!=="apply")throw Error("The displayed change is no longer ready. Refresh to check what is in force.")
  const which=(active.item.detail as ChangeDetail).signerSet?"signers" as const:"terms" as const
  if (!loaded[which].pending) throw new Error("No change is waiting to be applied.");
  const now = await buildFrom(network);
  if (now < (loaded[which].applyAfter ?? 0)) throw new Error("The notice period hasn't passed yet.");
  return { row, loaded, view, now, which };
}

/**
 * Apply a change whose notice has passed, as one wallet's transaction: anyone when the account
 * has no overseers, the overseer when one signature is enough. More overseers sign an item
 * (`draftApply`).
 */
export async function buildApplyTx(network: Network, slug: string, payerInput: PayerInput, signer: string | null) {
  const { loaded, now, row, which } = await applyContext(network, slug);
  const { overseers, overseerThreshold } = loaded.control.record;
  if (overseers.length > 0 && overseerThreshold > 1) throw new Error(`Applying this change takes ${overseerThreshold} overseers' signatures. Start it as an item for them to sign.`);
  if (overseers.length > 0 && (!signer || !overseers.includes(signer))) throw new Error("This account's overseers apply its changes.");
  const chain = await getChain(network);
  const { buildApply } = await offchain();
  const change=await openChange(network,slug,loaded);
  const what=change?.s==="apply"?String((change.item.detail as ChangeDetail).what ?? change.item.reason):"Apply the terms approved on chain";
  const tx=await buildApply(chain.builder, loaded, which, overseers.length > 0 ? [signer!] : [], await payerFor(network, payerInput), now);
  return {...tx,ruleChange:which==="signers"?{account:row.name,what,stage:"apply" as const,added:[],removed:[],previousBuild:false}:reviewChange(loaded,row.name,what,"apply")};
}

/** An overseer starts the apply as an item the overseers' threshold signs. */
export async function draftApply(network: Network, slug: string, drafter: { keyHash: string; address: string }, picked: string[], payerInput: PayerInput): Promise<PaymentRow> {
  const { loaded, view, now, which } = await applyContext(network, slug);
  const { overseers, overseerThreshold } = loaded.control.record;
  if (!overseers.includes(drafter.keyHash)) throw new Error("Only the account's overseers apply its changes.");
  const signers = [...new Set([drafter.keyHash, ...picked])].filter((k) => overseers.includes(k)).slice(0, overseerThreshold);
  if (signers.length < overseerThreshold) throw new Error(`Pick ${overseerThreshold} overseers, yourself among them.`);
  const open = await openChange(network, slug, loaded);
  const chain = await getChain(network);
  const { buildApply } = await offchain();
  const built = await buildApply(chain.builder, loaded, which, signers, await payerFor(network, payerInput), now);
  const what = open ? (open.item.detail as unknown as ChangeDetail).what : "the waiting change";
  return storeItem(
    network,
    slug,
    drafter,
    { kind: "apply", detail: { change: open?.item.id ?? null, what, purpose:(open?.item.detail as ChangeDetail|undefined)?.purpose??null }, payouts: [], reason: `Apply: ${what}`, reads: ["control", which], ask: "applying a change" },
    asItem(built, now),
    loaded,
    view,
  );
}

/** Swap the wallet's rules for the terms in force: anyone. */
export async function buildSwapTx(network: Network, slug: string, payerInput: PayerInput,publish=false) {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  const { loaded } = await loadProject(row, { fresh: true });
  const st = await openChange(network, slug, loaded);
  if (!st || st.s !== "swap") throw new Error("The wallet already runs the terms in force.");
  const { next } = await nextOf(loaded, row.ref, st.item.detail as unknown as ChangeDetail);
  const chain = await getChain(network);
  const {buildRuleSwap,buildStoreScripts,storedScripts}=await offchain();
  const store=loaded.scripts.addresses.store;
  const refs=await storedScripts(chain.provider,store);
  if(publish!==st.publish)throw Error("Refresh the steps. The account’s stored rules changed.");
  if(publish){
   const wallet=loaded.wallet;
   if(!wallet)throw Error("The account is closed.");
   const current=new Set([...wallet.datum.spenders,...wallet.datum.depositors].map(x=>x.scriptHash));
   const approved=new Set([...loaded.terms.record.rules,...loaded.terms.record.depositors]);
   const rules=[...next.scripts.depositors,...next.scripts.spenders]
     .filter(s=>!current.has(s.hash)&&!refs.has(s.hash));
   if(!rules.length||rules.some(s=>!approved.has(s.hash)))throw Error("Check the approved rules before publishing.");
   return buildStoreScripts(chain.builder,store,rules,await payerFor(network,payerInput));
  }
  const tx=await buildRuleSwap(chain.builder, loaded, next.scripts, await payerFor(network, payerInput),refs);
  const change=reviewChange(loaded,row.name,String((st.item.detail as ChangeDetail).what??st.item.reason),"swap");
  const {readTx}=await import("../tx-read");
  const body=readTx(tx.tx);
  change.registrationDelta=String(body.certificateDeposits-body.certificateRefunds);
  return {...tx,ruleChange:change};
}

/** A change as a page shows it. */
export function changeView(c: ChangeState | null, view: AccountView) {
  if (!c) return null;
  const d = c.item.detail as unknown as ChangeDetail;
  return {
    s: c.s,
    publish: c.s==="swap"&&c.publish,
    id: c.item.id,
    number: c.item.number,
    what: d.what,
    purpose: d.purpose ?? null,
    applyAfter: c.s === "waiting" || c.s === "collecting" ? c.applyAfter : null,
    needsOverseers: c.s === "apply" ? c.needsOverseers : false,
    overseerThreshold: c.s === "apply" ? c.overseerThreshold : 0,
    overseerKeys: c.s === "apply" ? c.overseers : [],
    overseers: view.overseers.map((o) => o.label),
    signed: (c.item.signed as string[]).length,
    signers: (c.item.signers as string[]).length,
    /** Its transaction, once it is on chain (anyone can check it). */
    txHash: c.item.state === "confirmed" ? c.item.txHash : null,
    /** The last apply's and swap's network fee on this network, for "about ₳ x" before the wallet shows it exactly. */
    fees: { apply: lastFeeOf(view.network, "change-apply", ""), swap: lastFeeOf(view.network, "change-swap", "") },
  };
}
export type ChangeView = NonNullable<ReturnType<typeof changeView>>;
