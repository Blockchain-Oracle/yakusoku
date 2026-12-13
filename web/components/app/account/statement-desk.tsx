"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  RefreshCw,
  ReceiptText,
} from "lucide-react";
import {
  canUseKoinly,
  period,
  symbol,
  type Period,
  type Statement,
  type StatementParty,
  type ExportType,
  type Balance,
  type Entry,
} from "@/lib/statement";
import { quantity, shortHash } from "@/lib/format";
import { explorerTx, NETWORK } from "@/lib/networks";
import { proofPath } from "@/lib/wallet-report";
import { CopyText } from "../copy-text";
import styles from "./statement.module.css";
import { Select } from "../select";

type Props = { path: string; initial: Period; options: (Period & { label: string })[] };
const amount = (n: string, a: Balance) => quantity(n, a.decimals ?? 0);
const person = (p: StatementParty) => p.label || shortHash(p.key);
const shortDate = (day: string) =>
  new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

async function read(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { signal, cache: "no-store" });
  if (!r.ok) {
    const message = await r.text();
    throw Error(message.length < 200 && !message.includes("<") ? message : "Unable to load the statement. Please try again.");
  }
  return r;
}
export function StatementDesk({ initial, options, path }: Props) {
  const [dates, edit] = useState(initial);
  const [range, select] = useState(initial);
  const [s, set] = useState<Statement>();
  const [error, warn] = useState("");
  const [invalid, problem] = useState("");
  const dirty = dates.from !== range.from || dates.through !== range.through;
  const query = new URLSearchParams({ from: range.from, through: range.through }).toString();
  const endpoint = path + "/export?" + query;
  useEffect(() => {
    const c = new AbortController();
    set(undefined);
    warn("");
    read(endpoint, c.signal)
      .then((r) => r.json())
      .then((data) => {
        if (!c.signal.aborted) set(data);
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      });
    return () => c.abort();
  }, [endpoint, range]);
  function apply(d: Period) {
    try {
      const next = period(d.from, d.through);
      problem("");
      edit(next);
      set(undefined);
      select(next);
      window.history.replaceState(null, "", path + "?" + new URLSearchParams(next).toString());
    } catch (e) {
      problem((e as Error).message);
    }
  }
  return (
    <div className={styles.desk}>
      <div className={styles.filters}>
        <div className={styles.tabs} aria-label="Reporting period">
          {options.map((o) => (
            <button key={o.label} aria-pressed={o.from === range.from && o.through === range.through} onClick={() => apply(o)}>
              {o.label}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(dates);
          }}
        >
          {(["from", "through"] as const).map((k) => (
            <label key={k}>
              {k === "from" ? "From" : "Through"}
              <input
                required
                type="date"
                value={dates[k]}
                max={options[0].through}
                onChange={(e) => {
                  problem("");
                  edit({ ...dates, [k]: e.target.value });
                }}
              />
            </label>
          ))}
          <button type="submit" className="pill">
            Apply
          </button>
        </form>
      </div>
      {invalid && (
        <p className={styles.error} role="alert">
          {invalid}
        </p>
      )}
      {dirty ? (
        <div className={styles.loading}>Apply your dates to refresh the statement and enable downloads.</div>
      ) : error ? (
        <section className="ledger-box" role="alert">
          <h2>Statement unavailable</h2>
          <p>{error}</p>
          <button className="pill mt-4" onClick={() => apply(range)}>
            <RefreshCw size={15} /> Try again
          </button>
        </section>
      ) : !s ? (
        <div className={styles.loading} role="status">
          <LoaderCircle size={20} className="animate-spin" /> Checking transactions, signatures and balances…
        </div>
      ) : (
        <Report key={s.fingerprint} s={s} endpoint={endpoint} refresh={() => apply(range)} />
      )}
    </div>
  );
}
function Report({ s, endpoint, refresh }: { s: Statement; endpoint: string; refresh: () => void }) {
  const [unit, change] = useState(s.assets[0].unit);
  const [format, choose] = useState<ExportType>("journal");
  const [busy, writing] = useState("");
  const [error, warn] = useState("");
  const a = s.assets.find((x) => x.unit === unit)!;
  const entries = s.entries.filter((e) => e.unit === unit);
  const bank = format === "xero" || format === "quickbooks";
  const reason =
    bank && a.decimals === null
      ? "Select an asset with known precision."
      : format === "koinly" && !canUseKoinly(s)
        ? "Use the journal until all tickers and decimal places are known."
        : format !== "journal" && !(bank ? entries : s.entries).some((e) => e.kind !== "unchanged")
          ? "No movements to import in this period."
          : "";
  async function download(kind: string) {
    if (busy) return;
    writing(kind);
    warn("");
    try {
      const r = await read(endpoint + "&format=" + kind + "&unit=" + unit + "&check=" + s.fingerprint);
      const mime = kind === "pdf" ? "application/pdf" : "text/csv";
      if (!r.headers.get("Content-Type")?.startsWith(mime)) throw Error("Sign in again and refresh the statement.");
      const a = document.createElement("a");
      a.download = r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "statement";
      a.href = URL.createObjectURL(await r.blob());
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      writing("");
    }
  }
  return (
    <>
      <div className={styles.top}>
        <div className={styles.summary}>
          <div className={styles.cover}>
            <div className={styles.line}>
              <span>{NETWORK[s.network].label} · Treasury</span>
              <span className={styles.verified}>
                <CheckCircle2 size={14} /> Reconciled
              </span>
            </div>
            <div className={styles.title}>Closing balance</div>
            <div className={styles.balance}>
              {amount(a.closing, a)} <span>{symbol(a)}</span>
            </div>
            <div className={styles.line}>
              <span>
                {shortDate(s.from)} – {shortDate(s.through)} · UTC
              </span>
              <button disabled={!!busy} aria-label="Refresh statement" title="Refresh statement" onClick={refresh}>
                <RefreshCw size={16} />
              </button>
            </div>
          </div>
          <dl className={styles.totals}>
            {(
              [
                ["Opening", "opening"],
                ["Money in", "credits"],
                ["Money out", "debits"],
                ["Fees", "fees"],
              ] as const
            ).map(([label, key]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd data-key={key}>
                  {key === "credits" && BigInt(a.credits) > 0n ? "+" : ""}
                  {amount(a[key], a)}
                </dd>
              </div>
            ))}
          </dl>
          {s.assets.length > 1 && (
            <div className={styles.assets}>
              <label>
                Asset
                <Select
                  label="Asset"
                  value={unit}
                  onChange={change}
                  options={s.assets.map((x) => ({
                    value: x.unit,
                    label: symbol(x) + (x.unit === "lovelace" ? "" : " · " + shortHash(x.unit)),
                  }))}
                />
              </label>
              {unit !== "lovelace" && <code>{unit}</code>}
            </div>
          )}
        </div>
        <aside className={styles.export}>
          <h2>Statement files</h2>
          <p>All assets, approvals and receipt links. The PDF includes the journal CSV.</p>
          <button onClick={() => download("pdf")} disabled={!!busy} className="pill primary">
            <FileText size={17} />
            {busy === "pdf" ? "Preparing PDF…" : "Download PDF"}
            <Download size={16} />
          </button>
          <div className={styles.line}>
            <FileSpreadsheet size={18} />
            <label htmlFor="accounting">Accounting export</label>
          </div>
          <div className={styles.choose}>
            <Select
              id="accounting"
              variant="field"
              className="flex-1"
              value={format}
              onChange={(v) => {
                choose(v as ExportType);
                warn("");
              }}
              options={[
                { value: "journal", label: "Full journal" },
                { value: "xero", label: "Xero" },
                { value: "quickbooks", label: "QuickBooks" },
                { value: "koinly", label: "Koinly Universal" },
              ]}
            />
            <button className="pill" onClick={() => download(format)} disabled={!!busy || !!reason}>
              <Download size={15} />
              {busy === format ? "Saving…" : "CSV"}
            </button>
          </div>
          <p>
            {reason ||
              (bank
                ? symbol(a) + " only · Original quantities. Check import precision before posting. No fiat conversion."
                : format === "journal"
                  ? "All assets with exact base units, signers and file fingerprints."
                  : "All assets · Network fees appear as separate costs.")}
          </p>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </aside>
      </div>
      <section className={styles.ledger}>
        <div className={styles.line}>
          <h2>
            Movements <span>{entries.length}</span>
          </h2>
          <small>{symbol(a)} · UTC</small>
        </div>
        <p>Funds set aside leave the treasury once. Returns count as money in. Fees paid by other wallets are excluded.</p>
        {!!entries.length && (
          <div className={styles.head}>
            <span>Transaction</span>
            <span>Change</span>
            <span>Balance</span>
          </div>
        )}
        {entries.map((e, i) => (
          <Line key={unit + i} e={e} s={s} a={a} />
        ))}
        {!entries.length && <div className={styles.loading}>No movements in this period. The opening and closing balances match.</div>}
      </section>
      <div className={styles.foot}>
        <div>
          Statement fingerprint · SHA-256 <CopyText text={s.fingerprint} label={shortHash(s.fingerprint)} />
        </div>
        <Link href={"/" + s.network + "/" + s.project + "/proof"}>
          Public account proof <ArrowUpRight size={15} />
        </Link>
      </div>
    </>
  );
}
function Line({ e, s, a }: { e: Entry; s: Statement; a: Balance }) {
  const m = s.movements[e.row],
    fee = e.kind === "fee",
    credit = e.kind === "credit";
  const title = fee ? "Network fee" : m.title;
  const sub = fee ? m.title : e.label !== m.title ? e.label : m.reason;
  const url = explorerTx(s.network, m.hash, e.output);
  return (
    <details className={styles.entry}>
      <summary>
        <div className={styles.who}>
          <span data-kind={e.kind}>
            {fee ? <ReceiptText size={16} /> : credit ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
          </span>
          <div>
            <strong>{title}</strong>
            <small>
              {shortDate(m.time.slice(0, 10))} · {m.time.slice(11, 16)}
              {sub && " · " + sub}
            </small>
          </div>
        </div>
        <span data-kind={e.kind}>
          {credit ? "+" : ""}
          {amount(e.amount, a)}
        </span>
        <span>{amount(e.balance, a)}</span>
        <ChevronDown size={16} />
      </summary>
      <div className={styles.details}>
        <dl>
          {[
            ["Purpose", m.reason],
            ["Destination", e.address && e.kind === "debit" ? e.address : ""],
            ["Proposed by", m.proposer ? person(m.proposer) : "No proposer recorded"],
            ["Signed by", m.signers.map(person).join(", ") || "No account approval recorded"],
            ["Checks", m.rules.join(" ")],
            [m.invoice ? "Invoice SHA-256" : "Evidence SHA-256", m.evidence],
            ["Transaction", m.hash],
            ["Block", String(m.block)],
            [
              "Network fee",
              quantity(m.fee, 6) +
                " ADA · " +
                (m.feeSource === "treasury"
                  ? "Treasury"
                  : m.feeSource === "separate"
                    ? "Paid separately"
                    : "Included in net movement where applicable"),
            ],
          ].map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
        <div className={styles.links}>
          {m.payment && (
            <Link className="pill" href={"/" + s.network + "/sign/" + m.payment}>
              View receipt
            </Link>
          )}
          <Link href={proofPath(s.network, m.hash, e.output)} prefetch={false}>
            Verify {e.output !== undefined ? "output #" + e.output : "transaction"}
          </Link>
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>
          )}
        </div>
      </div>
    </details>
  );
}
