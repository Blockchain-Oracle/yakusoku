"use client";
import { Left } from "../live-time";
import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { exactMoment, moment, shortHash } from "@/lib/format";
import type { Decision, Listing, RecordItem } from "@/lib/server/discovery";


import { ProjectMark } from "../shell";
import { Find, Filters, Empty, Refresh } from "./tools";

function useBrowse() {
  const [query, search] = useState(""),
    [scope, choose] = useState("All");
  return {
    scope,
    choose,
    query,
    search,
    matches: (s: string) => s.toLowerCase().includes(query.trim().toLowerCase()),
    reset: () => {
      search("");
      choose("All");
    },
  };
}
export function Motions({ network, motions, missing }: { network: string; motions: Decision[]; missing: Listing[] }) {
  const { query, search, scope, choose, matches, reset } = useBrowse();
  const rows = motions.filter(
    (m) =>
      (scope === "All" ||
        (scope === "History"
          ? ["Executed", "Closed"].includes(m.status)
          : scope === "In progress"
            ? !["Executed", "Closed", "Voting"].includes(m.status)
            : m.status === scope)) &&
      matches([m.title, m.project.name, m.token ?? "", m.id].join(" ")),
  );
  return (
    <section>
      <div className="browse-line">
        <h2>Proposals</h2>
        <Find query={query} change={search} label="Search proposals" />
      </div>
      <Filters options={["All", "Voting", "In progress", "History"]} value={scope} set={choose} />
      {!!missing.length && (
        <p role="status" className="browse-note">
          Couldn’t check {missing.map((p) => p.name).join(", ")}. <Refresh />
        </p>
      )}
      {rows.map((m) => (
        <Link key={m.project.slug + m.id} className="motion-entry" href={"/" + network + "/" + m.project.slug + "/govern/" + m.id}>
          <div className="browse-line">
            <span className="decision-state" data-state={m.status}>
              {m.status}
            </span>
            <small>{m.deadline ? <><Left to={m.deadline} prefix="Ends in " done="Closing" /> · {moment(m.deadline)}</> : moment(m.at)}</small>
          </div>
          <h3>{m.title}</h3>
          <div className="browse-line">
            <span className="motion-id">
              <ProjectMark {...m.project} size={22} />
              {m.project.name} · {m.project.demonstration ? "Test wallets" : shortHash(m.id)}
            </span>
            <span>
              {m.detail} <ChevronRight size={14} />
            </span>
          </div>
          {m.yes !== null && (
            <div className="motion-tally">
              <div className="browse-line">
                <span>
                  Yes · {m.yes} {m.token}
                </span>
                <span>
                  No · {m.no} {m.token}
                </span>
              </div>
              {m.requiredYes && <p className="text-xs">Minimum yes · {m.requiredYes} {m.token}
                {m.status==="Voting" && <strong className="mt-1 block text-ink">
                  {m.support===null ? "No votes yet" : m.leading==="Tie" ? "Tied" : m.leading+" leads"}
                  {m.support!==null && (m.reached===100 ? " · Minimum met" : " · "+m.reached+"% of minimum")}
                </strong>}</p>}
              {m.support !== null && (
                <div className="motion-bar" aria-label={m.support+"% yes by voting weight"}>
                  <i style={{ width: m.support + "%" }} />
                </div>
              )}
            </div>
          )}
        </Link>
      ))}
      {network === "mainnet" && !motions.length && !missing.length ? (
        <div className="browse-empty">
          <p>No Yakusoku project proposals yet.</p>
          <Link className="dao-browse" href="/mainnet/explore/governance?view=daos">
            Browse independent Cardano DAOs <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </div>
      ) : !rows.length && (
        <Empty
          text={
            motions.length
              ? "No matching proposals."
              : missing.length
                ? "No proposals could be loaded."
                : "No proposals yet. Open a community to see its rules."
          }
          reset={motions.length ? reset : undefined}
        />
      )}
      <div className="browse-line browse-note">
        Includes votes waiting to be counted.
        <Refresh interval={60000} />
      </div>
    </section>
  );
}
export function Records({ network, accounts, items }: { network: string; accounts: Listing[]; items: RecordItem[] }) {
  const { query, search, scope, choose, matches, reset } = useBrowse();
  const [limit, setLimit] = useState(16);
  const names = new Map(accounts.map((a) => [a.slug, a.name]));
  const path = "/" + network + "/explore/proof?receipt=";
  const filters = ["All", "Accounts", "Wallets", "Rewards"];
  if (items.some((t) => t.kind === "setup")) filters.push("Setup");
  const rows = items.filter(
    (t) =>
      (scope === "All" ||
        (scope === "Accounts" && (t.kind === "account" || t.kind === "setup")) ||
        (scope === "Wallets" && (t.kind === "wallet" || t.kind === "reward")) ||
        (scope === "Rewards" && t.kind === "reward") ||
        (scope === "Setup" && t.kind === "setup")) &&
      matches([t.hash, t.slug, t.movement?.from, t.movement?.to,t.movement?.amount, t.title, names.get(t.slug), ...t.outputs.map((o) => t.hash + "#" + o)].join(" ")),
  );
  return (
    <section>
      <div className="browse-line">
        <h2>Confirmed transactions <span className="text-ink-2">· {rows.length}</span></h2>
        <Find query={query} change={search} label="Filter by account or ID" />
      </div>
      <Filters options={filters} value={scope} set={choose} />
      <p className="record-note">USD estimates use current prices{network !== "mainnet" ? " for test assets" : ""}. Amounts exclude network fees unless marked.</p>
      {rows.slice(0, limit).map((t) => (
        <article key={t.hash} className="record-entry">
          <Link href={path + t.hash} prefetch={false}>
            <div>
              <b>{t.title}</b>
              {t.movement&&<div className="record-flow"><strong>{t.movement.amount}</strong>{t.movement.usd&&<span>{t.movement.usd}</span>}</div>}
              <small>
                {t.movement?t.movement.from+" → "+t.movement.to:names.get(t.slug) ?? t.slug}
                {t.at ? " · " + exactMoment(t.at) : ""}
              </small>
            </div>
            <code>{shortHash(t.hash)}</code>
            <ChevronRight size={15} />
          </Link>
          {t.outputs.length > 0 && (
            <div className="record-refs">
              {t.outputs.map((o) => (
                <Link key={o} prefetch={false} href={path + encodeURIComponent(t.hash + "#" + o)}>
                  {t.kind === "reward" ? "Receipt" : "Output"} #{o} <ArrowUpRight size={13} />
                </Link>
              ))}
            </div>
          )}
          {t.signId && (
            <Link href={"/" + network + "/sign/" + t.signId} className="record-paper">
              Approvals <ArrowUpRight size={13} />
            </Link>
          )}
        </article>
      ))}
      {!rows.length && (
        <Empty text={!items.length ? "No confirmed records here yet." : "No matching records."} reset={items.length ? reset : undefined} />
      )}
      {rows.length > limit && (
        <button className="pill mt-4" onClick={() => setLimit((n) => n + 16)}>
          Show more
        </button>
      )}
    </section>
  );
}
