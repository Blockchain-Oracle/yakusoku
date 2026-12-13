"use client";
import {useRouter} from "next/navigation";
import {useTransition} from "react";
import {NETWORK,type Network} from "@/lib/networks";
export function ReadAgain({name,network}:{name:string;network:Network}){
 const router=useRouter();
 const [pending,start]=useTransition();
 return <main className="mx-auto w-full min-w-0 max-w-[700px] px-5 py-16">
   <h1 className="t-display-sm [overflow-wrap:anywhere]">Couldn’t load {name}</h1>
   <p className="my-5 text-ink-2">We couldn’t confirm this account’s current records on {NETWORK[network].label}. Balances and signing are unavailable until they load.</p>
   <button className="pill primary" disabled={pending} onClick={()=>start(()=>router.refresh())}>{pending?"Checking…":"Try again"}</button>
 </main>
}
