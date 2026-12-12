"use client";

import {useEffect, useState} from "react";
import {txOnChainAction} from "@/lib/actions";
import type { Network } from "@/lib/networks";

// Only the hash is cached in the browser. Neither a signature nor the transaction
// is stored here. The server journal survives independently of this shortcut.
export function usePending(network:Network, slug:string, address:string|undefined, action:string){
  const key=address?["yk-pending",network,slug,address,action].join("/"):null;
  const [recovered,setRecovered]=useState<{key:string;hash:string}|null>(null);
  useEffect(()=>{
    if(!key)return;
    function read(){
      try {
        const hash=localStorage.getItem(key!);
        setRecovered(hash&&/^[0-9a-f]{64}$/.test(hash)?{key:key!,hash}:null);
      }catch{}
    }
    read();
    window.addEventListener("storage",read);
    return ()=>window.removeEventListener("storage",read);
  },[key]);
  function remember(hash:string){if(key)try{localStorage.setItem(key,hash)}catch{}}
  function forget(hash:string){
    if(!key)return;
    try{if(localStorage.getItem(key)===hash)localStorage.removeItem(key)}catch{}
    setRecovered(r=>r?.hash===hash?null:r);
  }
  return {remember,forget,hash:recovered?.key===key?recovered.hash:null};
}

export function Recovered({network,hash,done}:{network:Network;hash:string;done:()=>void}){
  const [confirmed,setConfirmed]=useState(false);
  useEffect(()=>{
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      const result=await txOnChainAction(network,hash).catch(()=>null);
      if(!live)return;
      if(result?.ok&&result.value)setConfirmed(true);
      else timer=setTimeout(poll,network==="devnet"?2000:8000);
    };
    void poll();
    return ()=>{live=false;clearTimeout(timer)};
  },[network,hash]);
  return <section role="status" className="rounded-lg border bg-sheet p-4">
    <h3>{confirmed?"Confirmed on chain":"Checking your original transaction"}</h3>
    <p className="mt-2 break-all font-mono text-xs">{hash}</p>
    {confirmed?<button className="connect-wallet mt-4" onClick={done}>Done</button>:<p className="mt-3">Keep this reference. Wait for confirmation before starting another transaction.</p>}
  </section>
}
