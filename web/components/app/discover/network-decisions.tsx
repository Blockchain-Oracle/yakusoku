"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowUpRight, Clock3, SlidersHorizontal } from "lucide-react";
import { Find, Empty, Refresh } from "./tools";
import type { CardanoRow, council } from "@/lib/server/cardano-actions";

const day = (at: number) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export function countdown(end: number, now: number, full = false) {
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  if (!seconds) return "Voting ended";
  const days = Math.floor(seconds / 86400),
    hours = Math.floor(seconds / 3600) % 24,
    mins = Math.floor(seconds / 60) % 60;
  return (
    [
      days ? days + "d" : "",
      days || hours ? hours + "h" : "",
      full || !days ? mins + "m" : "",
      full || (!days && !hours) ? (seconds % 60) + "s" : "",
    ]
      .filter(Boolean)
      .join(" ") + " left"
  );
}
export function useNow(start: number) {
  const [now, set] = useState(start);
  useEffect(() => {
    const tick = () => set(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
const states = ["All", "Voting", "Closed", "Ratified", "Enacted"];
export function NetworkDecisions({ data, network }: { data: Awaited<ReturnType<typeof council>>; network: string }) {
  const [query, search] = useState(""),
    [scope, choose] = useState("All"),
    [kind, setKind] = useState("All"),
    [sort, order] = useState("Recent"),
    [limit, show] = useState(12);
  const now = useNow(data?.at ?? 0);
  if (!data)
    return (
      <div className="browse-empty" role="status">
        Couldn’t load Cardano proposals. <Refresh />
      </div>
    );
  const state = (p: CardanoRow) => (p.state === "Voting" && now >= p.closes ? "Closed" : p.state);
  const filtered = data.proposals.filter(
    (p) =>
      (kind === "All" || kind === p.kind) &&
      [p.title, p.kind, p.id, p.hash, p.value].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  const inScope = (p: CardanoRow, s: string) => s === "All" || state(p) === s;
  const items = filtered
    .filter((p) => inScope(p, scope))
    .sort((a, b) =>
      sort === "Oldest"
        ? a.at - b.at
        : sort === "Closing"
          ? Number(state(b) === "Voting") - Number(state(a) === "Voting") ||
            (state(a) === "Voting" ? a.closes - b.closes : b.end - a.end)
          : b.at - a.at,
    );
  const reset = () => {
    search("");
    choose("All");
    setKind("All");
    order("Recent");
    show(12);
  };
  return (
    <section>
      <div className="browse-line chain-heading">
        <h2>
          Proposals <span>{items.length}</span>
        </h2>
        <Find
          query={query}
          change={(s) => {
            search(s);
            show(12);
          }}
          label="Search by title or ID"
        />
      </div>
      <div className="chain-controls">
        <div role="group" aria-label="Filter by voting status" className="chain-tabs">
          {states.map((s) => (
            <button
              key={s}
              aria-pressed={scope === s}
              onClick={() => {
                choose(s);
                show(12);
              }}
            >
              {s}
              <span>{filtered.filter((p) => inScope(p, s)).length}</span>
            </button>
          ))}
        </div>
        <div className="chain-sort">
          <label>
            <SlidersHorizontal size={15} />
            <select
              aria-label="Proposal type"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                show(12);
              }}
            >
              <option value="All">All types</option>
              {[...new Set(data.proposals.map((p) => p.kind))].sort().map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <select aria-label="Sort proposals" value={sort} onChange={(e) => order(e.target.value)}>
            <option value="Recent">Newest first</option>
            <option value="Closing">Closing soon</option>
            <option value="Oldest">Oldest first</option>
          </select>
        </div>
      </div>
      <div className="chain-cards">
        {items.slice(0, limit).map((p) => {
          const active = state(p) === "Voting";
          return (
            <Link key={p.id} prefetch={false} className="chain-card" href={"/" + network + "/explore/governance/" + p.id}>
              <div className="chain-row">
                <span className="decision-state" data-state={state(p)}>
                  {state(p)}
                </span>
                <span className="chain-time" data-live={active}>
                  {active ? (
                    <>
                      <Clock3 size={14} />
                      {countdown(p.closes, now)}
                    </>
                  ) : (
                    day(p.end)
                  )}
                </span>
              </div>
              <h3>{p.title}</h3>
              <p>
                {p.kind}
                {p.value ? " · " + p.value : ""}
              </p>
              <div className="chain-row chain-foot">
                <small>{active ? "Closes " + day(p.closes) : "Proposed " + day(p.at)}</small>
                <b>
                  {active ? "View & vote" : "View results"} <ArrowUpRight size={15} />
                </b>
              </div>
            </Link>
          );
        })}
      </div>
      {!items.length && <Empty text="No proposals match these filters." reset={reset} />}
      {limit < items.length && (
        <button className="pill mt-5" onClick={() => show(limit + 12)}>
          Show more proposals
        </button>
      )}
      <div className="browse-line browse-note">
        Cardano · {data.net === "preprod" ? "Preprod" : "Mainnet"} · Koios <Refresh interval={90000} />
      </div>
    </section>
  );
}
