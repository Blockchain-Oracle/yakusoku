"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarDays, CheckCircle2, ChevronRight, FileCheck2 } from "lucide-react";
import { draftCampaignAction } from "@/lib/actions";
import { addressProblem, shortAddress } from "@/lib/address";
import { money, moment, parseAmount, tokenOf } from "@/lib/format";
import { explorerTx, type Network } from "@/lib/networks";
import type { AccountView } from "@/lib/server/accounts";
import type { campaignView } from "@/lib/server/campaigns";
import { ChainActionButton, TroubleNote, useDraftItem } from "./chain-action";

type Base = { network: Network; slug: string };
type View = Awaited<ReturnType<typeof campaignView>>;
export function CampaignBuilder({
  network,
  slug,
  ready,
  me,
  members,
  overseers,
  threshold,
  balances,
  tokens,
}: Base & Pick<AccountView, "members" | "overseers" | "threshold" | "balances" | "tokens"> & { ready: boolean; me: string }) {
  const { draft, busy, trouble } = useDraftItem(network);
  const [title, setTitle] = useState("");
  const [unit, setUnit] = useState("lovelace");
  const [list, setList] = useState("");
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
  const rows = list.split(/\r?\n/).filter((line) => line.trim());
  let total = 0n;
  let problem = "";
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const [address, value, extra] = row.split(",").map((x) => x.trim());
    const amount = parseAmount(value ?? "", token.decimals);
    const issue =
      addressProblem(address, network, { key: true }) ??
      (seen.has(address)
        ? "Merge the two entries for this address."
        : !amount || extra !== undefined
          ? "Use an address, a comma and a positive amount."
          : "");
    if (issue || !amount) {
      problem = "Row " + (i + 1) + " · " + issue;
      break;
    }
    total += amount;
    seen.add(address);
  }
  const ends = Date.parse(end + "Z");
  const signerCount = members.filter((m) => signers.includes(m.key)).length;
  const available = BigInt(balances.find((b) => b.unit === unit)?.quantity ?? "0");
  if (!problem && total > available) problem = "The campaign budget exceeds the account balance.";
  return (
    <form
      className="reward-grid funding-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem)
          void draft("Connect to prepare a campaign.", (payer) =>
            draftCampaignAction(network, slug, { title, unit, list, windowMinutes, ends, signers, publicList }, payer),
          );
      }}
    >
      <section className="ledger-box campaign-form">
        <h2>Who earned a reward?</h2>
        <label>
          Campaign name
          <input maxLength={72} value={title} required onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Reward asset
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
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
        <label>
          Public recipient list
          <textarea
            value={list}
            onChange={(e) => setList(e.target.value)}
            rows={6}
            required
            spellCheck={false}
            placeholder="Paste one address,amount per line"
          />
        </label>
        <small>Amounts are in {token.ticker}. Use a decimal point and no thousands separators.</small>
        {problem && (
          <div className="text-refused" role="alert">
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
          {rows.length} {rows.length === 1 ? "recipient" : "recipients"} · Plus 2 ada held in reserve and the network fee
        </small>
        <h3>
          Signers · {signerCount} of {threshold} needed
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
        <button
          className="connect-wallet disabled:opacity-50"
          type="submit"
          disabled={busy || !!problem || !publicList || !rows.length || signerCount < threshold}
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
}: Base & Pick<View, "campaigns"> & { address: string; mine: boolean }) {
  const [picked, choose] = useState<string[]>([]);
  const choices = campaigns.filter((c) => mine && c.eligible);
  const selected = choices.filter((c) => picked.includes(c.id));
  if (!campaigns.length)
    return (
      <section className="ledger-box">
        <h2>No funded campaigns yet</h2>
        <p>This project’s confirmed campaigns will appear here after account approval.</p>
      </section>
    );
  return (
    <div className="min-w-0 space-y-4">
      {choices.length > 0 && (
        <div className="flex items-center justify-between gap-4">
          <h2>Available to claim</h2>
          <button className="underline" onClick={() => choose(selected.length === choices.length ? [] : choices.map((c) => c.id))}>
            {selected.length === choices.length ? "Clear" : "Select all"}
          </button>
        </div>
      )}
      {campaigns.map((c) => (
        <article className="ledger-box" key={c.id}>
          <div className="flex justify-between gap-3 flex-wrap">
            <h2 className="break-words min-w-0">{c.title}</h2>
            <strong className="text-accent">{c.state}</strong>
          </div>
          <p>
            {money(c.unit, c.budget).text} funded for {c.count} {c.count === 1 ? "recipient" : "recipients"}
          </p>
          <div className="mt-4 flex items-center gap-2 text-ink-2 text-[13px]">
            <CalendarDays size={16} />
            {c.state === "Under review" ? "Claims open " + moment(c.opens) : "Claim deadline " + moment(c.ends)}
          </div>
          {c.due !== null && (
            <label className="claim-check my-5 font-medium">
              {mine && c.eligible && (
                <input
                  type="checkbox"
                  checked={picked.includes(c.id)}
                  onChange={(e) => choose(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))}
                />
              )}
              {BigInt(c.due) > 0n
                ? (c.eligible ? "Available" : c.state === "Ended" ? "Uncollected at close" : "Listed amount") +
                  " · " +
                  money(c.unit, c.due).text
                : c.receipts.length
                  ? "Fully collected"
                  : "Address not on this list"}
            </label>
          )}
          {c.receipts.map((r) => {
            const url = explorerTx(network, r.hash);
            const ref = r.hash + "#" + r.index;
            return (
              <div key={ref} className="my-4">
                <div className="flex gap-2 items-center">
                  <CheckCircle2 size={16} />
                  {money(c.unit, r.paid).text} received
                </div>
                <code className="break-all text-xs">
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
          <Link href={"/" + network + "/sign/" + c.id} className="mt-4 flex items-center gap-2 text-[13px]">
            <FileCheck2 size={16} />
            Funding receipt and public list <ChevronRight size={14} />
          </Link>
        </article>
      ))}
      {mine && selected.length > 0 && (
        <section className="ledger-box">
          <h2>Review your claim</h2>
          <p>
            To {shortAddress(address)} · One approval · {selected.length} {selected.length === 1 ? "receipt" : "receipts"}
          </p>
          {selected.map((c) => (
            <div key={c.id} className="money-line">
              <span>{c.title}</span>
              <strong className="ml-auto">{money(c.unit, c.due!).text}</strong>
            </div>
          ))}
          <ChainActionButton
            network={network}
            slug={slug}
            action={{ kind: "campaign-claim", ids: selected.map((c) => c.id), address }}
            what="Collect campaign rewards"
            sentLine="Rewards paid. Check the receipts above."
            full
          >
            Review and claim
          </ChainActionButton>
        </section>
      )}
    </div>
  );
}
