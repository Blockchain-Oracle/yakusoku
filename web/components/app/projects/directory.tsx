"use client";

// The projects directory (W01): every open project on the network, searched, filtered and sorted
// here in the browser from the list the server read once.
import Link from "next/link";
import { ChevronRight, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ProjectMark } from "@/components/app/shell";
import { Select } from "@/components/app/select";
import { roleLabel } from "@/lib/project-nav";
import { day } from "@/lib/format";
import type { DirectoryEntry } from "./data";
import { features, kindLabel } from "./words";

export type KindFilter = "all" | "yours" | "team" | "company" | "community" | "token";
export type SortOrder = "newest" | "active" | "az";

const PAGE = 60;

function matches(e: DirectoryEntry, kind: KindFilter) {
  if (kind === "yours") return !!e.role;
  if (kind === "token") return !!e.ticker;
  if (kind === "community") return e.kind === "community" || e.dao;
  if (kind === "team") return e.kind === "team" || e.kind === "custom";
  if (kind === "all") return true;
  return e.kind === kind;
}

export function ProjectDirectory({
  entries,
  network,
  initial,
}: {
  entries: DirectoryEntry[];
  network: string;
  initial: { q: string; kind: KindFilter; sort: SortOrder };
}) {
  const [q, setQ] = useState(initial.q);
  const [kind, setKind] = useState<KindFilter>(initial.kind);
  const [sort, setSort] = useState<SortOrder>(initial.sort);
  const [limit, setLimit] = useState(PAGE);
  const yours = entries.some((e) => e.role);

  // Keep the choice in the address, so a refresh or a shared link opens the same list.
  function remember(next: { q?: string; kind?: KindFilter; sort?: SortOrder }) {
    const s = { q, kind, sort, ...next };
    const params = new URLSearchParams();
    if (s.q.trim()) params.set("q", s.q.trim());
    if (s.kind !== "all") params.set("kind", s.kind);
    if (s.sort !== "newest") params.set("sort", s.sort);
    const query = params.toString();
    window.history.replaceState(null, "", location.pathname + (query ? "?" + query : ""));
    setLimit(PAGE);
  }

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = entries.filter(
      (e) => matches(e, kind) && (!term || [e.name, e.slug, e.ticker ?? ""].some((x) => x.toLowerCase().includes(term))),
    );
    return list.sort((a, b) =>
      sort === "az"
        ? a.name.localeCompare(b.name, "en", { sensitivity: "base" })
        : sort === "active"
          ? b.activity - a.activity || (b.lastPaid ?? 0) - (a.lastPaid ?? 0) || b.openedAt - a.openedAt
          : b.openedAt - a.openedAt,
    );
  }, [entries, q, kind, sort]);

  const filtered = !!q.trim() || kind !== "all";
  const clear = () => {
    setQ("");
    setKind("all");
    remember({ q: "", kind: "all" });
  };

  return (
    <div className="stack">
      <div className="dir-tools">
        <label className="dir-search">
          <Search size={17} aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              remember({ q: e.target.value });
            }}
            placeholder="Search by name or address"
            aria-label="Search projects by name or address"
          />
        </label>
        <Select
          label="Kind"
          value={kind}
          onChange={(v) => {
            setKind(v as KindFilter);
            remember({ kind: v as KindFilter });
          }}
          options={[
            { value: "all", label: "All kinds" },
            ...(yours ? [{ value: "yours", label: "Your projects" }] : []),
            { value: "team", label: "Teams" },
            { value: "company", label: "Companies" },
            { value: "community", label: "Communities and DAOs" },
            { value: "token", label: "With a token" },
          ]}
        />
        <Select
          label="Sort"
          value={sort}
          align="end"
          onChange={(v) => {
            setSort(v as SortOrder);
            remember({ sort: v as SortOrder });
          }}
          options={[
            { value: "newest", label: "Newest" },
            { value: "active", label: "Most active", hint: "Most confirmed transactions" },
            { value: "az", label: "A to Z" },
          ]}
        />
      </div>
      <section className="panel dir-list" aria-label="Projects">
        <div className="dir-head">
          <span role="status">
            {shown.length === entries.length
              ? entries.length + (entries.length === 1 ? " project" : " projects")
              : shown.length + " of " + entries.length + " projects"}
          </span>
          {filtered && (
            <button className="back-link" onClick={clear}>
              <X size={14} /> Clear filters
            </button>
          )}
        </div>
        {!entries.length ? (
          <p className="dir-empty">No projects have opened on this network yet.</p>
        ) : !shown.length ? (
          <p className="dir-empty">
            No projects match{q.trim() ? " “" + q.trim() + "”" : " this filter"}.{" "}
            <button className="underline" onClick={clear}>
              Clear filters
            </button>
          </p>
        ) : (
          shown.slice(0, limit).map((e) => (
            <Link key={e.slug} className="dir-row" href={"/" + network + "/" + e.slug}>
              <ProjectMark slug={e.slug} name={e.name} color={e.color} logo={e.logo} size={42} />
              <span className="dir-name">
                {e.name}
                <small>{e.purpose || "/" + e.slug}</small>
              </span>
              <span className="dir-kind">
                {kindLabel(e)}
                <small>
                  {e.activity
                    ? e.activity + (e.activity === 1 ? " transaction" : " transactions") + (e.lastPaid ? " · paid " + day(e.lastPaid) : "")
                    : "No transactions yet"}
                </small>
              </span>
              <span className="dir-has" aria-label="What it has">
                {features(e).map((f) => (
                  <i key={f}>{f}</i>
                ))}
              </span>
              <span className="dir-role">{e.role ? <b>{roleLabel(e.role)}</b> : null}</span>
              <ChevronRight size={16} aria-hidden />
            </Link>
          ))
        )}
        {shown.length > limit && (
          <button className="pill dir-more" onClick={() => setLimit((n) => n + PAGE)}>
            Show {Math.min(PAGE, shown.length - limit)} more
          </button>
        )}
      </section>
    </div>
  );
}
