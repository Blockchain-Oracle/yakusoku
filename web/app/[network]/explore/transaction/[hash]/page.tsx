import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight, CheckCircle2, ChevronDown, Database, ShieldCheck, Wallet } from "lucide-react";
import { CopyButton } from "@/components/app/copy-text";
import { Cardano } from "@/components/app/art";
import { decodeAddress } from "@/lib/address";
import { quantity } from "@/lib/format";
import { devnetTransactionPath } from "@/lib/receipt-links";
import { availability } from "@/lib/server/chain";
import { devnetTransaction, type DevnetOutput } from "@/lib/server/devnet-transaction";
import { proofPath } from "@/lib/wallet-report";
import styles from "./transaction.module.css";

export const metadata = { title: "Transaction · Devnet explorer", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const ada = (amount: string) => quantity(amount, 6) + " ADA";
const reference = (entry: DevnetOutput) => entry.hash + "#" + entry.index;

function Entry({ item, destination = false, returning = false }: { item: DevnetOutput; destination?: boolean; returning?: boolean }) {
  const ref = reference(item);
  const native = item.assets.find((a) => a.unit === "lovelace");
  const tokens = item.assets.filter((a) => a.unit !== "lovelace");
  const wallet = decodeAddress(item.address)?.keyPayment;
  return (
    <article className={styles.entry} id={destination ? String(item.index) : undefined}>
      <div className={styles.row}>
        {destination ? (
          <b>Output #{item.index}</b>
        ) : (
          <a className={styles.source} href={devnetTransactionPath(item.hash) + "#" + item.index} title={ref}>
            {item.hash.slice(0, 8)}…{item.hash.slice(-6)}#{item.index} <ArrowUpRight size={14} />
          </a>
        )}
        {native && <strong>{ada(native.quantity)}</strong>}
      </div>
      <div className={styles.kind}>
        {wallet ? <Wallet size={14} /> : <Database size={14} />}
        {wallet ? "Wallet" : "Script"}
        {returning ? " · Same address as input" : ""}
        {item.datum ? " · Datum" : ""}
        {item.script ? " · Reference script" : ""}
      </div>
      <code>{item.address}</code>
      {tokens.length > 0 && (
        <details className={styles.tokens}>
          <summary>
            {tokens.length} {tokens.length === 1 ? "native asset" : "native assets"} <ChevronDown size={14} />
          </summary>
          {tokens.map((asset) => (
            <div key={asset.unit}>
              <strong>
                {quantity(asset.quantity, 0)} {asset.quantity === "1" ? "base unit" : "base units"}
              </strong>
              <code>{asset.unit}</code>
            </div>
          ))}
        </details>
      )}
      <div className={styles.row}>
        <Link href={proofPath("devnet", item.hash, item.index)} prefetch={false}>
          {destination ? "Verify output" : "Verify source"} <ArrowUpRight size={14} />
        </Link>
        <CopyButton text={ref} what={"reference " + ref} label="Copy reference" />
      </div>
    </article>
  );
}

function Additional({ title, note, entries }: { title: string; note: string; entries: DevnetOutput[] }) {
  if (!entries.length) return null;
  return (
    <details className={styles.more}>
      <summary>
        {title} · {entries.length}
        <ChevronDown size={18} />
      </summary>
      <p>{note}</p>
      <div className={styles.extra}>
        {entries.map((o) => (
          <Entry key={reference(o)} item={o} />
        ))}
      </div>
    </details>
  );
}

export default async function Transaction({ params }: PageProps<"/[network]/explore/transaction/[hash]">) {
  const { network, hash: raw } = await params;
  if (network !== "devnet" || !availability("devnet").open || !/^[a-f0-9]{64}$/i.test(raw)) notFound();
  const hash = raw.toLowerCase();
  const tx = await devnetTransaction(hash);
  if (!tx)
    return (
      <main className={"product-page " + styles.page}>
        <Link href="/devnet/explore/proof" className="back-link">
          <ArrowLeft size={16} />
          Public proof
        </Link>
        <section className="ledger-box mt-6" role="alert">
          <h1>Transaction unavailable</h1>
          <p className="my-4">The local Devnet could not confirm this transaction. Check the ID and network, then try again.</p>
          <code>{hash}</code>
          <a href={devnetTransactionPath(hash)} className="back-link mt-5">
            Try again <ArrowRight size={15} />
          </a>
        </section>
      </main>
    );
  const time = new Date(tx.confirmedAt);
  const from = new Set(tx.inputs.map((o) => o.address));
  return (
    <main className={"product-page " + styles.page}>
      <Link className="back-link" href={proofPath("devnet", hash)} prefetch={false}>
        <ArrowLeft size={16} />
        Public proof
      </Link>
      <div className={styles.top}>
        <div>
          <small>
            <Cardano />
            Cardano · Local Devnet · Test assets
          </small>
          <h1>Transaction</h1>
        </div>
        <span>
          <CheckCircle2 size={17} />
          Confirmed
        </span>
      </div>
      <section className={styles.identity} aria-label="Ledger details">
        <div className={styles.row}>
          <h2>Transaction ID</h2>
          <CopyButton text={hash} what="transaction ID" label="Copy ID" />
        </div>
        <code>{hash}</code>
        <dl>
          <div>
            <dt>Confirmed</dt>
            <dd>
              <time dateTime={tx.confirmedAt}>
                {time.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })} ·{" "}
                {time.toISOString().slice(11, 19)} UTC
              </time>
            </dd>
          </div>
          <div>
            <dt>Network fee</dt>
            <dd>{ada(tx.fee)}</dd>
          </div>
          <div>
            <dt>Block</dt>
            <dd>{tx.block}</dd>
          </div>
          <div>
            <dt>Slot</dt>
            <dd>{tx.slot}</dd>
          </div>
        </dl>
        <details className={styles.block}>
          <summary>
            Block hash <ChevronDown size={14} />
          </summary>
          <code>{tx.blockHash}</code>
        </details>
      </section>
      <div className={styles.flow}>
        <section aria-label="Inputs">
          <h2>
            Inputs <span>{tx.inputs.length}</span>
          </h2>
          {tx.inputs.map((o) => (
            <Entry key={reference(o)} item={o} />
          ))}
        </section>
        <div className={styles.arrow} aria-hidden="true">
          <ArrowRight size={20} />
        </div>
        <section aria-label="Outputs">
          <h2>
            Outputs <span>{tx.outputs.length}</span>
          </h2>
          {tx.outputs.map((o) => (
            <Entry key={o.index} item={o} destination returning={from.has(o.address)} />
          ))}
        </section>
      </div>
      <Additional title="Reference inputs" note="The transaction read these outputs without spending them." entries={tx.references} />
      <Additional title="Collateral" note="The transaction succeeded. These outputs stayed with their owners." entries={tx.collateral} />
      <div className={styles.end}>
        <ShieldCheck size={17} />
        Read from the local Cardano node through Yaci Store.
      </div>
    </main>
  );
}
