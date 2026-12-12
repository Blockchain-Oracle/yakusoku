"use client";

import { useState } from "react";
import { CopyPlus, Check } from "lucide-react";
import type { Draft, DraftPerson } from "@/lib/draft";
import { draftProblems } from "@/lib/draft";
import { recipientIssues } from "@/lib/recipients";
import { shortAddress } from "@/lib/address";
import type { Network } from "@/lib/networks";

type Kind = "signers" | "overseers" | "payees";
type Props = {
  kind: Kind;
  draft: Draft;
  network: Network;
  update: (fn: (d: Draft) => Draft) => void;
  contacts: DraftPerson[];
  approved?: string[];
  onOpenChange?: (active: boolean) => void;
};

export function PeopleImport({ kind, draft, network, update, contacts, approved, onOpenChange }: Props) {
  const [open, toggle] = useState(false);
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const pay = kind === "payees";
  const existing = draft[kind].filter((p) => p.label || p.address || ("total" in p && p.total));
  const known = contacts.filter((p) => !existing.some((a) => a.address === p.address));
  const batch = input
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const cells = line.split(/[,;\t]/).map((x) => x.trim());
      const addressIndex = cells.findIndex((c) => c.startsWith("addr"));
      const position = addressIndex < 0 ? 1 : addressIndex;
      const address = cells[position] ?? "";
      const rest = cells.filter((_, i) => i !== position);
      return { address, label: rest[0] ?? "", total: pay ? (rest[1] ?? "") : "", extra: cells.length > (pay ? 3 : 2) };
    });
  const rows = [...known.filter((p) => selected.includes(p.address)).map((p) => ({ ...p, total: "", extra: false })), ...batch];
  const add = (d: Draft): Draft => ({
    ...d,
    [kind]: [...existing, ...rows.map(({ address, label, total }) => (pay ? { address, label, total } : { address, label }))],
  });
  const errors = draftProblems(add(draft), network, pay ? "payees" : "people");
  const additions = approved ? recipientIssues(add(draft).payees, approved, network) : null;
  const issues = rows.map((p, i) => {
    const prefix = kind + "." + (existing.length + i) + ".";
    const issue = additions?.[existing.length + i];
    return p.extra
      ? "Check the number of columns."
      : p.label.length > 40
        ? "Use a name up to 40 characters."
        : issue?.address ||
          issue?.label ||
          issue?.total ||
          errors[prefix + "address"] ||
          errors[prefix + "label"] ||
          errors[prefix + "total"];
  });
  function reset() {
    onOpenChange?.(false);
    toggle(false);
    setSelected([]);
    setInput("");
  }
  return (
    <div className="batch">
      <button
        className="back-link"
        aria-expanded={open}
        onClick={() => {
          if (open) reset();
          else {
            toggle(true);
            onOpenChange?.(true);
          }
        }}
      >
        <CopyPlus size={16} />
        {open ? "Cancel import" : known.length ? "Choose people or paste a list" : "Paste a list"}
      </button>
      {open && (
        <div className="batch-body">
          {!!known.length && (
            <div className="contact-list">
              <strong>From your accounts</strong>
              {known.map((p) => (
                <label key={p.address} title={p.address}>
                  <input
                    type="checkbox"
                    checked={selected.includes(p.address)}
                    onChange={(e) => setSelected(e.target.checked ? [...selected, p.address] : selected.filter((a) => a !== p.address))}
                  />
                  {p.label}
                  <code>{shortAddress(p.address)}</code>
                </label>
              ))}
            </div>
          )}
          <label>
            Paste rows from a spreadsheet
            <small>
              One name and wallet address per line{pay ? ", with an optional lifetime limit in ADA" : ""}. Separate columns with tabs or
              commas.
            </small>
            <textarea
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder={pay ? "Name, address, optional limit" : "Name, address"}
            />
          </label>
          <div aria-live="polite">
            {rows.map((p, i) => (
              <div key={i} className="contact-preview">
                <span>
                  {p.label || "Row " + (i + 1)} · {shortAddress(p.address)}
                  {p.total ? " · ₳ " + p.total : ""}
                </span>
                {issues[i] ? <span className="text-refused-text">{issues[i]}</span> : <Check size={15} />}
              </div>
            ))}
          </div>
          <button
            className="pill primary"
            disabled={!rows.length || issues.some(Boolean)}
            onClick={() => {
              update(add);
              reset();
            }}
          >
            Add {rows.length || ""} {rows.length === 1 ? kind.slice(0, -1) : kind}
          </button>
        </div>
      )}
    </div>
  );
}
