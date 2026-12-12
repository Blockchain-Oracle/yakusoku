"use client";

import { useState } from "react";
import { Check, FileSpreadsheet, Users, Wallet } from "lucide-react";
import { shortAddress } from "@/lib/address";
import { money, type Token } from "@/lib/format";
import type { rewardList } from "@/lib/reward-list";

export type RewardContact = { address: string; label: string };
type Source = "Accounts" | "Spreadsheet" | "Address";
export type RecipientInput = { chosen: string[]; amount: string; pasted: string; address: string; source: Source };

export function recipientText(input: RecipientInput) {
  switch (input.source) {
    case "Accounts":
      return input.chosen.map((address) => address + "," + input.amount).join("\n");
    case "Spreadsheet":
      return input.pasted;
    case "Address":
      return input.address.trim() ? input.address.trim() + "," + input.amount : "";
  }
}
export function RewardRecipients({
  contacts,
  input,
  update,
  rows,
  token,
  unit,
  launch = false,
}: {
  launch?: boolean;
  contacts: RewardContact[];
  input: RecipientInput;
  update: (input: RecipientInput) => void;
  rows: ReturnType<typeof rewardList>;
  token: Token;
  unit: string;
}) {
  const [search, setSearch] = useState("");
  const { source, chosen, amount } = input;
  const visible = contacts.filter((p) => (p.label + " " + p.address).toLowerCase().includes(search.trim().toLowerCase()));
  const icons = { Accounts: Users, Spreadsheet: FileSpreadsheet, Address: Wallet };
  return (
    <fieldset className="reward-picker">
      <legend>Recipients</legend>
      <div className="inbox-tabs">
        {(Object.keys(icons) as Source[])
          .filter((k) => k !== "Accounts" || contacts.length)
          .map((k) => {
            const Icon = icons[k];
            return (
              <button type="button" key={k} aria-pressed={source === k} onClick={() => update({ ...input, source: k })}>
                <Icon size={15} />
                {k}
              </button>
            );
          })}
      </div>
      {source === "Accounts" && (
        <>
          <div className="reward-line">
            <small>{chosen.length} selected</small>
            <button type="button" onClick={() => update({ ...input, chosen: chosen.length ? [] : visible.map((p) => p.address) })}>
              {chosen.length ? "Clear selection" : "Select all shown"}
            </button>
          </div>
          {contacts.length > 5 && (
            <input
              type="search"
              aria-label="Find a contact"
              placeholder="Search names or addresses"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          <div className="recipient-book">
            {visible.map((p) => (
              <label key={p.address} title={p.address}>
                <input
                  type="checkbox"
                  checked={chosen.includes(p.address)}
                  onChange={(e) =>
                    update({ ...input, chosen: e.target.checked ? [...chosen, p.address] : chosen.filter((a) => a !== p.address) })
                  }
                />
                <span>{p.label}</span>
                <code>{shortAddress(p.address)}</code>
              </label>
            ))}
            {!visible.length && <small>No matching contacts.</small>}
          </div>
        </>
      )}
      {source === "Address" && (
        <label>
          Recipient wallet
          <input
            value={input.address}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => update({ ...input, address: e.target.value })}
            placeholder="Cardano payment address"
            required
          />
        </label>
      )}
      {source === "Spreadsheet" ? (
        <label>
          Paste addresses and amounts
          <textarea
            value={input.pasted}
            onChange={(e) => update({ ...input, pasted: e.target.value })}
            rows={4}
            spellCheck={false}
            placeholder="Address, amount"
            required
          />
          <small>One recipient per line. Use two columns separated by tabs or commas. Enter amounts in {token.ticker}.</small>
        </label>
      ) : (
        <label>
          Amount per person · {token.ticker}
          <input
            inputMode="decimal"
            placeholder="0"
            required
            value={amount}
            onChange={(e) => update({ ...input, amount: e.target.value })}
          />
        </label>
      )}
      {rows.length > 0 && (source === "Spreadsheet" || amount) && (
        <div className="recipient-check" aria-live="polite">
          {rows.map((row) => (
            <div key={row.index}>
              <span>
                {row.index + 1} · {shortAddress(row.address)}
              </span>
              {row.problem ? (
                <span className="text-refused-text">{row.problem}</span>
              ) : (
                <span>
                  {money(unit, row.amount, token).text} <Check size={14} />
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <small>Only the recipients on the selected tab will be included. {launch ? "Addresses and token amounts become public on distribution." : "Names stay private."}</small>
    </fieldset>
  );
}
