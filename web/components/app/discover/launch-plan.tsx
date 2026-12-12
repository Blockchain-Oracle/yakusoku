"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { RewardRecipients, recipientText, type RecipientInput, type RewardContact } from "../reward-recipients";
import { rewardList } from "@/lib/reward-list";
import { parseAmount, quantity } from "@/lib/format";
import { saveTokenAction } from "@/lib/actions";
import type { Network } from "@/lib/networks";
import type { GovernView } from "@/lib/server/govern";

const bytes = (value: string) => new TextEncoder().encode(value.trim()).length;
const decimal = (q: string, d: number) => quantity(q, d).replace(/,/g, "");
export function Allocation({ ticker, decimals, total, assigned }: { ticker: string; decimals: number; total: bigint; assigned: bigint }) {
  const overflow = assigned > total;
  const fraction = total > 0n ? Number((assigned * 10000n) / total) / 100 : 0;
  const label = (amount: bigint) => quantity(amount, decimals) + " " + ticker;
  return (
    <section className="ledger-box token-alloc">
      <h2>Initial allocation</h2>
      <div
        className="token-donut"
        style={{
          background: total <= 0n ? "var(--hairline)" : "conic-gradient(#3668e8 " + Math.min(fraction, 100) + "%, #737bea 0%, #b1bafa)",
        }}
      >
        <div>
          <small>Fixed supply</small>
          <strong>{total > 0n ? quantity(total, decimals) : "—"}</strong>
          <span>{ticker}</span>
        </div>
      </div>
      <div className="browse-line">
        <span>Recipients</span>
        <b>{label(assigned)}</b>
      </div>
      <div className="browse-line">
        <span>{overflow ? "Over supply" : "Project account"}</span>
        <b>{label(overflow ? assigned - total : total - assigned)}</b>
      </div>
      <p>
        {overflow
          ? "Reduce the allocations or increase the supply."
          : "Tokens left in the account follow its spending rules. Vesting and rewards need separate funding."}
      </p>
    </section>
  );
}

export function LaunchPlan({
  network,
  slug,
  contacts,
  initial,
}: {
  network: Network;
  slug: string;
  contacts: RewardContact[];
  initial: GovernView["token"];
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? ""),
    [ticker, setTicker] = useState(initial?.ticker ?? "");
  const [decimals, setDecimals] = useState(initial?.decimals ?? 0),
    [supply, setSupply] = useState(initial ? decimal(initial.supply, initial.decimals) : "");
  const [description, describe] = useState(initial?.description ?? ""),
    [url, website] = useState(initial?.url ?? ""),
    [logo, icon] = useState(initial?.logo ?? "");
  const [split, distribute] = useState(!!initial?.holders.length),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const [input, update] = useState<RecipientInput>({
    chosen: [],
    amount: "",
    address: "",
    source: initial?.holders.length ? "Spreadsheet" : contacts.length ? "Accounts" : "Address",
    pasted: initial?.holders.map((h) => h.address + "," + decimal(h.amount, initial.decimals)).join("\n") ?? "",
  });
  const rows = split ? rewardList(recipientText(input), network, decimals) : [];
  const total = /^\d+(?:\.\d+)?$/.test(supply.trim()) ? (parseAmount(supply.trim(), decimals) ?? 0n) : 0n;
  const assigned = rows.reduce((n, h) => n + h.amount, 0n);
  const badLink = (link: string) => {
    if (!link.trim()) return false;
    try {
      const u = new URL(link.trim());
      return bytes(link) > 64 || !["https:", "ipfs:"].includes(u.protocol) || !u.hostname || !!u.username || !!u.password;
    } catch {
      return true;
    }
  };
  const issue = !name.trim()
    ? "Enter a name."
    : bytes(name) > 28
      ? "Use up to 28 bytes for the token name."
      : !/^[A-Z0-9]{2,9}$/.test(ticker)
        ? "Use 2–9 letters or digits for the ticker."
        : total <= 0n
          ? "Enter a positive supply with up to " + decimals + " decimal places, without commas."
          : total > 9223372036854775807n
            ? "Reduce the supply or decimal places to fit the token quantity."
            : bytes(description) > 64
              ? "Shorten the description to 64 bytes."
              : badLink(url) || badLink(logo)
                ? "Use a public HTTPS or IPFS link of up to 64 bytes."
                : split && !rows.length
                  ? "Choose at least one recipient."
                  : rows.some((h) => h.problem)
                    ? "Check the highlighted addresses and amounts."
                    : assigned > total
                      ? "Allocations exceed the fixed supply."
                      : "";
  async function save() {
    if (issue || busy) return;
    wait(true);
    report("");
    try {
      const result = await saveTokenAction(network, slug, {
        name,
        ticker,
        description,
        url,
        logo,
        decimals,
        supply: String(total),
        holders: rows.map((r) => ({
          address: r.address,
          amount: String(r.amount),
          label: contacts.find((c) => c.address === r.address)?.label ?? initial?.holders.find((h) => h.address === r.address)?.label ?? "",
        })),
      });
      if (!result.ok) {
        report(result.error);
        return;
      }
      if (initial) router.replace("/" + network + "/" + slug + "/launch");
      router.refresh();
    } catch {
      report("Couldn’t confirm that the plan was saved. Reopen the project to check it.");
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="launch-layout"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="campaign-form ledger-box">
        <h2>Token details</h2>
        <div className="token-fields">
          <label>
            Token name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={28} required />
            <small>{bytes(name)} / 28 bytes</small>
          </label>
          <label>
            Ticker
            <input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} maxLength={9} required />
            <small>2–9 letters or digits</small>
          </label>
          <label>
            Fixed supply
            <input inputMode="decimal" placeholder="0" value={supply} onChange={(e) => setSupply(e.target.value)} maxLength={32} required />
          </label>
          <label>
            Decimal places
            <select value={decimals} onChange={(e) => setDecimals(Number(e.target.value))}>
              {Array.from({ length: 9 }, (_, n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
        <details className="token-meta" open={!!(initial?.url || initial?.description || initial?.logo) || undefined}>
          <summary>
            Public description, website and logo <ChevronDown size={16} />
          </summary>
          <label>
            Description
            <textarea value={description} onChange={(e) => describe(e.target.value)} rows={2} />
          </label>
          <label>
            Website
            <input value={url} onChange={(e) => website(e.target.value)} placeholder="https://" />
          </label>
          <label>
            Logo URL
            <input value={logo} onChange={(e) => icon(e.target.value)} placeholder="ipfs://" />
          </label>
          <small>Up to 64 bytes each. These details become public when issued.</small>
        </details>
        <fieldset className="token-choice">
          <legend>Where should the supply go?</legend>
          {["Keep it in the project", "Allocate to recipients"].map((label, i) => (
            <button key={label} type="button" aria-pressed={split === !!i} onClick={() => distribute(!!i)}>
              {split === !!i && <Check size={16} />}
              {label}
            </button>
          ))}
        </fieldset>
        {split && (
          <RewardRecipients
            launch
            contacts={contacts}
            input={input}
            update={update}
            rows={rows}
            token={{ unit: "", name, ticker, decimals }}
            unit=""
          />
        )}
      </div>
      <div className="launch-total">
        <Allocation total={total} assigned={assigned} ticker={ticker} decimals={decimals} />
        <button disabled={busy || !!issue} className="connect-wallet w-full">
          {busy ? "Saving…" : "Save and review"} <ArrowRight size={16} />
        </button>
        {initial && (
          <button
            type="button"
            disabled={busy}
            className="pill w-full"
            onClick={() => router.replace("/" + network + "/" + slug + "/launch")}
          >
            Keep saved plan
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <p role="status">{issue || "Save this plan for the project. You’ll review the deposit and network fee before signing."}</p>
      </div>
    </form>
  );
}
