"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { moment, shortHash } from "@/lib/format";
import type { Decision, Listing, RecordItem } from "@/lib/server/discovery";
import type { council } from "@/lib/server/public-feeds";
import { CopyButton } from "../copy-text";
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
            <small>{m.deadline ? "Until " + moment(m.deadline) : moment(m.at)}</small>
          </div>
          <h3>{m.title}</h3>
          <div className="browse-line">
            <span className="motion-id">
              <ProjectMark {...m.project} size={22} />
              {m.project.name} · {shortHash(m.id)}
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
              {m.support !== null && (
                <div className="motion-bar">
                  <i style={{ width: m.support + "%" }} />
                </div>
              )}
            </div>
          )}
        </Link>
      ))}
      {!rows.length && (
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
export function NetworkDecisions({ data }: { data: Awaited<ReturnType<typeof council>> }) {
  const { query, search, scope, choose, matches, reset } = useBrowse();
  if (!data)
    return (
      <div className="browse-empty" role="status">
        Cardano’s proposal feed is unavailable. <Refresh />
      </div>
    );
  const rows = data.proposals.filter((p) => (scope === "All" || scope === p.state) && matches(p.title + " " + p.kind + " " + p.id));
  return (
    <section>
      <div className="browse-line">
        <h2>Network proposals</h2>
        <Find query={query} change={search} label="Search network proposals" />
      </div>
      <div className="browse-line browse-note">
        Koios · Epoch {data.epoch} · {moment(data.at)} <Refresh interval={90000} />
      </div>
      <Filters options={["All", "Voting", "Ratified", "Enacted", "Closed"]} value={scope} set={choose} />
      {rows.map((p) => (
        <details key={p.id} className="motion-entry">
          <summary>
            <div className="browse-line">
              <span className="decision-state" data-state={p.state}>
                {p.state}
              </span>
              <small>{p.state === "Voting" ? "Expires in epoch " + p.expires : p.kind}</small>
            </div>
            <h3>{p.title}</h3>
            <div className="browse-line">
              <span>{p.value ?? p.kind}</span>
              <span>
                Read action <ChevronRight size={15} />
              </span>
            </div>
          </summary>
          <p>{p.detail || "No abstract was supplied by this feed."}</p>
          <div className="browse-line">
            <code>{shortHash(p.id)}</code>
            <CopyButton text={p.id} what="action ID" label="Copy action ID" />
          </div>
          <a className="browse-account" href={p.href} target="_blank" rel="noreferrer">
            View on Cardano <ArrowUpRight size={16} />
          </a>
        </details>
      ))}
      {!rows.length && <Empty text="No matching proposals in this feed." reset={reset} />}
    </section>
  );
}

export function Records({ network, accounts, items }: { network: string; accounts: Listing[]; items: RecordItem[] }) {
  const { query, search, scope, choose, matches, reset } = useBrowse();
  const [limit, setLimit] = useState(12);
  const names = new Map(accounts.map((a) => [a.slug, a.name]));
  const path = "/" + network + "/explore/proof?receipt=";
  const rows = items.filter(
    (t) =>
      (scope === "All" || (scope === "Rewards" ? t.outputs.length > 0 : scope === "Accounts" ? !!t.signId : !t.signId)) &&
      matches([t.hash, t.slug,t.movement?.to,t.movement?.amount, t.title, names.get(t.slug), ...t.outputs.map((o) => t.hash + "#" + o)].join(" ")),
  );
  return (
    <section>
      <div className="browse-line">
        <h2>Confirmed transactions</h2>
        <Find query={query} change={search} label="Filter by account or ID" />
      </div>
      <Filters options={["All", "Accounts", "Wallets", "Rewards"]} value={scope} set={choose} />
      <p className="record-note">Current USD estimates{network!=="mainnet"?" for test assets":""} exclude network fees. Transfers without a complete price use native amounts.</p>
      {rows.slice(0, limit).map((t) => (
        <article key={t.hash} className="record-entry">
          <Link href={path + t.hash} prefetch={false}>
            <div>
              <b>{t.title}</b>
              {t.movement&&<div className="record-flow"><strong>{t.movement.amount}</strong>{t.movement.usd&&<span>{t.movement.usd}</span>}</div>}
              <small>
                {t.movement?t.movement.from+" → "+t.movement.to:names.get(t.slug) ?? t.slug}
                {t.at ? " · " + moment(t.at) : ""}
              </small>
            </div>
            <code>{shortHash(t.hash)}</code>
            <ChevronRight size={15} />
          </Link>
          {t.outputs.length > 0 && (
            <div className="record-refs">
              {t.outputs.map((o) => (
                <Link key={o} prefetch={false} href={path + encodeURIComponent(t.hash + "#" + o)}>
                  Receipt #{o} <ArrowUpRight size={13} />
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
        <button className="pill mt-4" onClick={() => setLimit((n) => n + 12)}>
          Show more
        </button>
      )}
    </section>
  );
}
