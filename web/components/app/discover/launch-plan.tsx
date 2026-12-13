"use client";

import { categories, categoryKeys, validateBudgets, type Category, type Budget } from "@/lib/launch-budget";
import { shareOf } from "@/lib/token-distribution";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { Select } from "../select";
import { RewardRecipients, recipientText, type RecipientInput, type RewardContact } from "../reward-recipients";
import { rewardList } from "@/lib/reward-list";
import { parseAmount, quantity } from "@/lib/format";
import { saveTokenAction } from "@/lib/actions";
import type { Network } from "@/lib/networks";
import type { GovernView } from "@/lib/server/govern";

const bytes = (value: string) => new TextEncoder().encode(value.trim()).length;
const decimal = (q: string, d: number) => quantity(q, d).replace(/,/g, "");
export function Allocation({
  ticker,
  decimals,
  total,
  assigned,
  budgets = [],
}: {
  ticker: string;
  decimals: number;
  total: bigint;
  assigned: bigint;
  budgets?: Budget[];
}) {
  const reserved = assigned + budgets.reduce((a, b) => a + BigInt(b.amount), 0n);
  const overflow = reserved > total;
  const label = (amount: bigint) => quantity(amount, decimals) + " " + ticker;
  const rows = [
    { label: "Recipients", amount: assigned },
    ...budgets.map((b) => ({ label: categories[b.category], amount: BigInt(b.amount) })),
    { label: "Unallocated treasury", amount: overflow ? 0n : total - reserved },
  ];
  const palette = ["#3668e8", "#6d57bd", "#3bafba", "#62728c", "#99b6ff", "#adb5d8", "#a8d9d9"];
  let running = 0n;
  const slices = rows.map((r, i) => {
    const percent = () => (total > 0n ? Math.min(100, Number((running * 10000n) / total) / 100) : 0);
    const start = percent();
    running += r.amount;
    return palette[i] + " " + start + "% " + percent() + "%";
  });
  return (
    <section className="ledger-box token-alloc">
      <h2>Initial allocation</h2>
      <div
        className="token-donut"
        style={{
          background: total <= 0n ? "var(--hairline)" : "conic-gradient(" + slices.join(",") + ")",
        }}
      >
        <div>
          <small>Fixed supply</small>
          <strong>{total > 0n ? quantity(total, decimals) : "—"}</strong>
          <span>{ticker}</span>
        </div>
      </div>
      {rows.map((r, i) => (
        <div className="browse-line" key={r.label}>
          <span>
            <i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 5, background: palette[i], marginRight: 6 }} />
            {r.label}
          </span>
          <b>
            {label(r.amount)} <small>{total > 0n && !overflow && shareOf(r.amount, total)}</small>
          </b>
        </div>
      ))}
      <p>
        {overflow
          ? "Over supply by " + label(reserved - total)
          : "100% of the supply starts in the project account. Each allocation requires a separate transaction."}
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
  const [planned, plan] = useState<Budget[]>(
    () => initial?.budgets?.map((b) => ({ ...b, amount: decimal(b.amount, initial.decimals) })) ?? [],
  );
  const budgets = planned.map((b) => ({ ...b, amount: String(parseAmount(b.amount, decimals) ?? 0n) }));
  const updatePlan = (c: Category, change: Partial<Budget>) => plan(planned.map((x) => (x.category === c ? { ...x, ...change } : x)));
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
                      : validateBudgets(budgets, assigned, total, Date.now());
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
        budgets,
        holders: rows.map((r) => ({
          address: r.address,
          amount: String(r.amount),
          label:
            contacts.find((c) => c.address === r.address)?.label ?? initial?.holders.find((h) => h.address === r.address)?.label ?? "",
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
            <input
              inputMode="decimal"
              placeholder="0"
              value={supply}
              onChange={(e) => setSupply(e.target.value)}
              maxLength={32}
              required
            />
          </label>
          <label>
            Decimal places
            <Select
              variant="field"
              value={String(decimals)}
              onChange={(v) => setDecimals(Number(v))}
              options={Array.from({ length: 9 }, (_, n) => ({ value: String(n), label: String(n) }))}
            />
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
        <section className="ledger-box stack">
          <h2>Plan the remaining supply</h2>
          <p>Choose budgets to fund after minting. Anything left stays in the treasury. Dates use midnight UTC.</p>
          {categoryKeys.map((c) => {
            const row = planned.find((b) => b.category === c);
            return (
              <div key={c} className="stack">
                <label>
                  <input
                    type="checkbox"
                    checked={!!row}
                    onChange={(e) =>
                      plan(e.target.checked ? [...planned, { category: c, amount: "" }] : planned.filter((x) => x.category !== c))
                    }
                  />{" "}
                  {categories[c]}
                </label>
                {row && (
                  <div className="pool-entries">
                    <label>
                      {categories[c]} amount
                      <input
                        inputMode="decimal"
                        placeholder="0"
                        value={row.amount}
                        onChange={(e) => updatePlan(c, { amount: e.target.value })}
                      />
                    </label>
                    {(c === "team" || c === "investor") && (
                      <>
                        <label>
                          Cliff date
                          <input type="date" value={row.cliff ?? ""} onChange={(e) => updatePlan(c, { cliff: e.target.value })} />
                        </label>
                        <label>
                          At cliff (%)
                          <input
                            inputMode="decimal"
                            placeholder="e.g. 25"
                            value={row.share ?? ""}
                            onChange={(e) => updatePlan(c, { share: e.target.value })}
                          />
                        </label>
                        <label>
                          Fully vested
                          <input type="date" value={row.end ?? ""} onChange={(e) => updatePlan(c, { end: e.target.value })} />
                        </label>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>
      <div className="launch-total">
        <Allocation budgets={budgets} total={total} assigned={assigned} ticker={ticker} decimals={decimals} />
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
