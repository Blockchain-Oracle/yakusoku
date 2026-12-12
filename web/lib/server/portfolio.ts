import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { decodeAddress } from "../address";
import { getDb } from "../db";
import { cards, payments } from "../db/schema";
import { day, money } from "../format";
import type { Network } from "../networks";
import { campaignView } from "./campaigns";
import { allProjects } from "./accounts";
import { needsYou } from "./home";
import { schedulesOf } from "./vesting";

export type Entry = {title:string; line:string; value:string; href:string; at?:number; art?:string};

/** A moved schedule may still pay a key that has disappeared from the project's people list.
 * Scan all open accounts until the follower has a historical index of beneficiaries. */
export async function portfolio(network: Network, key: string, signedIn: boolean,address:string) {
  const {db}=await getDb();
  const [projects, held, actions, settled] = await Promise.all([
    allProjects(network),
    db.select({id:cards.id,label:cards.label,slug:cards.project,state:cards.state}).from(cards)
      .where(and(eq(cards.network,network),eq(cards.holderKey,key),eq(cards.state,"issued"))),
    signedIn ? needsYou(network,key) : Promise.resolve([]),
    db.select({id:payments.id,slug:payments.project,payouts:payments.payouts,at:payments.confirmedAt,kind:payments.kind,number:payments.number})
      .from(payments).where(and(eq(payments.network,network),eq(payments.state,"confirmed"))).orderBy(desc(payments.confirmedAt))
  ]);
  const active = projects.filter(p=>p.state==="open");
  const names = new Map(active.map(p=>[p.slug,p.name]));
  const ready:Entry[] = [], upcoming:Entry[] = [], receipts:Entry[] = [], missing:string[]=[];
  const totals = new Map<string,bigint>();
  // Bound concurrent provider work. A failed project must not produce a zero balance.
  for (let i=0;i<active.length;i+=2) {
    await Promise.all(active.slice(i,i+2).map(async row=>{
      if(settled.some(p=>p.slug===row.slug&&p.kind==="campaign")) {
        try {
          const {campaigns}=await campaignView(network,row.slug,address);
          const href="/"+network+"/"+row.slug+"/campaigns"+(signedIn?"":"?address="+encodeURIComponent(address));
          for(const c of campaigns){
            if(!c.due&&!missing.includes(row.name))missing.push(row.name);
            const due=BigInt(c.due??"0");
            if(c.eligible) {
              totals.set(c.unit,(totals.get(c.unit)??0n)+due);
              ready.push({title:c.title,line:row.name+" · Claim by "+day(c.ends,{year:true}),value:money(c.unit,due).text,href,art:"gift"});
            } else if(c.state==="Under review"&&due>0n){
              upcoming.push({title:c.title,line:row.name+" · Under review until "+day(c.opens,{year:true}),at:c.opens,value:money(c.unit,due).text,href,art:"gift"});
            }
            for(const r of c.receipts)receipts.push({title:c.title,line:row.name+" · "+r.hash.slice(0,8)+"…#"+r.index,value:money(c.unit,r.paid).text,art:"gift",href:href+"#receipt-"+r.hash+"-"+r.index});
          }
        } catch {missing.push(row.name)}
      }
      try {
        const {found}=await schedulesOf(row);
        for(const {view:v} of found) {
          if(v.recipient.key!==key)continue;
          const href="/"+network+"/"+row.slug+"/vesting/"+v.id;
          const title=v.kind==="stream"?"Continuous payment":"Vesting";
          const available=BigInt(v.claimable);
          if(available>0n) {
            totals.set(v.unit,(totals.get(v.unit)??0n)+available);
            ready.push({title,line:row.name,value:money(v.unit,available).text,href,art:"payroll"});
          }
          const locked=BigInt(v.total)-BigInt(v.vested);
          if(locked>0n) upcoming.push({title,line:row.name+" · "+(v.next?"Next release "+day(v.next,{year:true}):"Ends "+day(v.end,{year:true})),at:v.next??v.end,value:money(v.unit,locked).text+" locked",href});
        }
      } catch {missing.push(row.name)}
    }));
  }
  for(const p of settled){
    if(!["payment","execute"].includes(p.kind))continue;
    const mine=(p.payouts as {address:string;unit:string;amount:string}[]).filter(o=>decodeAddress(o.address)?.paymentHash===key);
    if(mine.length)receipts.push({title:names.get(p.slug)??p.slug,line:"Payment #"+p.number+(p.at?" · "+day(p.at,{year:true}):""),value:mine.map(o=>money(o.unit,o.amount).text).join(" + "),href:"/"+network+"/sign/"+p.id});
  }
  return {
    ready,upcoming:upcoming.sort((a,b)=>a.at!-b.at!),receipts,missing:[...new Set(missing)],
    amounts:Array.from(totals,([unit,q])=>money(unit,q).text),
    cards:held.map(c=>({title:c.label,line:names.get(c.slug)??c.slug,value:"View allowance",href:"/"+network+"/"+c.slug+"/cards/"+c.id})),
    approvals:actions.filter(a=>a.validUntil>Date.now()).map(a=>({title:a.reason||"Item #"+a.number,line:a.projectName,value:a.step?.button??"Review",href:a.step?.href??"/"+network+"/sign/"+a.id})),
  };
}
