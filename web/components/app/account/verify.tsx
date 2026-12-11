"use client";

// "Verify", done in the visitor's own browser: fetch the script's code, hash it with blake2b-224
// the way the ledger does (a 0x03 tag for Plutus V3, then the program as one CBOR byte string),
// and compare with the hash the account's addresses and payments use. Nothing is taken on trust
// from this server except the bytes, and the bytes are what get hashed.

import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { decode } from "cbor-x";
import { Check } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** The program as one CBOR byte string: unwraps a second layer when the code carries one. */
function ledgerBytes(hex: string): Uint8Array {
  const b = hexToBytes(hex);
  try {
    const once = decode(b);
    if (once instanceof Uint8Array) {
      try {
        if (decode(once) instanceof Uint8Array) return once;
      } catch {}
    }
  } catch {}
  return b;
}

export function scriptHash(hex: string): string {
  const body = ledgerBytes(hex);
  const tagged = new Uint8Array(body.length + 1);
  tagged[0] = 3;
  tagged.set(body, 1);
  return bytesToHex(blake2b(tagged, { dkLen: 28 }));
}

type State = { s: "idle" } | { s: "checking" } | { s: "ok"; source: "chain" | "derived"; size: number } | { s: "bad"; got: string } | { s: "error"; message: string };

export function VerifyScript({ network, slug, hash, className }: { network: string; slug: string; hash: string; className?: string }) {
  const [st, setSt] = useState<State>({ s: "idle" });
  const run = async () => {
    setSt({ s: "checking" });
    try {
      const r = await fetch(`/api/script/${network}/${slug}/${hash}`);
      if (!r.ok) throw new Error("The code couldn't be fetched.");
      const j = (await r.json()) as { cbor: string; source: "chain" | "derived" };
      const got = scriptHash(j.cbor);
      setSt(got === hash ? { s: "ok", source: j.source, size: j.cbor.length / 2 } : { s: "bad", got });
    } catch (e) {
      setSt({ s: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };
  if (st.s === "ok")
    return (
      <span className={cn("inline-flex items-center gap-1 font-mono text-[11px] text-kept-text", className)} title={`blake2b-224 of ${st.size.toLocaleString()} bytes ${st.source === "chain" ? "read from the chain" : "derived from the blueprint and the account's seeds"}`}>
        <Check className="size-3" /> Verified · {st.source === "chain" ? "code from the chain" : "code from the blueprint"}
      </span>
    );
  if (st.s === "bad") return <span className={cn("font-mono text-[11px] text-refused-text", className)}>Doesn&apos;t match: got {st.got.slice(0, 10)}…</span>;
  return (
    <button
      onClick={run}
      disabled={st.s === "checking"}
      className={cn("inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.06em] text-blue underline-offset-4 hover:underline disabled:text-ink-3", className)}
      title={st.s === "error" ? st.message : "Recompute this script's hash in your browser"}
    >
      {st.s === "checking" ? "Hashing…" : st.s === "error" ? "Try again" : "Verify"}
    </button>
  );
}

export function VerifyAll({ network, slug, hashes }: { network: string; slug: string; hashes: string[] }) {
  const [st, setSt] = useState<{ done: number; ok: number; bad: number } | null>(null);
  const run = async () => {
    let ok = 0;
    let bad = 0;
    setSt({ done: 0, ok, bad });
    for (const [i, h] of hashes.entries()) {
      try {
        const r = await fetch(`/api/script/${network}/${slug}/${h}`);
        const j = (await r.json()) as { cbor: string };
        if (scriptHash(j.cbor) === h) ok++;
        else bad++;
      } catch {
        bad++;
      }
      setSt({ done: i + 1, ok, bad });
    }
  };
  return (
    <button onClick={run} disabled={!!st && st.done < hashes.length} className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet disabled:opacity-70">
      {!st ? (
        `Verify all ${hashes.length} scripts here`
      ) : st.done < hashes.length ? (
        `Hashing ${st.done} of ${hashes.length}…`
      ) : st.bad ? (
        <span className="text-refused-text">{st.bad} didn&apos;t match</span>
      ) : (
        <span className="flex items-center gap-1.5 text-kept-text">
          <Check className="size-4" /> All {st.ok} match
        </span>
      )}
    </button>
  );
}
