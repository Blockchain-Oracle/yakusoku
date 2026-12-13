"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, Clock3 } from "lucide-react";
import { Select } from "../select";
import { proposalDocuments } from "@/app/[network]/explore/[area]/[action]/docs";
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
  const params = useSearchParams();
  const query = params.get("q") ?? "",
    scope = params.get("status") ?? "All",
    kind = params.get("kind") ?? "All",
    sort = params.get("sort") ?? "Recent";
  const limit = Math.min(1000, Math.max(12, Number(params.get("limit")) || 12));
  function update(key: string, value: string) {
    const next = new URL(location.href);
    if (!value || value === "All" || value === "Recent" || (key === "limit" && value === "12")) next.searchParams.delete(key);
    else next.searchParams.set(key, value);
    history.replaceState(null, "", next.pathname + next.search);
  }
  const search = (q: string) => update("q", q),
    choose = (s: string) => update("status", s),
    setKind = (s: string) => update("kind", s),
    order = (s: string) => update("sort", s),
    show = (n: number) => update("limit", String(n));
  const back = new URLSearchParams(params);
  back.delete("view");
  const suffix = back.size ? "?" + back.toString() : "";
  const now = useNow(data?.at ?? 0);
  // Each card's "Read" link: the action's proposal document (its on-chain anchor).
  const [docs, setDocs] = useState<Record<string, string>>({});
  const net = data?.net;
  useEffect(() => {
    if (!net) return;
    let live = true;
    proposalDocuments(net).then((d) => live && setDocs(d), () => {});
    return () => {
      live = false;
    };
  }, [net]);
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
  const reset = () => history.replaceState(null, "", location.pathname);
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
          <Select
            label="Proposal type"
            align="end"
            value={kind}
            onChange={(v) => {
              setKind(v);
              show(12);
            }}
            options={[
              { value: "All", label: "All types" },
              ...[...new Set(data.proposals.map((p) => p.kind))].sort().map((k) => ({ value: k, label: k })),
            ]}
          />
          <Select
            label="Sort proposals"
            align="end"
            value={sort}
            onChange={order}
            options={[
              { value: "Recent", label: "Newest first" },
              { value: "Closing", label: "Closing soon" },
              { value: "Oldest", label: "Oldest first" },
            ]}
          />
        </div>
      </div>
      <div className="chain-cards">
        {items.slice(0, limit).map((p) => {
          const active = state(p) === "Voting";
          return (
            <article key={p.id} className="chain-card chain-card-links">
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
              <h3>
                <Link prefetch={false} className="chain-card-open" href={"/" + network + "/explore/governance/" + p.id + suffix}>
                  {p.title}
                </Link>
              </h3>
              <p>
                {p.kind}
                {p.value ? " · " + p.value : ""}{" "}
                <span className="font-mono text-xs text-ink-3">
                  · {p.hash.slice(0, 8)}#{p.index}
                </span>
              </p>
              <div className="chain-row chain-foot">
                <small>{active ? "Closes " + day(p.closes) : "Proposed " + day(p.at)}</small>
                <span className="chain-card-actions">
                  {docs[p.id] && (
                    <a className="chain-read" href={docs[p.id]} target="_blank" rel="noreferrer" aria-label={"Read the proposal document: " + p.title}>
                      Read <ArrowUpRight size={14} />
                    </a>
                  )}
                  <b>
                    {active ? "View & vote" : "View results"} <ArrowUpRight size={15} />
                  </b>
                </span>
              </div>
            </article>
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
