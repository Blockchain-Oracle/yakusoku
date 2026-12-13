"use client";
import Link from "next/link";
import { ArrowUpRight, Star, FileCheck2, LockKeyhole, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { shortHash, moment } from "@/lib/format";
import type { Listing, Issue } from "@/lib/server/discovery";
import type { marketPools } from "@/lib/server/public-feeds";
import { tokenImage } from "@/lib/token-image";
import { ProjectMark } from "../shell";
import { CopyButton } from "../copy-text";
import { Find, Filters, Empty, Refresh } from "./tools";
import { Select } from "../select";
const norm = (s: string) => s.trim().toLowerCase();

export function Issues({ network, issued }: { network: string; issued: Issue[] }) {
  const [query, search] = useState("");
  const [state, filter] = useState("all");
  const [order, sort] = useState("Newest");
  const rows = issued
    .filter(
      (i) => state === "all" || (state === "pool" ? i.adaPerToken !== null : state === "distributed" ? i.distributed : !i.distributed),
    )
    .filter((i) => norm([i.name, i.ticker, i.project.name, i.unit ?? "", i.hash].join(" ")).includes(norm(query)))
    .sort((a, b) => (order === "Most holders" ? (b.wallets ?? -1) - (a.wallets ?? -1) : b.at - a.at));
  return (
    <>
      <div className="browse-line">
        <h2>Issued tokens · {rows.length}</h2>
        <Select
          label="Show"
          value={state}
          onChange={filter}
          options={[
            { value: "all", label: "All launches" },
            { value: "pool", label: "Tradable on Minswap" },
            { value: "distributed", label: "Distributed" },
            { value: "treasury", label: "No distribution recorded" },
          ]}
        />
        <Select
          label="Order tokens"
          value={order}
          onChange={sort}
          options={[
            { value: "Newest", label: "Newest" },
            { value: "Most holders", label: "Most holders" },
          ]}
        />
        <Find label="Find token or policy" query={query} change={search} />
      </div>
      {issued.length > 10 && <p>Live pool and holder checks cover the ten newest issues. Open an older issue for current balances.</p>}
      {rows.length ? (
        <div className="issued-table">
          <div className="issue-head">
            <span>Native asset</span>
            <span>Fixed supply</span>
            <span>Distribution</span>
            <span>Issued</span>
          </div>
          {rows.map((i) => (
            <details key={i.hash}>
              <summary>
                <div className="issue-name">
                  <ProjectMark name={i.ticker} logo={tokenImage(i.logo)??i.project.logo} slug={i.project.slug} color={i.project.color} size={42} />
                  <div>
                    <Link className="font-medium hover:underline" href={"/"+network+"/"+i.project.slug+"/launch"}>{i.name} ↗</Link>
                    <small>
                      {i.ticker} · {i.project.name}
                    </small>
                    {i.adaPerToken !== null && (
                      <small className="issue-price">
                        ₳ {i.adaPerToken.toLocaleString("en-US", { maximumSignificantDigits: 5 })} per {i.ticker}
                        <Link className="issue-trade" href={"/" + network + "/" + i.project.slug + "/launch#trade"}>
                          Trade
                        </Link>
                      </small>
                    )}
                  </div>
                </div>
                <div>
                  <b>{i.supply}</b>
                  <small>{i.ticker}</small>
                </div>
                <div>
                  {i.wallets !== null
                    ? i.wallets + " holder wallet" + (i.wallets === 1 ? "" : "s")
                    : i.distributed
                      ? "Distribution confirmed"
                      : "In treasury at issuance"}
                </div>
                <div>{i.at ? moment(i.at) : "Confirmed"}</div>
                <ChevronRight size={16} />
              </summary>
              <div className="issue-info">
                <span>
                  Transaction <code>{shortHash(i.hash)}</code>
                </span>
                <CopyButton text={i.hash} what="issuance ID" />
                {i.unit && (
                  <>
                    <span>
                      Policy <code>{shortHash(i.unit.slice(0, 56))}</code>
                    </span>
                    <CopyButton text={i.unit.slice(0, 56)} what="policy ID" />
                  </>
                )}
                <div className="issue-links">
                  <Link href={"/" + network + (i.id?"/sign/" + i.id:"/explore/transaction/"+i.hash)}>
                    <FileCheck2 size={16} /> Issuance receipt
                  </Link>
                  <Link href={"/" + network + "/" + i.project.slug + "/launch"}>
                    Token page <ArrowUpRight size={15} />
                  </Link>
                  <Link href={"/" + network + "/" + i.project.slug + "/vesting"}>
                    <LockKeyhole size={15} /> Vesting & locks
                  </Link>
                  {i.project.dao && (
                    <Link href={"/" + network + "/" + i.project.slug + "/govern"}>
                      Governance <ArrowUpRight size={15} />
                    </Link>
                  )}
                </div>
              </div>
            </details>
          ))}
        </div>
      ) : (
        <Empty
          text={query ? "No matching assets." : "No token has been issued through this network yet."}
          reset={query ? () => search("") : undefined}
        />
      )}
    </>
  );
}
export function ChooseProject({
  network,
  accounts,
  plans,
  locks,
}: {
  network: string;
  accounts: Listing[];
  plans: string[];
  locks: boolean;
}) {
  const [query, search] = useState("");
  const rows = accounts
    .filter((a) => norm(a.name + " " + a.slug).includes(norm(query)))
    .sort((a, b) => Number(b.signer) - Number(a.signer));
  return (
    <>
      <div className="browse-line">
        <h2>{locks ? "Choose a project to see its releases" : "Launch from an account"}</h2>
        <Find label="Find a project" query={query} change={search} />
      </div>
      {rows.map((p) => (
        <Link
          className="browse-account"
          key={p.slug}
          href={"/" + network + "/" + p.slug + (locks ? "/vesting" : p.signer ? "/launch" : "")}
        >
          <ProjectMark {...p} size={40} />
          <span>
            <b>{p.name}</b>
            <small>{p.signer ? "You sign" : "/" + p.slug}</small>
          </span>
          <b>{locks ? "View releases" : plans.includes(p.slug) ? "Continue setup" : p.signer ? "Set up token" : "View account"}</b>
          <ChevronRight size={15} />
        </Link>
      ))}
      {!rows.length && (
        <Empty
          text={
            query
              ? "No matching projects."
              : locks
                ? "No projects with open accounts."
                : "No other accounts to launch from. Start on your own above."
          }
          reset={query ? () => search("") : undefined}
        />
      )}
    </>
  );
}
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const dollars = (n: number | null) => (n === null ? "—" : usd.format(n));
const storage = "yakusoku/mainnet/pools/watchlist";
export function Pools({ pairs, unavailable }: Awaited<ReturnType<typeof marketPools>>) {
  const [query, search] = useState(""),
    [scope, choose] = useState("All pools"),
    [sort, order] = useState("Liquidity");
  const [stars, save] = useState<string[]>([]),
    [issue, warn] = useState(false);
  useEffect(() => {
    try {
      const ids = JSON.parse(localStorage.getItem(storage) || "[]");
      if (Array.isArray(ids)) save(ids.filter((id) => typeof id === "string"));
    } catch {
      warn(true);
    }
  }, []);
  function toggle(unit: string) {
    const next = stars.includes(unit) ? stars.filter((s) => s !== unit) : [...stars, unit];
    save(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      warn(true);
    }
  }
  const rows = pairs
    .filter(
      (p) =>
        (scope === "All pools" || stars.includes(p.unit)) && norm([p.name, p.symbol, p.unit, p.dex].join(" ")).includes(norm(query)),
    )
    .sort((a, b) =>
      sort === "Liquidity"
        ? b.usd - a.usd
        : sort === "Volume"
          ? (b.volume ?? -1) - (a.volume ?? -1)
          : (b.change ?? -Infinity) - (a.change ?? -Infinity),
    );
  const stamps = pairs.flatMap((p) => (p.at ? [p.at] : []));
  return (
    <>
      <div className="browse-line">
        <h2>Cardano markets</h2>
        <Refresh interval={65000} />
      </div>
      <p className="browse-note">
        Mainnet only · ADA estimates from the most liquid matching pool per tracked asset on DEX Screener.{" "}
        {stamps.length === pairs.length && stamps.length > 0 ? "Oldest quote " + moment(Math.min(...stamps)) + "." : ""}
      </p>
      <div className="browse-line">
        <Filters options={["All pools", "Watchlist"]} value={scope} set={choose} />
        <div className="pool-tools">
          <Find label="Find a token" query={query} change={search} />
          <Select
            label="Sort pools by"
            value={sort}
            onChange={order}
            options={["Liquidity", "Volume", "24h change"].map((v) => ({ value: v, label: v }))}
          />
        </div>
      </div>
      {issue && <p role="status">Watchlist changes are available until you close this page.</p>}
      {!!unavailable && (
        <p role="status" className="browse-note">
          {unavailable} assets have no available ADA quote. Refresh to check again.
        </p>
      )}
      {rows.length ? (
        <div className="pool-table">
          <div className="pool-head">
            <span>Asset / pool</span>
            <span>Price · ADA</span>
            <span>24h</span>
            <span>Volume · 24h</span>
            <span>Liquidity</span>
          </div>
          {rows.map((p) => (
            <div key={p.unit} className="pool-row">
              <button onClick={() => toggle(p.unit)} aria-label={"Watch " + p.symbol} aria-pressed={stars.includes(p.unit)}>
                <Star size={17} fill={stars.includes(p.unit) ? "currentColor" : "none"} />
              </button>
              <a href={p.url} target="_blank" rel="noreferrer">
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.symbol} · {p.dex}
                  </small>
                </span>
                <ArrowUpRight size={14} />
              </a>
              <strong>≈ {p.price}</strong>
              <span className={p.change == null ? "" : p.change < 0 ? "down" : "up"}>
                {p.change == null ? "—" : (p.change > 0 ? "+" : "") + p.change + "%"}
              </span>
              <span>{dollars(p.volume)}</span>
              <span>{dollars(p.usd)}</span>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          text={
            !pairs.length
              ? "No pool prices available."
              : scope === "Watchlist" && !stars.length
                ? "Star a pool to follow it on this device."
                : "No matching pools."
          }
          reset={
            pairs.length
              ? () => {
                  search("");
                  choose("All pools");
                }
              : undefined
          }
        />
      )}
    </>
  );
}
