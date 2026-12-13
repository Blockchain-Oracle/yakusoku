"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, Gift, Plus, ScanLine, X } from "lucide-react";
import { addressProblem, shortAddress } from "@/lib/address";
import { NETWORK, type Network } from "@/lib/networks";
import type { portfolio } from "@/lib/server/portfolio";
import { ProjectMark } from "./shell";
import { SignInButton } from "./ctas";
import { PendingClaim } from "./pending";
import type { earn } from "@/lib/server/earn";
import { Left } from "./live-time";
import { Art } from "./art";

export function AddressLookup({
  network,
  address,
  path,
  watch,
  problem,
}: {
  network: Network;
  address: string;
  path: string;
  watch: boolean;
  problem: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(address);
  const issue = value.trim() ? addressProblem(value.trim(), network, { key: true }) : null;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setValue(watch ? address : "");
        setOpen(next);
      }}
    >
      <Dialog.Trigger className="pill">
        <ScanLine size={16} />
        {watch ? "Change address" : "Check an address"}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className="focus-box">
          <div className="focus-head">
            <div>
              <span className="network-tag">{NETWORK[network].label}</span>
              <Dialog.Title>Check an address</Dialog.Title>
            </div>
            <Art name="wallet" />
            <Dialog.Close className="grid size-9 shrink-0 place-items-center" aria-label="Close">
              <X size={17} />
            </Dialog.Close>
          </div>
          <form action={path} className="campaign-form p-6">
            <Dialog.Description>
              Look up public rewards without connecting a wallet. Only the recipient can collect them.
            </Dialog.Description>
            <label>
              Cardano payment address
              <textarea
                name="address"
                value={value}
                placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="off"
                rows={3}
                required
                spellCheck={false}
                aria-invalid={!!issue}
              />
            </label>
            {(issue || (value === address && problem)) && (
              <span role="alert" className="text-refused-text">
                {issue || problem}
              </span>
            )}
            <button disabled={!!issue || !value.trim()} className="pill primary disabled:opacity-50">
              Check eligibility <ArrowRight size={15} />
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Project = { logo?:string|null; name: string; color: string | null; slug: string; signer: boolean; count: number };
export function RewardDirectory({
  offers,
  network,
  projects,
  seasons,
  data,
  watch,
  problem,
  address,
  signedIn,
}: {
  network: Network;
  offers: Awaited<ReturnType<typeof earn>>;
  projects: Project[];
  seasons: { id: string; name: string; slug: string; account: string }[];
  data: Awaited<ReturnType<typeof portfolio>> | null;
  watch: boolean;
  problem: string | null;
  address: string;
  signedIn: boolean;
}) {
  const path = "/" + network + "/explore/rewards";
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"funded" | "manage" | "all">(projects.some((p) => p.count) ? "funded" : "all");
  const [kind, filter] = useState("All");
  const listings = offers.listings.filter((l) => kind === "All" || kind === l.kind);
  const canFund = projects.some((p) => p.signer);
  const visible = projects.filter(
    (p) =>
      (scope === "all" || (scope === "manage" ? p.signer : p.count > 0)) && p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const entries = data ? [...data.ready, ...data.upcoming] : [];
  const collected = data?.receipts.filter((r) => r.art === "gift" || r.art === "medal") ?? [];
  return (
    <main className="product-page benefits">
      <section className="reward-stage">
        <div>
          <div className="reward-label">
            <Gift size={16} /> Community rewards · {NETWORK[network].label}
          </div>
          <h1>Rewards</h1>
          <p>
            Projects pay their community here. Campaigns pay a published list of wallets; memberships pay members who deposit. Check
            what your wallet can claim.
          </p>
          <div className="reward-tools">
            {!signedIn ? (
              <SignInButton label="Check my wallet" />
            ) : watch ? (
              <Link className="pill primary" href={path}>
                My rewards
              </Link>
            ) : (
              <Link className="pill primary" href={"/" + network + "/explore/wallet"}>
                My wallet <ArrowUpRight size={15} />
              </Link>
            )}
            <AddressLookup {...{ network, address, path, watch, problem }} />
          </div>
        </div>
        <Art name="gift" />
      </section>
      {problem && (
        <p className="ledger-box" role="alert">
          {problem}
        </p>
      )}
      <section className="earn-board" aria-label="Current rewards">
        <div className="reward-line flex-wrap">
          <h2>Current rewards</h2>
          <div className="earn-kinds">
            {["All", "Campaign", "Membership"].map((k) => (
              <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
                {k === "All" ? k : k + "s"}
              </button>
            ))}
          </div>
        </div>
        {offers.failed.length > 0 && <p role="status">Couldn’t verify all rewards from {offers.failed.join(", ")}. <button className="underline" onClick={()=>window.location.reload()}>Retry</button></p>}
        <div className="earn-list">
          {listings.map((l) => {
            const project = projects.find((p) => p.slug === l.slug)!;
            return (
              <Link key={l.href} href={l.href} className="earn-item">
                <div className="reward-line">
                  <ProjectMark slug={l.slug} name={project.name} logo={project.logo} color={project.color} size={32} />
                  <span className="flex-1">{project.name}</span>
                  <ArrowUpRight size={17} />
                </div>
                <div>
                  <small>
                    {l.kind} · {l.status}
                  </small>
                  <h3>{l.title}</h3>
                </div>
                <div>
                  <small>{l.kind === "Campaign" ? "Total funded" : "Maximum rewards per membership"}</small>
                  <strong>{l.amount}</strong>
                  {l.usd && (
                    <small>
                      {l.usd} · {l.source} {NETWORK[network].test && "reference"}
                    </small>
                  )}
                </div>
                <p>{l.rule}</p>
                <footer>
                  {l.people}
                  {l.until && <Left to={l.until} prefix={l.status === "Open" ? "Closes in " : "Opens in "} />}
                </footer>
              </Link>
            );
          })}
        </div>
        {!listings.length && !offers.failed.length && (
          <p>
            No verified {kind === "All" ? "rewards" : kind.toLowerCase() + "s"} open on {NETWORK[network].label} right now.
          </p>
        )}
      </section>
      <div className="benefit-grid">
        <div>
          {data && (
            <section className="ledger-box">
              <div className="reward-line">
                <h2>{watch ? "Address view" : "Your rewards"}</h2>
                <small>{shortAddress(address)}</small>
              </div>
              {data.checking.map((item) => (
                <PendingClaim key={item.hash} network={network} address={address} {...item} />
              ))}
              {!!data.missing.length && (
                <p role="status">
                  Couldn’t check {data.missing.join(", ")}.{" "}
                  <Link className="underline" href={path + (watch ? "?address=" + encodeURIComponent(address) : "")}>
                    Retry
                  </Link>
                </p>
              )}
              {entries.map((s, i) => (
                <Link className="money-line" key={s.href + i} href={s.href}>
                  <Art name={s.art ?? "payroll"} />
                  <span className="flex-1">
                    <b>{s.title}</b>
                    <small>{s.line}</small>
                  </span>
                  <strong>{s.value}</strong>
                  <ChevronRight size={14} />
                </Link>
              ))}
              {!entries.length && !data.checking.length && (
                <p>
                  {data.missing.length
                    ? "No current rewards found in the projects checked."
                    : collected.length
                      ? "All caught up. You can find your payments below."
                      : "No rewards or releases are due for this address."}
                </p>
              )}
            </section>
          )}
          {!!collected.length && (
            <section className="ledger-box">
              <h2>Collected</h2>
              {collected.map((s, i) => (
                <Link className="money-line" key={s.href + i} href={s.href}>
                  <Art name="medal" />
                  <span className="flex-1">
                    <b>{s.title}</b>
                    <small>{s.line}</small>
                  </span>
                  <strong>{s.value}</strong>
                  <ChevronRight size={14} />
                </Link>
              ))}
            </section>
          )}
          {!data && (
            <section className="ledger-box">
              <h2>How to collect</h2>
              <p>Choose a project to see its funded campaigns and review deadlines. You can check eligibility before you connect.</p>
              <p>Sign once to collect compatible rewards from the same account. Each payment gets a separate receipt.</p>
            </section>
          )}
          <section id="memberships" className="ledger-box scroll-mt-28">
            <h2>Memberships</h2>
            {seasons.map((s) => (
              <Link className="money-line" key={s.id} href={"/" + network + "/" + s.slug + "/membership?season=" + s.id}>
                <Art name="medal" className="size-12" />
                <span className="min-w-0 flex-1 break-words">
                  <b>{s.name}</b>
                  <small>{s.account}</small>
                </span>
                <span className="text-sm">View terms</span>
                <ChevronRight size={15} />
              </Link>
            ))}
            {!seasons.length && <p>No membership seasons published on {NETWORK[network].label} yet.</p>}
            {canFund && (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-semibold">Start a membership season</summary>
                {projects
                  .filter((p) => p.signer)
                  .map((p) => (
                    <Link key={p.slug} className="money-line" href={"/" + network + "/" + p.slug + "/membership?new=1"}>
                      <ProjectMark slug={p.slug} name={p.name} color={p.color} size={32} />
                      <span className="flex-1">{p.name}</span>
                      <Plus size={16} />
                    </Link>
                  ))}
              </details>
            )}
          </section>
        </div>
        <section className="ledger-box reward-projects">
          <div className="reward-line">
            <h2>Projects</h2>
            {canFund && (
              <button
                onClick={() => {
                  setQuery("");
                  setScope("manage");
                }}
              >
                <Plus size={15} /> Fund a campaign
              </button>
            )}
          </div>
          <div className="inbox-tabs">
            <button aria-pressed={scope === "funded"} onClick={() => setScope("funded")}>
              With campaigns
            </button>
            {canFund && (
              <button aria-pressed={scope === "manage"} onClick={() => setScope("manage")}>
                Manage
              </button>
            )}
            <button aria-pressed={scope === "all"} onClick={() => setScope("all")}>
              All projects
            </button>
          </div>
          {projects.length > 5 && (
            <input
              className="reward-find"
              type="search"
              aria-label="Find a project"
              placeholder="Find a project"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {scope === "manage" && <p>Choose the account that will fund the campaign.</p>}
          {visible.map((p) => (
            <Link
              className="money-line"
              key={p.slug}
              href={
                "/" +
                network +
                "/" +
                p.slug +
                "/campaigns" +
                (scope === "manage" ? "?new=1" : watch && !problem ? "?address=" + encodeURIComponent(address) : "")
              }
            >
              <ProjectMark slug={p.slug} name={p.name} color={p.color} size={36} />
              <span className="flex-1">
                <b>{p.name}</b>
                <small>{p.count ? p.count + " funded " + (p.count === 1 ? "campaign" : "campaigns") : "No campaigns yet"}</small>
              </span>
              {scope === "manage" ? <Plus size={17} /> : <ChevronRight size={16} />}
            </Link>
          ))}
          {!projects.length ? (
            <p>
              No open accounts on this network.{" "}
              <Link className="underline" href={"/" + network + "/new"}>
                Open an account
              </Link>
            </p>
          ) : (
            !visible.length && <p>{query ? "No projects match your search." : "No funded campaigns yet."}</p>
          )}
        </section>
      </div>
    </main>
  );
}
