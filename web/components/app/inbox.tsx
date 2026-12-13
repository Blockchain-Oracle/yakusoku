"use client";

import { ArrowDownLeft, ArrowRight, ChevronRight, CreditCard, Eye, EyeOff, FileText, ScanLine } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { shortAddress } from "@/lib/address";
import { NETWORK, type Network } from "@/lib/networks";
import type { portfolio, Entry } from "@/lib/server/portfolio";
import { Mark } from "../mark";
import { Art } from "./art";
import { ChainActionButton } from "./chain-action";
import { PendingClaim, claimTitle } from "./pending";
import { SignInButton } from "./ctas";
import { WalletDocuments } from "./wallet-documents";
import { AddressDialog } from "./address-check";
import { TestFunds } from "./test-funds";
import addressStyles from "./address-check.module.css";

type Inbox = Awaited<ReturnType<typeof portfolio>>;
function List({
  title,
  items,
  empty,
  hidden,
  note,
  cta,
  id,
}: {
  title: string;
  items: Entry[];
  empty: string;
  hidden: boolean;
  /** One line under the heading. */
  note?: string;
  /** What each row opens, said on the row ("Receipt"). */
  cta?: string;
  id?: string;
}) {
  return (
    <section className="ledger-box scroll-mt-28" id={id}>
      <div className="flex items-center justify-between">
        <h2>{title}</h2>
        {!!items.length && <small>{items.length}</small>}
      </div>
      {note && !!items.length && <p className="wallet-list-note">{note}</p>}
      {items.map((e, i) => (
        <Link key={e.href + i} className="money-line" href={e.href}>
          {title==="Coming up" && e.at ? <time className="wallet-date" dateTime={new Date(e.at).toISOString()}>
            <span>{new Date(e.at).toLocaleString("en",{month:"short",timeZone:"UTC"})}</span>{new Date(e.at).getUTCDate()}
          </time> : e.art && <Art className="size-11 object-contain" name={e.art} />}
          <span className="min-w-0 flex-1 break-words">
            <b>{e.title}</b>
            <small>{e.line}</small>
          </span>
          <strong className="max-w-[42%] break-words text-right tabular-nums">{hidden ? "••••" : e.value}</strong>
          {cta && <span className="wallet-row-cta">{cta}</span>}
          <ChevronRight size={14} />
        </Link>
      ))}
      {!items.length && <p>{empty}</p>}
    </section>
  );
}

function Claims({
  network,
  items,
  address,
  hidden,
  checking,
}: {
  checking: Inbox["checking"];
  network: Network;
  items: Entry[];
  address: string;
  hidden: boolean;
}) {
  const [omit, setOmit] = useState<string[]>([]);
  const groups = new Map<string, Entry[]>();
  for (const item of items)
    if (item.claim) {
      const slug = item.claim.slug;
      groups.set(slug, [...(groups.get(slug) ?? []), item]);
    }
  return (
    <section id="claims" className="ledger-box scroll-mt-28">
      <div className="reward-line">
        <h2>Ready to claim</h2>
        <small>{items.length} available</small>
      </div>
      {groups.size > 1 && <p>Review each account separately. Each reward gets its own receipt.</p>}
      {Array.from(groups, ([slug, rows]) => {
        const ids = rows.map((e) => e.claim!.id).filter((id) => !omit.includes(id));
        return (
          <div className="wallet-batch" key={slug}>
            {rows.map((e) => (
              <div key={e.claim!.id} className="money-line">
                <input
                  aria-label={"Include " + e.title}
                  type="checkbox"
                  checked={ids.includes(e.claim!.id)}
                  onChange={(event) => setOmit(event.target.checked ? omit.filter((id) => id !== e.claim!.id) : [...omit, e.claim!.id])}
                />
                <Link href={e.href}>
                  <Art name="gift" className="size-11" />
                  <span className="min-w-0 flex-1">
                    <b>{e.title}</b>
                    <small>{e.line}</small>
                  </span>
                  <strong>{hidden ? "••••" : e.value}</strong>
                  <ChevronRight size={14} />
                </Link>
              </div>
            ))}
            <div className="reward-line flex-wrap pt-4">
              <small>
                {ids.length
                  ? "One signature · " + ids.length + (ids.length === 1 ? " receipt" : " receipts")
                  : "Select at least one reward"}
              </small>
              {checking.some((item) => item.slug === slug) ? (
                <small>Wait for the current claim to confirm.</small>
              ) : (
                <ChainActionButton
                  network={network}
                  slug={slug}
                  action={{ kind: "campaign-claim", ids, address }}
                  key={ids.join(":")}
                  what={claimTitle}
                  disabled={!ids.length}
                  sentLine="Rewards received. See Payments below."
                >
                  Review {ids.length === 2 ? "both" : ids.length > 2 ? "all " + ids.length : "claim"} <ArrowRight size={16} />
                </ChainActionButton>
              )}
            </div>
          </div>
        );
      })}
      {items
        .filter((e) => !e.claim)
        .map((e, i) => (
          <Link key={e.href + i} className="money-line" href={e.href}>
            <Art className="size-11" name={e.art ?? "wallet"} />
            <span className="min-w-0 flex-1">
              <b>{e.title}</b>
              <small>{e.line}</small>
            </span>
            <strong>{hidden ? "••••" : e.value}</strong>
            <ChevronRight size={14} />
          </Link>
        ))}
    </section>
  );
}

export function InboxPage({
  network,
  data,
  name,
  address,
  watch,
  documents,
  problem,
}: {
  network: Network;
  data: Inbox | null;
  name: string;
  address: string;
  watch: boolean;
  documents: boolean;
  problem: string | null;
}) {
  const [hidden, mask] = useState(false);
  const [check, showCheck] = useState(watch);
  const [tab, select] = useState(documents ? "Documents" : "Overview");
  const tabs = watch ? ["Overview", "Cards", "Payments"] : ["Overview", "Cards", "Votes", "Membership", "Approvals", "Payments", "Documents"];
  useEffect(() => {
    const active = document.querySelector<HTMLElement>('#wallet-content .inbox-tabs [aria-pressed="true"]');
    const bar = active?.parentElement;
    if (!bar || !active) return;
    const edges = () => {
      const left = bar.scrollLeft > 1 ? "transparent, black 18px" : "black";
      const right = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1 ? "black calc(100% - 18px), transparent" : "black";
      bar.style.maskImage = `linear-gradient(to right, ${left}, ${right})`;
    };
    const reveal = () => {
      const start = active.getBoundingClientRect().left - bar.getBoundingClientRect().left;
      if (start < 18 || start + active.offsetWidth > bar.clientWidth - 18) bar.scrollLeft += start - (bar.clientWidth - active.offsetWidth) / 2;
      edges();
    };
    reveal();
    bar.addEventListener("scroll", edges, { passive: true });
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      bar.removeEventListener("scroll", edges);
    };
  }, [tab, !!data]);
  const amounts = data?.amounts ?? [];
  const settling = !!data?.checking.length;
  const incomplete = !!data?.missing.length;
  const router = useRouter();
  const refreshAt = data ? Math.min(...[...data.ready, ...data.upcoming, ...data.votes].map((e) => e.refreshAt ?? Infinity)) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(refreshAt)) return;
    // Reconcile against the chain. Never switch to a claim on the local clock alone.
    const timer = setTimeout(() => router.refresh(), Math.max(6000, Math.min(2_147_000_000, refreshAt - Date.now() + 4000)));
    return () => clearTimeout(timer);
  }, [refreshAt, router, data]);
  const list = (title: string, items: Entry[], empty: string) => <List {...{ title, items, empty, hidden }} />;
  return (
    <main className="product-page">
      <div className="page-head wallet-heading">
        <div><h1>My wallet</h1><p className="mt-2 text-ink-2">Your money, pay, unlocks and votes across every project.</p></div>
        <nav className="wallet-switch" aria-label="Wallet source">
          {!watch && <Link href={`/${network}/explore/wallet/pay`}>My pay</Link>}
          {watch ? (
            <Link href={"/" + network + "/explore/wallet"}>My wallet</Link>
          ) : (
            <button aria-pressed={!check} onClick={() => showCheck(false)}>
              My wallet
            </button>
          )}
          <button
            aria-pressed={check}
            onClick={() => {
              showCheck(true);
              requestAnimationFrame(() => document.getElementById("watch-wallet")?.focus());
            }}
          >
            Address view
          </button>
        </nav>
      </div>
      <div className="inbox-grid">
        <div className="inbox-stack">
          <section className="walletCard">
            <div className="flex items-center gap-3 font-medium">
              <Mark />
              <span className="min-w-0 flex-1 truncate">{watch ? "Watching" : name || "Cardano wallet"}</span>
              <button onClick={() => mask(!hidden)} aria-label={hidden ? "Show amounts" : "Hide amounts"}>
                {hidden ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
            <div>
              <small>
                {!data ? "Connect or check a public address" : incomplete ? "Claimable · partial results" : "Available to claim"}
              </small>
              <h2>
                {hidden ? (
                  "••••"
                ) : !data ? (
                  "My wallet"
                ) : amounts[0] ? (
                  <>
                    {amounts[0].value} <span>{amounts[0].ticker}</span>
                  </>
                ) : settling ? (
                  "Confirming…"
                ) : incomplete ? (
                  "Unknown"
                ) : (
                  "Nothing due"
                )}
              </h2>
              {!hidden &&
                amounts.slice(1).map((a, i) => (
                  <p key={i}>
                    + {a.value} {a.ticker}
                  </p>
                ))}
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <span>
                <i aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full bg-orange-500" />
                {NETWORK[network].label}
                {watch ? " · Read only" : ""}
              </span>
              {address && <code>{shortAddress(address)}</code>}
            </div>
          </section>
          <div className={`wallet-quick ${data && !problem ? addressStyles.quick : ""}`}>
            {data && !problem && (
              <AddressDialog network={network} address={address} name={name} mode={watch ? "watch" : "receive"} />
            )}
            {[
              [ArrowDownLeft, "Claims", "Overview"],
              [ScanLine, "Check", ""],
              [CreditCard, "Cards", "Cards"],
              [FileText, "Payments", "Payments"],
            ].map(([Icon, label, to]) => {
              const Glyph = Icon as typeof Eye;
              return (
                <button
                  key={String(label)}
                  onClick={() => {
                    if (!to) {
                      showCheck(!check);
                      return;
                    }
                    if (!data) {
                      showCheck(true);
                      return;
                    }
                    select(String(to));
                    requestAnimationFrame(() => document.getElementById("wallet-content")?.scrollIntoView({ block: "start" }));
                  }}
                >
                  <span>
                    <Glyph size={20} />
                  </span>
                  {String(label)}
                </button>
              );
            })}
          </div>
          {network === "preprod" && !watch && !!data && (
            <TestFunds
              network={network}
              className="wallet-test-money"
              lead="This wallet can get test ada and tUSDM once a day."
            />
          )}
          {check && (
            <section className="ledger-box">
              <h2>Check a wallet</h2>
              <p>View public payments and releases on {NETWORK[network].label}. Signing requires the matching wallet.</p>
              <form method="get" className="mt-4 flex flex-wrap gap-2">
                <input
                  id="watch-wallet"
                  className="scroll-mt-28 min-w-0 flex-1 rounded-lg border bg-paper px-3 py-2"
                  aria-label="Cardano address"
                  name="address"
                  maxLength={160}
                  required
                  defaultValue={watch ? address : ""}
                  placeholder={network === "mainnet" ? "addr1…" : "addr_test1…"}
                />
                <button className="connect-wallet">View address</button>
              </form>
              {problem && <p role="alert">{problem}</p>}
            </section>
          )}
          {data &&
            tab === "Overview" &&
            list(
              "Held",
              [...data.stakes, ...data.cards, ...data.memberships, ...data.positions],
              watch ? "No active cards or locked funds found." : "No voting stake, cards, memberships or locked funds found.",
            )}
        </div>
        <div id="wallet-content" className="inbox-stack scroll-mt-24">
          {data ? (
            <>
              <nav aria-label="Wallet views" className="inbox-tabs">
                {tabs.map((t) => (
                  <button key={t} onClick={() => select(t)} aria-pressed={tab === t}>
                    {t}
                  </button>
                ))}
              </nav>
              {data.checking.map((item) => (
                <PendingClaim key={item.hash} network={network} address={address} {...item} />
              ))}
              {incomplete && (
                <div className="ledger-box" role="status">
                  Some information could not be read for {data.missing.join(", ")}.{" "}
                  <button onClick={() => location.reload()} className="underline">
                    Check again
                  </button>
                </div>
              )}
              {tab === "Overview" && (
                <>
                  {data.ready.length ? (
                    <Claims network={network} address={address} hidden={hidden} items={data.ready} checking={data.checking} />
                  ) : settling || data.upcoming.length ? null : (
                    <section className="ledger-box wallet-clear" id="claims">
                      <div>
                        <h2>{incomplete ? "No claims found so far" : watch ? "No claims due" : "You’re all caught up"}</h2>
                        <p>
                          {incomplete
                            ? "Some projects could not be checked."
                            : "No rewards or scheduled releases are due for this address."}
                        </p>
                        <Link
                          className="fund-link"
                          href={"/" + network + "/explore/rewards" + (watch ? "?address=" + encodeURIComponent(address) : "")}
                        >
                          Explore rewards <ArrowRight size={15} />
                        </Link>
                      </div>
                      <Art name="airdrop" />
                    </section>
                  )}
                  {data.upcoming.length > 0 && list("Coming up", data.upcoming, "")}
                </>
              )}
              {!watch &&
                (tab === "Votes" || tab === "Overview") &&
                data.votes.map((v) => (
                  <Link href={v.href} className="wallet-vote" key={v.href}>
                    <div>
                      <small>{v.line}</small>
                      <h2>{v.title}</h2>
                      <p>{hidden ? "••••" : v.value} available to vote</p>
                      <span>
                        View proposal <ArrowRight size={15} />
                      </span>
                    </div>
                    <Art name="vote" />
                  </Link>
                ))}
              {!watch && tab === "Votes" && (
                <>
                  {!data.votes.length && (
                    <section className="ledger-box">
                      <h2>Voting</h2>
                      <p>No open votes for your available stake.</p>
                      <Link className="fund-link" href={"/" + network + "/explore/governance"}>
                        Explore governance <ArrowRight size={16} />
                      </Link>
                    </section>
                  )}
                  {list("Your stake", data.stakes, "No voting stake in the projects checked.")}
                </>
              )}
              {!watch && tab === "Membership" && (
                <>
                  {list("Memberships & vouchers", data.memberships, "No active memberships or vouchers in this wallet.")}
                  <Link className="ledger-box flex items-center gap-3" href={"/" + network + "/explore/rewards#memberships"}>
                    <Art name="medal" className="size-14" />
                    <span className="flex-1 font-medium">
                      Explore memberships<small>View seasons and refundable deposits</small>
                    </span>
                    <ChevronRight size={16} />
                  </Link>
                </>
              )}
              {tab === "Cards" && list("Spending cards", data.cards, "No cards issued to this address.")}
              {!watch &&
                (tab === "Approvals" || (tab === "Overview" && !!data.approvals.length)) &&
                list("Needs your signature", data.approvals, "You’re up to date.")}
              {!watch && (tab==="Documents" || tab==="Overview") && data.work.length>0 && list("Invoices and milestones", data.work, "")}
              {!watch && tab === "Documents" && <WalletDocuments {...{ network, address, hidden }} />}
              {(tab === "Overview" || tab === "Payments") && (
                <List
                  id="payments"
                  title="Payments"
                  items={data.receipts}
                  hidden={hidden}
                  note="Every payment this wallet received from a project. Each one opens its receipt."
                  cta="Receipt"
                  empty="No project has paid this address yet. When one does, its receipt shows here."
                />
              )}
              {!watch && (tab === "Overview" || tab === "Payments") && (
                <section className="ledger-box">
                  <h2>Documents</h2>
                  <button className="money-line w-full text-left" onClick={() => {
                    select("Documents");
                    requestAnimationFrame(() => document.getElementById("wallet-content")?.scrollIntoView({ block: "start" }));
                  }}>
                    <Art name="proof" className="size-11 object-contain" />
                    <span className="min-w-0 flex-1">
                      <b>Tax report</b>
                      <small>Verified receipts · Detailed or Koinly CSV</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                </section>
              )}
            </>
          ) : (
            <section className="ledger-box">
              <Art name="wallet" className="my-4 w-32" />
              <h2>Your payments across projects</h2>
              <p>Sign in to see upcoming releases, card allowances and requests that need your approval.</p>
              <SignInButton className="mt-6" />
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
