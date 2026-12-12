"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDownToLine, Check, Copy, Hash, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { addressCode, compareAddressCode } from "@/lib/address-check";
import { NETWORK, type Network } from "@/lib/networks";
import { Art } from "./art";
import styles from "./address-check.module.css";

type Wallet = { network: Network; address: string };

// Scan the actual wallet address. Never encode a comparison code, amount,
// name or link. The adjacent selectable address works without the QR library.
function ReceiveQr({ network, address }: Wallet) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let current = true;
    void import("qrcode")
      .then(({ default: QRCode }) => QRCode.toDataURL(address, { margin: 4, scale: 5, errorCorrectionLevel: "M" }))
      .then((url) => { if (current) setSrc(url); })
      .catch(() => { if (current) setSrc(""); });
    return () => { current = false; };
  }, [address]);
  if (src === "") return <div role="status" className={styles.note}>QR unavailable. Copy your address below.</div>;
  return (
    <div className={styles.qr}>
      {src && <img src={src} width={192} height={192} alt={`QR code for your ${NETWORK[network].label} wallet address`} />}
    </div>
  );
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<"copied" | "manual">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
      window.setTimeout(() => setStatus(undefined), 2000);
    } catch {
      setStatus("manual");
    }
  }
  return (
    <button type="button" className={styles.copy} onClick={copy} aria-label={label} aria-live="polite">
      {status === "copied" ? <Check size={15} /> : <Copy size={15} />}
      <span className={status === "manual" ? undefined : styles.copyLabel}>
        {status === "copied" ? "Copied" : status === "manual" ? "Select text to copy" : label}
      </span>
    </button>
  );
}

type Comparison = { value: string; onChange: (text: string) => void };

// The comparison field has no form name. Its contents stay in the current view.
export function AddressCheck({ network, address, comparison }: Wallet & { comparison?: Comparison }) {
  const code = addressCode(network, address);
  const hint = useId();
  if (!code) return null;
  const status = compareAddressCode(code, comparison?.value ?? "");
  return (
    <div className={styles.panel}>
      <div className={styles.caption}>Address check code · {NETWORK[network].label}</div>
      <div className={styles.code}>
        <code>{code}</code>
        <CopyValue key={code} value={code} label="Copy code" />
      </div>
      <div className={styles.note}>
        {comparison
          ? "Call the recipient and compare with their code in My wallet → Receive."
          : "Share the full address for payment. Read this optional code to the payer separately."}
        {" "}Codes can’t prove ownership or approve payments.
      </div>
      {comparison && (
        <div className={styles.compare}>
          <label>
            Recipient’s code (optional)
            <input
              type="text"
              inputMode="numeric"
              spellCheck={false}
              autoComplete="off"
              placeholder="Enter or paste 12 digits"
              value={comparison.value}
              onChange={(e) => comparison.onChange(e.target.value)}
              aria-invalid={status === "mismatch" || status === "invalid"}
              aria-describedby={hint}
            />
          </label>
          {comparison.value && (
            <button type="button" aria-label="Clear recipient’s code" onClick={() => comparison.onChange("")}>
              <X size={16} />
            </button>
          )}
          <div id={hint} role="status" data-result={status}>
            {status === "match" && "Codes match. Check the full address as well."}
            {status === "invalid" && "Enter all 12 digits, including any leading zeroes."}
            {status === "mismatch" && "Codes differ. Check the network and full address with the recipient."}
          </div>
        </div>
      )}
    </div>
  );
}

export function AddressDialog({ network, address, name, mode }: Wallet & { name?: string; mode: "recipient" | "receive" | "watch" }) {
  const [value, onChange] = useState("");
  const receiving = mode === "receive";
  const watched = mode === "watch";
  if (!addressCode(network, address)) return null;
  return (
    <Dialog.Root onOpenChange={(open) => { if (!open) onChange(""); }}>
      {mode === "recipient" ? (
        <Dialog.Trigger className={styles.trigger} aria-label={"Check address for " + name}>
          <Hash size={14} /> Check address
        </Dialog.Trigger>
      ) : (
        <Dialog.Trigger>
          <span>{receiving ? <ArrowDownToLine size={20} /> : <Hash size={20} />}</span>
          {receiving ? "Receive" : "Address"}
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className={`focus-box ${styles.dialog}`}>
          <div className="focus-head">
            <div className="min-w-0">
              <Dialog.Title>{receiving ? "Receive a payment" : watched ? "Watched address" : "Check address"}</Dialog.Title>
              <Dialog.Description className="mt-1 text-[13px] text-ink-2">
                {NETWORK[network].label}{watched ? " · Read only" : name ? " · " + name : ""}
              </Dialog.Description>
            </div>
            <Art name="wallet" />
            <Dialog.Close className="grid size-9 shrink-0 place-items-center" aria-label="Close">
              <X size={18} />
            </Dialog.Close>
          </div>
          <div className={styles.body}>
            {receiving && <ReceiveQr key={network + address} network={network} address={address} />}
            <div className={styles.heading}>
              <strong>{receiving ? "Your wallet address" : "Wallet address"}</strong>
              <CopyValue key={address} value={address} label="Copy address" />
            </div>
            <code className={styles.address}>{address}</code>
            <AddressCheck network={network} address={address} comparison={receiving ? undefined : { value, onChange }} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
