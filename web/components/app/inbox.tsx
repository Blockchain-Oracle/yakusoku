"use client";

import { ArrowDownLeft, ChevronRight, CreditCard, Eye, EyeOff, FileText, ScanLine } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { shortAddress } from "@/lib/address";
import { NETWORK,type Network } from "@/lib/networks";
import type { portfolio,Entry } from "@/lib/server/portfolio";
import { Mark } from "../mark";
import { Art } from "./art";
import { SignInButton } from "./ctas";

type Inbox = Awaited<ReturnType<typeof portfolio>>;
function List({title,items,empty,hidden}:{title:string;items:Entry[];empty:string;hidden:boolean}){
  return <section className="ledger-box">
    <div className="flex items-center justify-between"><h2>{title}</h2>{!!items.length && <small>{items.length}</small>}</div>
    {items.map((e,i)=><Link key={e.href+i} className="money-line" href={e.href}>
      {e.art && <Art className="size-11 object-contain" name={e.art}/>}
      <span className="min-w-0 flex-1 break-words"><b>{e.title}</b><small>{e.line}</small></span>
      <strong className="max-w-[42%] break-words text-right tabular-nums">{hidden?"••••":e.value}</strong><ChevronRight size={14}/>
    </Link>)}
    {!items.length&&<p>{empty}</p>}
  </section>
}

export function InboxPage({network,data,name,address,watch,problem}:{network:Network;data:Inbox|null;name:string;address:string;watch:boolean;problem:string|null}) {
  const [hidden,mask]=useState(false);
  const [check,showCheck]=useState(watch||!data);
  const [tab,select]=useState("Overview");
  const tabs=["Overview","Cards","Approvals","Receipts"];
  const amounts=data?.amounts??[];
  const incomplete=!!data?.missing.length;
  const list=(title:string,items:Entry[],empty:string)=><List {...{title,items,empty,hidden}}/>;
  return <main className="product-page">
    <div className="page-head">
      <h1>My wallet</h1>
      {watch?<Link href={"/"+network+"/explore/wallet"} className="connect-wallet">My address</Link>:<button className="quiet-pill" onClick={()=>showCheck(!check)} aria-expanded={check}>Address view</button>}
    </div>
    <div className="inbox-grid">
      <div className="inbox-stack">
        <section className="walletCard">
          <div className="flex items-center gap-3 font-medium"><Mark/><span className="min-w-0 flex-1 truncate">{watch?"Watching":name||"Cardano wallet"}</span>
            <button onClick={()=>mask(!hidden)} aria-label={hidden?"Show amounts":"Hide amounts"}>{hidden?<EyeOff size={20}/>:<Eye size={20}/>}</button></div>
          <div><small>{!data?"Connect or check a public address":incomplete?"Claimable · partial results":"Available to claim"}</small>
            <h2>{hidden?"••••":!data?"My wallet":amounts[0]??(incomplete?"Unknown":"Nothing due")}</h2>
            {!hidden && amounts.slice(1).map((a,i)=><p key={i}>+ {a}</p>)}</div>
          <div className="flex flex-wrap justify-between gap-2 text-xs"><span><i aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full bg-orange-500" />{NETWORK[network].label}{watch?" · Read only":""}</span>{address&&<code>{shortAddress(address)}</code>}</div>
        </section>
        <div className="wallet-quick">
          {[[ArrowDownLeft,"Claims","Overview"],[ScanLine,"Check",""],[CreditCard,"Cards","Cards"],[FileText,"Receipts","Receipts"]].map(([Icon,label,to])=>{
            const Glyph=Icon as typeof Eye;
            return <button key={String(label)} onClick={()=>{if(!to)showCheck(!check);else select(String(to))}}><span><Glyph size={20}/></span>{String(label)}</button>
          })}
        </div>
        {check && <section className="ledger-box">
          <h2>Check a wallet</h2>
          <p>View public payments and releases on {NETWORK[network].label}. Signing requires the matching wallet.</p>
          <form method="get" className="mt-4 flex flex-wrap gap-2">
            <input className="min-w-0 flex-1 rounded-lg border bg-paper px-3 py-2" aria-label="Cardano address" name="address" maxLength={160} required defaultValue={watch?address:""} placeholder={network==="mainnet"?"addr1…":"addr_test1…"}/>
            <button className="connect-wallet">Check</button>
          </form>{problem&&<p role="alert">{problem}</p>}
        </section>}
        {data && tab==="Overview" && list("Held cards",data.cards,"No issued spending cards for this address.")}
      </div>
      <div className="inbox-stack">
        {data ? <>
          <nav aria-label="Wallet views" className="inbox-tabs">{tabs.filter(t=>!watch||t!=="Approvals").map(t=><button key={t} onClick={()=>select(t)} aria-pressed={tab===t}>{t}</button>)}</nav>
          {incomplete&&<div className="ledger-box" role="status">Some rewards or schedules could not be read for {data.missing.join(", ")}. <button onClick={()=>location.reload()} className="underline">Check again</button></div>}
          {tab==="Overview"&&<>
            {list("Ready to claim",data.ready,incomplete?"No claims found in the accounts we could check.":"No rewards or releases are ready for this address.")}
            {list("Coming up",data.upcoming,incomplete?"Some rewards or schedules are unavailable.":"No upcoming releases for this address.")}
          </>}
          {tab==="Cards"&&list("Spending cards",data.cards,"No cards issued to this address.")}
          {!watch&&(tab==="Approvals"||tab==="Overview"&&!!data.approvals.length)&&list("Needs your signature",data.approvals,"You’re up to date.")}
          {(tab==="Overview"||tab==="Receipts")&&list("Payment receipts",data.receipts,"No confirmed account payments to this address.")}
        </>:<section className="ledger-box"><Art name="wallet" className="my-4 w-32"/><h2>Your payments across projects</h2>
          <p>Sign in to see upcoming releases, card allowances and requests that need your approval.</p><SignInButton className="mt-6"/></section>}
      </div>
    </div>
  </main>;
}
