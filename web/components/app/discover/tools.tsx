"use client";
import Link from "next/link";
import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search, RotateCw, ArrowUpRight, X } from "lucide-react";
import { ProjectMark } from "../shell";
import type { Listing } from "@/lib/server/discovery";

export function Find({ query, change, label }: { query: string; change: (value: string) => void; label: string }) {
  return (
    <div className="browse-find">
      <Search size={16} />
      <input type="search" placeholder={label} aria-label={label} value={query} onChange={(e) => change(e.target.value)} />
      {query && (
        <button aria-label="Clear search" onClick={() => change("")}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}
export function Filters({ options, value, set }: { options: string[]; value: string; set: (s: string) => void }) {
  return (
    <div className="browse-filters">
      {options.map((o) => (
        <button key={o} aria-pressed={value === o} onClick={() => set(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}
export function Empty({ text, reset }: { text: string; reset?: () => void }) {
  return (
    <div className="browse-empty" role="status">
      {text}
      {reset && (
        <button className="ml-2 underline" onClick={reset}>
          Reset filters
        </button>
      )}
    </div>
  );
}
export function Directory({ network, accounts, path, title }: { network: string; accounts: Listing[]; path: string; title: string }) {
  const [query, search] = useState("");
  const rows = accounts.filter((p) => (p.name + " " + p.slug).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="directory">
      <h2>{title}</h2>
      {accounts.length > 4 && <Find label="Find an account" query={query} change={search} />}
      {rows.map((p) => (
        <Link className="browse-account" key={p.slug} href={"/" + network + "/" + p.slug + "/" + path}>
          <ProjectMark {...p} size={36} />
          <span>
            <b>{p.name}</b>
            <small>{p.signer ? "You sign" : p.dao ? "Community" : "/" + p.slug}</small>
          </span>
          <ArrowUpRight size={15} />
        </Link>
      ))}
      {!rows.length && <Empty text={query ? "No matching accounts." : "No open accounts."} reset={query ? () => search("") : undefined} />}
    </section>
  );
}
export function Refresh({ interval = 0 }: { interval?: number }) {
  const router = useRouter();
  const [busy, run] = useTransition();
  useEffect(() => {
    if (!interval) return;
    const update = () => {
      if (document.visibilityState === "visible" && navigator.onLine) run(() => router.refresh());
    };
    const timer = setInterval(update, interval);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("online", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("online", update);
    };
  }, [interval, router]);
  return (
    <button disabled={busy} className="browse-refresh" onClick={() => run(() => router.refresh())}>
      <RotateCw size={14} className={busy ? "animate-spin" : ""} />
      {busy ? "Checking…" : "Refresh"}
    </button>
  );
}
