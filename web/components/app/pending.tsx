"use client";

import { Art } from "./art";
import { CopyText } from "./copy-text";
import { shortHash } from "@/lib/format";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { txOnChainAction } from "@/lib/actions";
import type { Network } from "@/lib/networks";

// Only the hash is cached in the browser. Neither a signature nor the transaction
// is stored here. The server journal survives independently of this shortcut.
export function usePending(network: Network, slug: string, address: string | undefined, action: string) {
  const key = address ? ["yk-pending", network, slug, address, action].join("/") : null;
  const [recovered, setRecovered] = useState<{ key: string; hash: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    function read() {
      try {
        const hash = localStorage.getItem(key!);
        setRecovered(hash && /^[0-9a-f]{64}$/.test(hash) ? { key: key!, hash } : null);
      } catch {}
    }
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [key]);
  function remember(hash: string) {
    if (key)
      try {
        localStorage.setItem(key, hash);
      } catch {}
  }
  function forget(hash: string) {
    if (!key) return;
    try {
      if (localStorage.getItem(key) === hash) localStorage.removeItem(key);
    } catch {}
    setRecovered((r) => (r?.hash === hash ? null : r));
  }
  return { remember, forget, hash: recovered?.key === key ? recovered.hash : null };
}

export const claimTitle = "Collect campaign rewards";

export function PendingClaim({
  network,
  hash,
  slug,
  address,
  account,
}: {
  network: Network;
  hash: string;
  slug: string;
  address: string;
  account?: string;
}) {
  const router = useRouter();
  const pending = usePending(network, slug, address, claimTitle);
  return (
    <Recovered
      network={network}
      hash={hash}
      account={account}
      autoDone
      done={() => {
        pending.forget(hash);
        router.refresh();
      }}
    />
  );
}

export function Recovered({
  network,
  hash,
  done,
  account,
  autoDone,
}: {
  network: Network;
  hash: string;
  done: () => void;
  account?: string;
  autoDone?: boolean;
}) {
  const onConfirmed = useRef(done);
  useEffect(() => {
    onConfirmed.current = done;
  }, [done]);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const result = await txOnChainAction(network, hash).catch(() => null);
      if (!live) return;
      if (result?.ok && result.value) {
        setConfirmed(true);
        if (autoDone) onConfirmed.current();
      } else timer = setTimeout(poll, network === "devnet" ? 2000 : 8000);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [network, hash, autoDone]);
  return (
    <section role="status" className="ledger-box">
      <div className="flex items-center gap-3">
        <Art name="proof" className="size-12" />
        <div>
          {account && <small>{account}</small>}
          <h3>{confirmed ? "Confirmed on chain" : "Checking your transaction"}</h3>
        </div>
      </div>
      <div className="tx-item mt-2">
        Transaction <CopyText text={hash} label={shortHash(hash)} />
      </div>
      {confirmed ? (
        <button className="pill primary mt-4" onClick={done}>
          {account ? "View receipts" : "Done"}
        </button>
      ) : (
        <p className="text-sm">We’ll check this transaction for confirmation. Keep the reference and wait before trying again.</p>
      )}
    </section>
  );
}
