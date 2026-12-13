"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Check, ChevronDown, Download, FileSpreadsheet, Repeat2, Trash2, Upload, X } from "lucide-react";
import { shortAddress } from "@/lib/address";
import { clean, money, tokenOf, type Token } from "@/lib/format";
import {
  checkRun,
  MAX_PAYROLL_BYTES,
  parsePayroll,
  readTemplates,
  roster,
  type ConfirmedRun,
  type PayrollLine,
  type PayrollRun,
} from "@/lib/payroll";
import type { AccountView } from "@/lib/server/accounts";
import { TextField } from "../form";
import { Select } from "../select";
import styles from "./payroll.module.css";

export type Source = "Spreadsheet" | "Templates" | "Repeat payment";
const tools = { Spreadsheet: FileSpreadsheet, Templates: Bookmark, "Repeat payment": Repeat2 };

function download(file: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PayrollTools({
  view,
  you,
  tokens,
  unit,
  recent,
  repeat,
  current,
  open,
  setOpen,
  source,
  setSource,
  apply,
}: {
  view: AccountView;
  you: string;
  tokens: Token[];
  unit: string;
  repeat?: string;
  recent: ConfirmedRun[] | null;
  current: PayrollLine[];
  open: boolean;
  setOpen: (value: boolean) => void;
  source: Source | null;
  setSource: (value: Source | null) => void;
  apply: (lines: PayrollLine[]) => void;
}) {
  const [saved, setSaved] = useState<PayrollRun[]>([]);
  const [storageError, setStorageError] = useState("");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const requested = repeat && recent?.find((r) => r.id === repeat);
  const [selection, select] = useState(requested ? requested.name : "");
  const [reading, loading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [notice, announce] = useState("");
  const [remove, confirmRemove] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const store = ["yk:payroll:v1", view.network, view.slug, view.marker, you].join(":");
  const canSave = current.length > 0 && !checkRun(current, view.payees, tokens).errors.length;
  const named = clean(name, 48);
  const exists = saved.some((r) => r.name.toLowerCase() === named.toLowerCase());
  const spreadsheet = source === "Spreadsheet";
  const choices = source === "Templates" ? saved : recent;
  const chosen = choices?.find((r) => r.name === selection);
  const preview = spreadsheet
    ? text.trim() && !reading && !fileError
      ? parsePayroll(text, view.payees, tokens, unit)
      : null
    : chosen
      ? checkRun(chosen.lines, view.payees, tokens)
      : null;

  useEffect(() => {
    try {
      setSaved(readTemplates(localStorage.getItem(store)));
      setStorageError("");
    } catch {
      setSaved([]);
      setStorageError("Couldn’t read templates in this browser. You can still use a spreadsheet or a confirmed payment.");
    }
  }, [store]);

  function updateTemplates(next: PayrollRun[], message: string) {
    try {
      const stored = readTemplates(localStorage.getItem(store));
      if (JSON.stringify(stored) !== JSON.stringify(saved)) {
        setSaved(stored);
        select("");
        confirmRemove(false);
        announce("Templates changed in another tab. Check them before trying again.");
        return;
      }
      localStorage.setItem(store, JSON.stringify(next));
      setSaved(next);
      if (next.length > saved.length) setSource(null);
      announce(message);
      setName("");
      select("");
      confirmRemove(false);
    } catch {
      setStorageError("Couldn’t update templates. Check this browser’s storage settings and reload.");
    }
  }
  function choose(next: Source | null) {
    setSource(next);
    select("");
    setFileError("");
    setText("");
    announce("");
    confirmRemove(false);
  }
  async function read(file: File) {
    setText("");
    setFileError("");
    if (file.size > MAX_PAYROLL_BYTES) return setFileError("Use a spreadsheet under 512 KB.");
    loading(true);
    try {
      const next = await file.text();
      if (!next.trim()) throw new Error();
      setText(next);
    } catch {
      setFileError("Couldn’t read payments. Try a CSV file or paste the rows below.");
    } finally {
      loading(false);
    }
  }

  return (
    <section className={"ledger-box " + styles.tools}>
      <button
        className={styles.title}
        aria-expanded={open}
        disabled={reading}
        onClick={() => {
          choose(null);
          setOpen(!open);
        }}
      >
        <span>Payroll tools</span>
        <ChevronDown size={18} />
      </button>
      {!open ? (
        <small>Import a list, use a template or repeat a payment.</small>
      ) : (
        <>
          <div className={styles.actions}>
            {(Object.keys(tools) as Source[]).map((key) => {
              const Icon = tools[key];
              return (
                <button
                  key={key}
                  className="pill"
                  disabled={reading}
                  aria-pressed={source === key}
                  onClick={() => choose(source === key ? null : key)}
                >
                  <Icon size={16} />
                  {key}
                </button>
              );
            })}
          </div>
          {source && (
            <div className={styles.panel}>
              {spreadsheet ? (
                <>
                  <div className={styles.actions}>
                    <button type="button" className="pill" disabled={reading} onClick={() => fileInput.current?.click()}>
                      <Upload size={15} />
                      {reading ? "Opening…" : "Import CSV"}
                    </button>
                    <input
                      type="file"
                      accept=".csv,.tsv,text/csv,text/tab-separated-values"
                      hidden
                      ref={fileInput}
                      aria-label="Payroll file"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void read(f);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className={styles.inline}
                      onClick={() => download("payroll-roster.csv", roster(view.payees, unit))}
                    >
                      <Download size={15} />
                      Download roster
                    </button>
                  </div>
                  <label>
                    Paste spreadsheet rows
                    <textarea
                      rows={4}
                      placeholder="Name,Amount,Tag"
                      spellCheck={false}
                      disabled={reading}
                      value={text}
                      onChange={(e) => {
                        setText(e.target.value);
                        setFileError("");
                      }}
                    />
                  </label>
                  <small>
                    Include Name or Address and Amount. Separate columns with commas or tabs. Use a decimal point and no thousands
                    separators.
                  </small>
                  <small>
                    Tag and Asset are optional. Amounts use {tokens.find((t) => t.unit === unit)?.ticker} unless you specify ADA
                    or a full token identifier in Asset.
                  </small>
                  {unit !== "lovelace" && <code>{unit}</code>}
                  {fileError && (
                    <div className="text-refused-text" role="alert">
                      {fileError}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {source === "Templates" && !storageError && (
                    <>
                      <small>
                        Save recipients, amounts, assets and tags for this signer and account. Anyone with access to this
                        browser’s storage could read them.
                      </small>
                      <div className={styles.save}>
                        <TextField
                          label="Template name"
                          maxLength={48}
                          placeholder="Monthly team"
                          value={name}
                          onChange={setName}
                        />
                        <button
                          className="pill"
                          disabled={!canSave || !named || exists || !!chosen}
                          onClick={() =>
                            updateTemplates([{ name: named, lines: current }, ...saved], "Saved “" + named + "” on this browser.")
                          }
                        >
                          <Bookmark size={15} /> Save template
                        </button>
                      </div>
                      {exists ? (
                        <small>That name is taken. Choose another.</small>
                      ) : !canSave && !chosen ? (
                        <small>Choose recipients and enter their amounts below to save a template.</small>
                      ) : null}
                    </>
                  )}
                  {source === "Templates" && storageError && <div role="alert">{storageError}</div>}
                  {source === "Repeat payment" && repeat && !requested && !chosen && (
                    <small role="alert">
                      That payment is unavailable. Only confirmed payments from this account can be repeated.
                    </small>
                  )}
                  {choices?.length ? (
                    <label>
                      {source === "Templates" ? "Saved templates" : "Recent confirmed payments"}
                      <Select
                        variant="field"
                        value={selection}
                        onChange={(v) => {
                          select(v);
                          confirmRemove(false);
                          announce("");
                        }}
                        options={[
                          { value: "", label: "Select a " + (source === "Templates" ? "template" : "payment") },
                          ...choices.map((r) => ({
                            value: r.name,
                            label: r.name + " · " + r.lines.length + " " + (r.lines.length === 1 ? "recipient" : "recipients"),
                          })),
                        ]}
                      />
                    </label>
                  ) : source === "Repeat payment" ? (
                    <small>
                      {recent ? "No confirmed payments to repeat yet." : "Recent payments couldn’t load. Refresh to try again."}
                    </small>
                  ) : null}
                  {chosen && source === "Repeat payment" && (
                    <small>The original payment was confirmed. Continuing prepares a separate payment for fresh approval.</small>
                  )}
                  {chosen && source === "Templates" && (
                    <div className={styles.actions}>
                      <button
                        className={styles.inline}
                        onClick={() =>
                          remove
                            ? updateTemplates(
                                saved.filter((r) => r !== chosen),
                                "Template removed.",
                              )
                            : confirmRemove(true)
                        }
                      >
                        <Trash2 size={15} /> {remove ? "Confirm removal" : "Remove template"}
                      </button>
                      {remove && <button onClick={() => confirmRemove(false)}>Keep template</button>}
                    </div>
                  )}
                </>
              )}
              {!!preview?.errors.length && (
                <div className={styles.issues} role="alert">
                  <strong>
                    {preview.errors.length} {preview.errors.length === 1 ? "issue" : "issues"} · No changes applied
                  </strong>
                  <ol>
                    {preview.errors.slice(0, 30).map((e) => (
                      <li key={e.row}>
                        Row {e.row} · {e.message}
                      </li>
                    ))}
                  </ol>
                  {preview.errors.length > 30 && <small>Showing the first 30 issues.</small>}
                  {preview.correction && (
                    <button className={styles.inline} onClick={() => download("payroll-corrections.csv", preview.correction!)}>
                      <Download size={15} />
                      Download all rows for correction
                    </button>
                  )}
                </div>
              )}
              {!!preview?.lines.length && (
                <>
                  <strong>
                    {preview.lines.length} {preview.lines.length === 1 ? "recipient" : "recipients"} ready
                  </strong>
                  <ul className={styles.preview}>
                    {preview.lines.map((line) => {
                      const person = view.payees.find((p) => p.address === line.address)!;
                      const token = tokens.find((t) => t.unit === line.unit) ?? tokenOf(line.unit);
                      return (
                        <li key={line.address}>
                          <div>
                            {person.label}
                            <small title={person.address}>
                              {shortAddress(person.address)}
                              {line.tag && " · " + line.tag}
                            </small>
                          </div>
                          <div>
                            {money(line.unit, line.amount, token).text}
                            {line.unit !== "lovelace" && (
                              <small>
                                {line.unit.slice(0, 8)}…{line.unit.slice(-6)}
                              </small>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <small>
                    This replaces the current recipients, amounts, reason and link. Check the new payment below before review.
                  </small>
                </>
              )}
              <div className={styles.actions}>
                {!!preview?.lines.length && (
                  <button
                    className="pill primary"
                    onClick={() => {
                      apply(preview.lines);
                      choose(null);
                      announce(
                        "Loaded " +
                          preview.lines.length +
                          (preview.lines.length === 1 ? " recipient." : " recipients.") +
                          " Enter a new reason before review.",
                      );
                    }}
                  >
                    <Check size={16} />
                    Use these recipients
                  </button>
                )}
                <button className={styles.inline} disabled={reading} onClick={() => choose(null)}>
                  <X size={15} />
                  Close
                </button>
              </div>
            </div>
          )}
          {!!notice && (
            <small className={styles.notice} role="status">
              {notice}
            </small>
          )}
        </>
      )}
    </section>
  );
}
