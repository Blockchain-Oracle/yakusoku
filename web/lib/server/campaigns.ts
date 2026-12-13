import "server-only";
import { cache } from "react";

import { and, eq, inArray } from "drizzle-orm";
import type { Loaded, Season, SeasonReceipt } from "yakusoku-off-chain";
import { readTx } from "../tx-read";
import { rewardList } from "../reward-list";
import { addressProblem } from "../address";
import { getDb } from "../db";
import { operations, payments } from "../db/schema";
import { clean, money, tokenOf } from "../format";
import type { Network } from "../networks";
import { loadProject, projectRow } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { storeItem } from "./payments";

export type CampaignInput = {
  title: string; list: string; unit: string; signers: string[];
  windowMinutes: number; ends: number; publicList: boolean;
};
export type Campaign = {
  name: string; title: string; unit: string; root: string; opens: number; ends: number;
  entries: {address:string; amount:string}[];
};
export type ClaimEffect = {
  area: "rewards"; address: string;
  lines: (Omit<SeasonReceipt,"paid"> & {paid:string})[];
};

function compatible(loaded:Loaded) {
  return loaded.control.record.parts.claims === loaded.scripts.scripts.claims.hash;
}
async function account(network:Network,slug:string,fresh=true) {
  const row=await projectRow(network,slug);
  if(!row||row.state!=="open") throw new Error("Choose an open account.");
  const current=await loadProject(row,{fresh});
  if(!compatible(current.loaded))throw new Error("This account uses an earlier campaign contract. Its terms cannot be changed by this form.");
  return current;
}
async function storage(network:Network,loaded:Loaded) {
  const chain=await getChain(network);
  const off=await offchain();
  const stored=await off.storedScripts(chain.provider as never,loaded.scripts.addresses.store);
  return {chain,off,stored,ready:stored.has(loaded.scripts.scripts.claims.hash)};
}

export async function publishCampaignScript(network:Network,slug:string,payer:PayerInput,key?:string) {
  const {loaded}=await account(network,slug);
  if(!key||!loaded.signers.members.includes(key))throw new Error("Sign in as an account signer to publish its campaign contract.");
  const {chain,stored,ready,off}=await storage(network,loaded);
  if(ready)throw new Error("The campaign contract is already available. Refresh to create a campaign.");
  const step=off.seasonStoreSteps(loaded,stored)[0]!;
  await buildFrom(network);
  return step.build(chain.builder,await payerFor(network,payer));
}

export async function draftCampaign(network:Network,slug:string,me:{keyHash:string;address:string},input:CampaignInput,payer:PayerInput) {
  const {loaded,view}=await account(network,slug);
  const title=clean(input.title.trim(),72);
  if(!title||!input.publicList)throw new Error("Name the campaign and confirm the list is public.");
  if(!loaded.signers.members.includes(me.keyHash))throw new Error("Only an account signer may fund a campaign.");
  const signers=[...new Set([me.keyHash,...input.signers])];
  if(signers.some(k=>!loaded.signers.members.includes(k)&&!view.overseers.some(x=>x.key===k))||signers.filter(k=>loaded.signers.members.includes(k)).length<view.threshold)
    throw new Error("Choose the required account signers.");
  const {chain,stored,ready,off}=await storage(network,loaded);
  if(!ready)throw new Error("Publish the campaign contract first.");
  const unit=input.unit;
  if(!view.balances.some(b=>b.unit===unit))throw new Error("Choose an asset in this account.");
  const token=view.tokens.find(t=>t.unit===unit)??tokenOf(unit);
  const entitled=rewardList(input.list,network,token.decimals).map(({address,amount,index,problem})=>{
    if(problem)throw new Error("Row "+(index+1)+" · "+problem);
    return {address,amount};
  });
  if(!entitled.length)throw new Error("Add at least one recipient.");
  const budget=entitled.reduce((sum,e)=>sum+e.amount,0n);
  const window=input.windowMinutes*60_000;
  if(!Number.isSafeInteger(window)||window<60_000||!Number.isSafeInteger(input.ends))throw new Error("Set an end date and a review window of at least one minute.");
  const from=await buildFrom(network);
  const reserve=2_000_000n;
  const until=chain.builder.timeAt(chain.builder.slotAt(from+Math.min(chain.horizonMs,30*60_000)));
  const opening=await off.seasonOpening(loaded,stored,{
    entitled, asset:off.assetOfUnit(unit),window,ends:input.ends,release:{kind:"atOnce"},budget,reserve,
  },until,signers);
  const built=await off.buildPayment({builder:chain.builder,loaded,payouts:opening.payouts,parts:[opening.parts],signers,payer:await payerFor(network,payer),from,until});
  const target=readTx(built.tx.tx).outputs.find(o=>o.address===loaded.scripts.addresses.claims);
  if(!target?.inlineDatum)throw new Error("Campaign output missing. Rebuild the payment.");
  const datum=off.seasonOf(target.inlineDatum);
  if(datum.entitled!==opening.root||datum.postedAt!==until||datum.window!==window||datum.ends!==input.ends||off.unitOf(datum.asset)!==unit)
    throw new Error("The transaction does not match the campaign. Refresh and rebuild.");
  const reservePaid=target.value.lovelace-(unit==="lovelace"?budget:0n);
  const campaign:Campaign={name:opening.name,root:opening.root,title,unit,opens:until+window,ends:input.ends,entries:entitled.map(e=>({address:e.address,amount:String(e.amount)}))};
  return storeItem(network,slug,me,{
    kind:"campaign",detail:{campaign},reads:["control","wallet","terms","signers"],
    payouts:Object.entries({...opening.payouts[0].assets,lovelace:target.value.lovelace}).map(([unit,value])=>({address:loaded.scripts.addresses.claims,label:title,unit,amount:String(value)})),
    reason:`Fund ${title} for ${entitled.length} ${entitled.length===1?"recipient":"recipients"} with ${money(unit,budget,token).text} and ${money("lovelace",reservePaid).text} held in reserve`,
    ask:`funding ${title}`,
  },{...built,tx:built.tx as never},loaded,view);
}

// A signed transaction never changes the claimed list here. Reconstruct it from
// confirmed operations only and verify both roots against the live contract.
// An external claim or replacement root leaves the list unavailable until synced.
async function books(network:Network,slug:string,loaded:Loaded) {
  const {db}=await getDb();
  const {chain,off,stored,ready}=await storage(network,loaded);
  const [opened,accepted,live]=await Promise.all([
    db.select({id:payments.id,detail:payments.detail}).from(payments).where(and(eq(payments.network,network),eq(payments.project,slug),eq(payments.state,"confirmed"),eq(payments.kind,"campaign"))),
    db.select({hash:operations.hash,effect:operations.effect,state:operations.state,at:operations.confirmedAt}).from(operations).where(and(eq(operations.network,network),eq(operations.project,slug),inArray(operations.state,["pending","confirmed"]),eq(operations.kind,"campaign-claim"))),
    off.loadSeasons(chain.provider as never,loaded)
  ]);
  const campaigns=await Promise.all(opened.map(async row=>{
    const c=(row.detail as {campaign:Campaign}).campaign;
    const season=live.find(x=>x.name===c.name);
    // The chain can advance before our receipt journal. Pending signatures
    // prevent repeat claims, but never count as money received.
    const pending=accepted.filter(op=>op.state==="pending"&&(op.effect as ClaimEffect).lines.some(line=>line.name===c.name))
      .map(op=>({hash:op.hash,address:(op.effect as ClaimEffect).address}));
    const records=accepted.flatMap(op=>{
      if(op.state!=="confirmed")return [];
      const effect=op.effect as ClaimEffect;
      return effect.lines.filter(x=>x.name===c.name).map(x=>({...x,address:effect.address,hash:op.hash,at:op.at?.getTime()??0}));
    });
    const paid=new Map<string,bigint>();
    for(const r of records)paid.set(r.address,(paid.get(r.address)??0n)+BigInt(r.paid));
    const book=await off.seasonBook(c.entries.map(e=>({address:e.address,amount:BigInt(e.amount)})),[...paid].map(([address,amount])=>({address,amount})));
    const verified=!!season&&off.unitOf(season.datum.asset)===c.unit&&off.rootOf(book.entitledTree)===season.datum.entitled&&off.rootOf(book.claimedTree)===season.datum.claimed;
    return {id:row.id,c,season,book,verified,records,pending};
  }));
  return {campaigns,stored,chain,ready,off};
}

// One verified distribution per rendered request. Claims build from fresh records below.
const campaignSnapshot = cache(async (network:Network,slug:string) => {
  const {loaded}=await account(network,slug,false);
  return Promise.all([books(network,slug,loaded),chainNow(network)]);
});
export async function campaignView(network:Network,slug:string,address:string,signedIn=false) {
  const [{campaigns,ready,off},now]=await campaignSnapshot(network,slug);
  return {ready,campaigns:campaigns.map(({id,c,season,book,verified,records,pending})=>{
    const checking=signedIn?pending.find(p=>p.address===address)?.hash:undefined;
    const owed=address&&verified?off.dueTo(book,address):null;
    const opens=season?season.datum.postedAt+season.datum.window:c.opens;
    const state=checking?"Checking payment":!season?"No live contract found":!verified?"Updating entitlement proof":now<opens?"Under review":now>=c.ends?"Ended":"Open";
    const budget=c.entries.reduce((sum,e)=>sum+BigInt(e.amount),0n);
    return {id,name:c.name,title:c.title,unit:c.unit,root:c.root,opens,ends:c.ends,state,budget:String(budget),count:c.entries.length,
      checking,due:owed===null?null:String(owed),eligible:state==="Open"&&owed!==null&&owed>0n,
      receipts:records.filter(r=>r.address===address).map(r=>({hash:r.hash,index:r.outputIndex,paid:r.paid,at:r.at}))};
  })};
}

export async function claimCampaigns(network:Network,slug:string,ids:string[],address:string,payer:PayerInput) {
  const problem=addressProblem(address,network,{key:true});
  if(problem)throw new Error(problem);
  const {loaded}=await account(network,slug);
  const {campaigns,stored,chain,off}=await books(network,slug,loaded);
  const chosen=ids.map(id=>{
    const match=campaigns.find(c=>c.id===id);
    if(match?.pending.some(p=>p.address===address))throw new Error("Your reward transaction is still being checked. Open My wallet to see its status.");
    if(!match?.verified||!match.season)throw new Error("The campaign's proof changed. Refresh before claiming.");
    return {season:match.season as Season,book:match.book};
  });
  const built=await off.buildSeasonClaims(chain.builder,loaded,stored,chosen,address,await payerFor(network,payer),await buildFrom(network));
  const effect:ClaimEffect={area:"rewards",address,lines:built.receipts.map(r=>({...r,paid:String(r.paid)}))};
  return {tx:built.tx.tx,txHash:built.tx.txHash,fee:built.tx.fee,effect,
    rewards:effect.lines.map(({name,unit,paid})=>({name,unit,paid,title:campaigns.find(({c})=>c.name===name)!.c.title}))};
}
