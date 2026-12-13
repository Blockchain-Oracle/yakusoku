"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PendingClaim, claimTitle } from "./pending";
import { CopyButton } from "./copy-text";
import { Art } from "./art";
import { ArrowUpRight, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, FileCheck2 } from "lucide-react";
import { draftCampaignAction } from "@/lib/actions";
import { RewardRecipients, recipientText, type RecipientInput, type RewardContact } from "./reward-recipients";
import { rewardList } from "@/lib/reward-list";
import { shortAddress } from "@/lib/address";
import { money, moment, tokenOf } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import { proofPath } from "@/lib/wallet-report";
import type { AccountView } from "@/lib/server/accounts";
import type { campaignView } from "@/lib/server/campaigns";
import { ChainActionButton, TroubleNote, useDraftItem } from "./chain-action";

type Base = { network: Network; slug: string };
type View = Awaited<ReturnType<typeof campaignView>>;
/** What a funded campaign put on chain: its funding transaction and the list it published. */
export type CampaignFunding = { hash: string | null; root: string; entries: { address: string; amount: string }[] };
export function CampaignBuilder({
  planned,
  network,
  slug,
  ready,
  me,
  members,
  overseers,
  threshold,
  balances,
  tokens,
  contacts,
}: Base &
  Pick<AccountView, "members" | "overseers" | "threshold" | "balances" | "tokens"> & {
    ready: boolean;
    me: string;
    planned?:{unit:string;label:string;amount:string};
    contacts: RewardContact[];
  }) {
  const { draft, busy, trouble } = useDraftItem(network);
  const [title, setTitle] = useState("");
  const [unit, setUnit] = useState(planned?.unit??"lovelace");
  const [input, setInput] = useState<RecipientInput>({
    chosen: [],
    amount: "",
    address: "",
    pasted: "",
    source: contacts.length ? "Accounts" : "Address",
  });
  const list = recipientText(input);
  const [windowMinutes, setWindow] = useState(network === "devnet" ? 1 : 1440);
  const [end, setEnd] = useState("");
  const [signers, setSigners] = useState([me]);
  const [publicList, setPublic] = useState(false);
  if (!ready)
    return (
      <section className="ledger-box">
        <h2>Publish the campaign contract</h2>
        <p>
          The first campaign needs a reference script. Your connected wallet pays the network fee and puts ada into the account’s script
          store. Check the total in your wallet before signing. Later campaigns reuse the same script.
        </p>
        <div className="mt-5">
          <ChainActionButton key="publish" network={network} slug={slug} action={{ kind: "campaign-store" }} what="Publish campaign script">
            Publish once
          </ChainActionButton>
        </div>
      </section>
    );
  const token = tokens.find((t) => t.unit === unit) ?? tokenOf(unit);
  const rows = rewardList(list, network, token.decimals);
  const total = rows.reduce((sum, row) => sum + row.amount, 0n);
  const invalid = rows.find((row) => row.problem);
  let problem = invalid ? "Row " + (invalid.index + 1) + " · " + invalid.problem : "";
  const ends = Date.parse(end + "Z");
  const signerCount = members.filter((m) => signers.includes(m.key)).length;
  const available = BigInt(balances.find((b) => b.unit === unit)?.quantity ?? "0");
  if (!problem && total > available) problem = "The campaign budget exceeds the account balance.";
  const ada = BigInt(balances.find((b) => b.unit === "lovelace")?.quantity ?? "0");
  if (!problem && ada < 2_000_000n + (unit === "lovelace" ? total : 0n))
    problem = "Leave at least 2 ADA for the reserve, plus the transaction fee.";
  const missing = !title.trim()
    ? "Name the campaign."
    : !rows.length
      ? "Choose at least one recipient."
      : problem
        ? problem
        : !Number.isSafeInteger(windowMinutes) || windowMinutes < 1
          ? "Choose how long the list stays open for review."
          : !Number.isFinite(ends)
            ? "Set the claim deadline in UTC."
            : !publicList
              ? "Confirm that this list can be public."
              : signerCount < threshold
                ? "Choose the remaining signers."
                : "";
  const valid = !missing;
  return (
    <form
      className="reward-grid funding-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy)
          void draft("Connect to prepare a campaign.", (payer) =>
            draftCampaignAction(network, slug, { title, unit, list, windowMinutes, ends, signers, publicList }, payer),
          );
      }}
    >
      <section className="ledger-box campaign-form">
        <h2>Who earned a reward?</h2>
        {planned&&<p>{planned.label} allocation at launch · {money(planned.unit,planned.amount,tokens.find(t=>t.unit===planned.unit)).text}. Review prior distributions and the current balance before funding.</p>}
        <label>
          Campaign name
          <input maxLength={72} value={title} required onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Reward asset
          <select
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setPublic(false);
            }}
          >
            {balances.map((b) => (
              <option key={b.unit} value={b.unit}>
                {
                  money(
                    b.unit,
                    b.quantity,
                    tokens.find((t) => t.unit === b.unit),
                  ).text
                }{" "}
                available
              </option>
            ))}
          </select>
        </label>
        {unit !== "lovelace" && <code className="break-all text-xs">{unit}</code>}
        <RewardRecipients
          {...{ input, rows, token, unit, contacts }}
          update={(next) => {
            setInput(next);
            setPublic(false);
          }}
        />
        {problem && !invalid && (
          <div className="text-refused-text" role="alert">
            {problem}
          </div>
        )}
        <label>
          Review period in minutes
          <input type="number" min={1} step={1} required value={windowMinutes || ""} onChange={(e) => setWindow(Number(e.target.value))} />
        </label>
        <small>The review period begins after the signing window closes. Claims stay locked until review ends.</small>
        <label>
          Claim deadline in UTC
          <input type="datetime-local" value={end} required onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="claim-check">
          <input type="checkbox" required checked={publicList} onChange={(e) => setPublic(e.target.checked)} />I can publish these addresses
          and amounts on the campaign receipt.
        </label>
      </section>
      <aside className="ledger-box campaign-form">
        <h2>From the treasury</h2>
        <div className="text-[30px] tracking-tight font-semibold">{problem ? "Check list" : money(unit, total, token).text}</div>
        <small>
          {rows.length} {rows.length === 1 ? "recipient" : "recipients"} · At least 2 ADA held in reserve, plus the network fee
        </small>
        <h3>
          Signers · {signerCount} selected · {threshold} required
        </h3>
        {[...members, ...overseers].map((m) => (
          <label className="claim-check" key={m.key}>
            <input
              type="checkbox"
              checked={signers.includes(m.key)}
              disabled={m.key === me}
              onChange={(e) => setSigners(e.target.checked ? [...signers, m.key] : signers.filter((k) => k !== m.key))}
            />
            {m.label || m.key.slice(0, 12)}
            {m.key === me ? " · You" : overseers.includes(m) ? " · Overseer" : ""}
          </label>
        ))}
        {missing && (
          <small role="status" id="funding-next">
            {missing}
          </small>
        )}
        <button
          className="connect-wallet disabled:opacity-50"
          type="submit"
          aria-describedby={missing ? "funding-next" : undefined}
          disabled={busy || !valid}
        >
          {busy ? "Preparing…" : "Review funding"} <ChevronRight size={16} />
        </button>
        <TroubleNote trouble={trouble} />
      </aside>
    </form>
  );
}

export function ClaimList({
  campaigns,
  network,
  slug,
  address,
  mine,
  funding = {},
}: Base & Pick<View, "campaigns"> & { address: string; mine: boolean; funding?: Record<string, CampaignFunding> }) {
  const pending = Array.from(new Set(campaigns.flatMap((c) => (c.checking ? [c.checking] : []))));
  const [picked, choose] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  useEffect(() => {
    const focusReceipt = () => setTarget(location.hash.slice(1));
    focusReceipt();
    window.addEventListener("hashchange", focusReceipt);
    return () => window.removeEventListener("hashchange", focusReceipt);
  }, []);
  const choices = campaigns.filter((c) => mine && c.eligible);
  const selected = choices.filter((c) => picked.includes(c.id));
  const [filter, setFilter] = useState<"all" | "ready" | "received">("all");
  const displayed = campaigns.filter((c) => filter === "all" || (filter === "ready" ? c.eligible : c.receipts.length > 0));
  if (!campaigns.length)
    return (
      <section className="ledger-box">
        <h2>No funded campaigns yet</h2>
        <p>Campaigns will appear here when the account approves funding and the network confirms it.</p>
      </section>
    );
  const totals = new Map<string, bigint>();
  for (const c of selected) totals.set(c.unit, (totals.get(c.unit) ?? 0n) + BigInt(c.due!));
  return (
    <div className="campaign-layout">
      <section className="ledger-box">
        {address && (
          <div className="inbox-tabs">
            <button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              All campaigns
            </button>
            <button aria-pressed={filter === "ready"} onClick={() => setFilter("ready")}>
              Available ({campaigns.filter((c) => c.eligible).length})
            </button>
            <button aria-pressed={filter === "received"} onClick={() => setFilter("received")}>
              Collected
            </button>
          </div>
        )}
        {!displayed.length && (
          <p>{filter === "ready" ? "No verified rewards are available right now." : "No receipts for this address yet."}</p>
        )}
        {displayed.map((c) => {
          const claimed = c.receipts.length > 0 && c.due === "0";
          const status = claimed ? "Collected" : c.eligible ? "Available" : c.state;
          return (
            <article key={c.id} id={"campaign-"+c.id} className="reward-record scroll-mt-28">
              <div className="reward-line">
                <div className="reward-title">
                  {mine && c.eligible && (
                    <input
                      type="checkbox"
                      aria-label={"Select " + c.title}
                      checked={picked.includes(c.id)}
                      onChange={(e) => choose(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))}
                    />
                  )}
                  <Art name={claimed ? "medal" : c.eligible ? "gift" : "coin1"} />
                  <h2>{c.title}</h2>
                </div>
                <span className="reward-state" data-current={claimed || c.eligible}>
                  {status}
                </span>
              </div>
              <div className="reward-meta">
                <span>
                  {money(c.unit, c.budget).text} funded for {c.count} {c.count === 1 ? "recipient" : "recipients"}
                </span>
                <span>
                  <CalendarDays size={14} />
                  {c.state === "Under review"
                    ? "Opens " + moment(c.opens)
                    : c.state === "Ended"
                      ? "Closed " + moment(c.ends)
                      : "Claim by " + moment(c.ends)}
                </span>
              </div>
              <p>Only wallets on the funded list can collect. Each wallet can claim its listed amount once in this period.</p>
              {c.due !== null && BigInt(c.due) > 0n && (
                <div className="reward-line reward-due">
                  <span>{c.eligible ? "Available to claim" : c.state === "Ended" ? "Uncollected at close" : "Listed amount"}</span>
                  <strong>{money(c.unit, c.due).text}</strong>
                </div>
              )}
              {c.due === "0" && !claimed && <p>Address not on this list</p>}
              {c.receipts.map((r) => {
                const url = explorerTx(network, r.hash);
                const ref = r.hash + "#" + r.index;
                return (
                  <div
                    key={ref}
                    id={"receipt-" + r.hash + "-" + r.index}
                    className="reward-receipt"
                    data-focused={target === "receipt-" + r.hash + "-" + r.index}
                  >
                    <div className="reward-line">
                      <span>
                        <CheckCircle2 size={17} />
                        {money(c.unit, r.paid).text} received
                      </span>
                      <CopyButton text={ref} what="receipt reference" label="Copy receipt" />
                    </div>
                    <code>
                      <Link
                        className="underline"
                        prefetch={false}
                        href={"/" + network + "/explore/proof?receipt=" + encodeURIComponent(ref)}
                      >
                        Verify output #{r.index}
                      </Link>{" "}
                      ·{" "}
                      {url ? (
                        <a className="underline" href={url} target="_blank" rel="noreferrer">
                          {ref}
                        </a>
                      ) : (
                        ref
                      )}
                    </code>
                  </div>
                );
              })}
              <FundingPanel
                network={network}
                id={c.id}
                unit={c.unit}
                address={address}
                mine={mine}
                funding={funding[c.id]}
                open={target === "list-" + c.id}
              />
            </article>
          );
        })}
      </section>
      <aside className="ledger-box review-claim">
        {pending.map((hash) => (
          <PendingClaim key={hash} network={network} slug={slug} address={address} hash={hash} />
        ))}
        {pending.length ? null : choices.length > 0 ? (
          <>
            <div className="reward-line">
              <h2>Available to claim</h2>
              <button onClick={() => choose(selected.length === choices.length ? [] : choices.map((c) => c.id))}>
                {selected.length === choices.length ? "Clear" : "Select all"}
              </button>
            </div>
            {!selected.length ? (
              <p>Choose your rewards. You’ll see the exact network fee before signing.</p>
            ) : (
              <>
                {Array.from(totals, ([unit, q]) => (
                  <div key={unit} className="claim-total">
                    {money(unit, q).text}
                  </div>
                ))}
                <small>
                  To {shortAddress(address)} · One approval · {selected.length} {selected.length === 1 ? "receipt" : "receipts"}
                </small>
                <ChainActionButton
                  network={network}
                  slug={slug}
                  action={{ kind: "campaign-claim", ids: selected.map((c) => c.id), address }}
                  key={selected.map((c) => c.id).join(":")}
                  what={claimTitle}
                  sentLine="Rewards paid. View your receipts in My wallet."
                  full
                >
                  Review and claim
                </ChainActionButton>
              </>
            )}
          </>
        ) : (
          <>
            <Art name={address ? "proof" : "wallet"} />
            <h2>
              {!address
                ? "Check eligibility"
                : !mine
                  ? "Read-only view"
                  : campaigns.some((c) => c.due === null)
                    ? "Checking rewards"
                    : "Your rewards"}
            </h2>
            <p>
              {!address
                ? "Connect your wallet or check a Cardano address to see its share of each campaign."
                : !mine
                  ? "Connect the receiving wallet to collect its available rewards."
                  : campaigns.some((c) => c.due === null)
                    ? "Some campaign balances couldn’t be verified. Check again before collecting."
                    : campaigns.some((c) => c.state === "Under review" && BigInt(c.due ?? "0") > 0n)
                      ? "Your listed rewards will be available when the review period ends."
                      : campaigns.some((c) => c.receipts.length)
                        ? "All caught up. Your receipts are also in My wallet."
                        : "No rewards are due for this address."}
            </p>
            {mine && (
              <Link className="pill" href={"/" + network + "/explore/wallet"}>
                My wallet <ChevronRight size={16} />
              </Link>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

/**
 * The campaign's funding receipt and its public list, in place (W09): the transaction that funded it
 * opens on the Explorer's receipt page, and every listed wallet and amount is readable here.
 */
function FundingPanel({
  network,
  id,
  unit,
  address,
  mine,
  funding,
  open,
}: {
  network: Network;
  id: string;
  unit: string;
  address: string;
  mine: boolean;
  funding?: CampaignFunding;
  open: boolean;
}) {
  const scan = funding?.hash ? explorerTx(network, funding.hash) : null;
  return (
    <details id={"list-" + id} className="fund-panel" open={open || undefined}>
      <summary className="fund-link">
        <FileCheck2 size={15} />
        Funding receipt and public list <ChevronDown size={14} />
      </summary>
      {!funding ? (
        <p>This campaign’s list couldn’t be loaded. Reload the page to try again.</p>
      ) : (
        <>
          {funding.hash && (
            <div className="fund-tx">
              <span>Funding transaction</span>
              <Link className="pill" prefetch={false} href={proofPath(network, funding.hash)}>
                Open receipt <ChevronRight size={14} />
              </Link>
              {scan && (
                <a className="fund-scan" href={scan} target="_blank" rel="noreferrer">
                  {/cardanoscan/.test(scan) ? "Cardanoscan" : /cexplorer/.test(scan) ? "Cexplorer" : "Block explorer"} <ArrowUpRight size={13} />
                </a>
              )}
              {/^[0-9a-f]{12}$/.test(id) && (
                <Link className="fund-scan" prefetch={false} href={"/" + network + "/sign/" + id}>
                  Approvals <ChevronRight size={13} />
                </Link>
              )}
            </div>
          )}
          <h3>
            Public list · {funding.entries.length} {funding.entries.length === 1 ? "wallet" : "wallets"}
          </h3>
          <div className="fund-list">
            {funding.entries.map((e) => (
              <div key={e.address} className="fund-row" data-you={e.address === address || undefined}>
                <code title={e.address}>{shortAddress(e.address)}</code>
                {e.address === address && <small>{mine ? "You" : "This address"}</small>}
                <CopyButton text={e.address} what="address" label="Copy" />
                <strong>{money(unit, e.amount).text}</strong>
              </div>
            ))}
          </div>
          <small className="fund-root">
            Entitlement root <code>{funding.root}</code>
          </small>
        </>
      )}
    </details>
  );
}
