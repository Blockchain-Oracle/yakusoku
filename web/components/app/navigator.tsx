"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { sections, placePath } from "@/lib/product-nav";
import { useWallet } from "./wallet";
import type { SwitcherProject } from "./shell";
import { Art } from "./art";

export function Navigator({projects}: {projects: SwitcherProject[]}) {
  const {network} = useWallet();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    function keys(e:KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown",keys);
    return () => window.removeEventListener("keydown",keys);
  },[]);
  const entries = [
    ...sections.map(p=>({href:placePath(network,p.key), label:p.name, detail:p.description, art:p.art})),
    {href:"/"+network+"/new",label:"New account",detail:"Team, company or community",art:"safe"},
    {href:"/"+network+"/settings",label:"Settings",detail:"Profile and preferences",art:"wallet"},
    ...projects.map(p=>({href:"/"+network+"/"+p.slug,label:p.name,detail:p.role || "Public account",art:"safe"})),
  ].filter(e=>[e.detail,e.label,e.href].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <Dialog.Root open={open} onOpenChange={value=>{setOpen(value);setQuery("")}}>
    <Dialog.Trigger className="tool-button" aria-label="Search accounts and actions" title="Search (⌘ K)"><Search size={18}/></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm"/>
      <Dialog.Content aria-describedby={undefined} className="fixed inset-x-3 top-[8dvh] z-50 mx-auto flex max-h-[84dvh] max-w-lg flex-col overflow-hidden rounded-xl border bg-sheet shadow-xl">
        <Dialog.Title className="sr-only">Search accounts and actions</Dialog.Title>
        <div className="flex items-center gap-3 border-b p-4">
          <Search size={20}/>
          <input aria-label="Search accounts and actions" className="min-w-0 flex-1 p-1 text-base" placeholder="Find an account or action" value={query} onChange={e=>setQuery(e.target.value)} />
          <Dialog.Close className="tool-button" aria-label="Close search"><X size={18}/></Dialog.Close>
        </div>
        <div className="overflow-y-auto p-2">
          {entries.map(e=><Link key={e.href} href={e.href} onClick={()=>{setOpen(false);setQuery("")}} className="flex items-center gap-4 rounded-lg p-3 hover:bg-sunken">
            <Art className="size-10 object-contain" name={e.art}/><span className="min-w-0 flex-1 break-words"><b>{e.label}</b><small className="block text-xs text-ink-2">{e.detail}</small></span><ArrowUpRight size={16}/>
          </Link>)}
          {!entries.length && <p className="p-5">No match on {network}. <button className="underline" onClick={()=>setQuery("")}>Clear search</button></p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
