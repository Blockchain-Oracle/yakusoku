"use client";

import { useEffect, useState } from "react";
import { Check, Copy, FileDown, Link2, Printer } from "lucide-react";
import styles from "./receipt.module.css";

function useClipboard() {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setManual("");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setManual(value);
    }
  }
  return { copy, copied, manual };
}

export function CopyTransaction({ hash }: { hash: string }) {
  const { copy, copied, manual } = useClipboard();
  const label = hash.includes("#") ? "payment reference" : "transaction ID";
  return (
    <>
      <div className={styles.hash}>
        <code>{hash}</code>
        <button type="button" aria-label={"Copy " + label} title={"Copy " + label} onClick={() => copy(hash)}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      <span role="status" className={manual ? undefined : "sr-only"}>
        {manual ? "Select the " + label + " above to copy it." : copied ? "Copied " + label : ""}
      </span>
    </>
  );
}

/** Encode the public ledger route only. A printed receipt must never share a
 * private download path, a project sign link or the signed-in viewer. */
export function ProofCode({ path }: { path: string }) {
  const [code, setCode] = useState<{ path: string; src: string }>();
  useEffect(() => {
    let current = true;
    const url = new URL(path, window.location.origin);
    void import("qrcode")
      .then(({ default: QRCode }) => QRCode.toDataURL(url.href, { scale: 6, margin: 4, errorCorrectionLevel: "M" }))
      .then((src) => {
        if (current) setCode({ path, src });
      })
      .catch(() => {
        /* The adjacent reference and link work independently. */
      });
    return () => {
      current = false;
    };
  }, [path]);
  return code?.path === path ? (
    <a className={styles.qr} href={path} title="Open public proof">
      <img src={code.src} width={108} height={108} alt="Open public proof for this payment" />
    </a>
  ) : null;
}

// The server checks the current wallet and the chain again at download time.
// Keep the receipt visible if either check fails.
export function PaymentDownload({ href, recipient }: { href: string; recipient?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = recipient ? "Payslip (PDF)" : "Download receipt (PDF)";
  async function save(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(href, { cache: "no-store" });
      if (response.status === 401 || response.status === 404) {
        setError("Check that you’re signed in with a wallet that can download this document.");
        return;
      }
      if (!response.ok || response.headers.get("Content-Type")?.split(";")[0] !== "application/pdf") throw new Error();
      const file = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download =
        response.headers.get("Content-Disposition")?.match(/filename="([a-z0-9-]+\.pdf)"/i)?.[1] ??
        (recipient ? "payslip.pdf" : "receipt.pdf");
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch {
      setError("Couldn’t verify and download the PDF. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <a
        className={recipient ? styles.slip : undefined}
        href={href}
        download
        aria-label={recipient ? "Download payslip (PDF) for " + recipient : label}
        aria-busy={busy}
        onClick={save}
      >
        <FileDown size={16} /> {busy ? "Preparing PDF…" : label}
      </a>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}

export function ProofActions({ path, download }: { path: string; download?: string }) {
  const { copy, copied, manual } = useClipboard();
  return (
    <>
      <div className={styles.actions}>
        <button type="button" onClick={() => window.print()} aria-label="Print receipt" title="Print receipt">
          <Printer size={16} />
        </button>
        <button type="button" onClick={() => copy(new URL(path, window.location.origin).href)} aria-live="polite">
          {copied ? <Check size={16} /> : <Link2 size={16} />}
          {copied ? "Copied" : "Copy public link"}
        </button>
        {download && <PaymentDownload href={download} />}
      </div>
      {manual && (
        <label className={styles.manual}>
          Copy this public proof link
          <input readOnly value={manual} onFocus={(e) => e.currentTarget.select()} />
        </label>
      )}
    </>
  );
}
