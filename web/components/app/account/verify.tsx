"use client";

// "Verify", done in the visitor's own browser: fetch the script's code, hash it with blake2b-224
// the way the ledger does (a 0x03 tag for Plutus V3, then the program as one CBOR byte string),
// and compare with the hash the account's addresses and payments use. Nothing is taken on trust
// from this server except the bytes, and the bytes are what get hashed.
//
// One store for the page: "Verify all" in the banner, the scripts list and each promise row read
// the same results, so a check run anywhere shows everywhere it applies.

import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { decode } from "cbor-x";
import { Check, X } from "lucide-react";
import { useSyncExternalStore } from "react";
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

type Result =
  | { s: "idle" }
  | { s: "checking" }
  | { s: "ok"; source: "chain" | "derived"; size: number; got: string }
  | { s: "bad"; got: string }
  | { s: "error"; message: string };
type Run = { total: number; done: number; ok: number; bad: number; failed: number; at: number; chain: number } | null;

const IDLE: Result = { s: "idle" };
const results = new Map<string, Result>();
let run: Run = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

async function check(network: string, slug: string, hash: string): Promise<Result> {
  results.set(hash, { s: "checking" });
  emit();
  let r: Result;
  try {
    const res = await fetch(`/api/script/${network}/${slug}/${hash}`);
    if (!res.ok) throw new Error("The code couldn't be fetched from the network.");
    const j = (await res.json()) as { cbor: string; source: "chain" | "derived" };
    const got = scriptHash(j.cbor);
    r = got === hash ? { s: "ok", source: j.source, size: j.cbor.length / 2, got } : { s: "bad", got };
  } catch (e) {
    r = { s: "error", message: e instanceof Error ? e.message : String(e) };
  }
  results.set(hash, r);
  emit();
  return r;
}

async function checkAll(network: string, slug: string, hashes: string[]) {
  run = { total: hashes.length, done: 0, ok: 0, bad: 0, failed: 0, at: Date.now(), chain: 0 };
  emit();
  for (const h of hashes) {
    const r = await check(network, slug, h);
    run = {
      ...run!,
      done: run!.done + 1,
      ok: run!.ok + (r.s === "ok" ? 1 : 0),
      bad: run!.bad + (r.s === "bad" ? 1 : 0),
      failed: run!.failed + (r.s === "error" ? 1 : 0),
      chain: run!.chain + (r.s === "ok" && r.source === "chain" ? 1 : 0),
      at: Date.now(),
    };
    emit();
  }
}

const useResult = (hash: string) => useSyncExternalStore(subscribe, () => results.get(hash) ?? IDLE, () => IDLE);
const useRun = () => useSyncExternalStore(subscribe, () => run, () => null);

/** One script's check, where its hash shows: a button, then what the browser computed and where the code came from. */
export function VerifyScript({ network, slug, hash, className }: { network: string; slug: string; hash: string; className?: string }) {
  const st = useResult(hash);
  if (st.s === "ok")
    return (
      <span
        className={cn("inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-kept-text", className)}
        title={`Your browser hashed ${st.size.toLocaleString()} bytes to ${st.got}: the same hash the account uses.`}
      >
        <Check className="size-3" /> Matches · {st.got.slice(0, 8)}… · {st.source === "chain" ? "code from the chain" : "code from the blueprint"}
      </span>
    );
  if (st.s === "bad")
    return (
      <span className={cn("inline-flex items-center gap-1 font-mono text-[11px] text-refused-text", className)} title={`Your browser got ${st.got}`}>
        <X className="size-3" /> Doesn&apos;t match: the code hashes to {st.got.slice(0, 8)}…
      </span>
    );
  return (
    <button
      onClick={() => void check(network, slug, hash)}
      disabled={st.s === "checking"}
      className={cn("inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.06em] text-blue underline-offset-4 hover:underline disabled:text-ink-3", className)}
      title={st.s === "error" ? st.message : "Recompute this script's hash in your browser"}
    >
      {st.s === "checking" ? "Hashing…" : st.s === "error" ? "Couldn't fetch · try again" : "Verify"}
    </button>
  );
}

/** Every script at once. */
export function VerifyAll({ network, slug, hashes, className }: { network: string; slug: string; hashes: string[]; className?: string }) {
  const r = useRun();
  const busy = !!r && r.done < r.total;
  return (
    <button
      onClick={() => void checkAll(network, slug, hashes)}
      disabled={busy}
      className={cn(
        "inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] border border-hairline bg-raised px-3.5 text-[14px] text-ink hover:bg-sheet disabled:opacity-70",
        className,
      )}
    >
      {!r ? (
        `Verify all ${hashes.length} in your browser`
      ) : busy ? (
        `Hashing ${r.done} of ${r.total}…`
      ) : r.bad || r.failed ? (
        "Verify again"
      ) : (
        <span className="flex items-center gap-1.5 text-kept-text">
          <Check className="size-4" /> All {r.ok} match
        </span>
      )}
    </button>
  );
}

/** The banner's second line: when the page was read, then what the visitor's own check found. */
export function VerifyStatus({ read }: { read: string }) {
  const r = useRun();
  if (!r || r.done < r.total) return <>{read} · {r ? `hashing ${r.done} of ${r.total} in your browser…` : "verify every script in your own browser"}</>;
  if (r.bad) return <span className="text-refused-text">{r.bad} of {r.total} scripts don&apos;t match the code the network serves. Don&apos;t rely on this account until that&apos;s explained.</span>;
  if (r.failed)
    return r.ok ? (
      <>
        {r.ok} of {r.total} match. {r.failed} couldn&apos;t be fetched, so your browser didn&apos;t check {r.failed === 1 ? "it" : "them"}: verify again.
      </>
    ) : (
      <>
        Your browser couldn&apos;t fetch the scripts&apos; code, so nothing was checked here. That says nothing against the account: the chain runs its rules either way. Check
        your connection and verify again.
      </>
    );
  return (
    <span className="text-kept-text">
      All {r.total} scripts checked in your browser: each hash matches ({r.chain === r.total ? "code from the chain" : `${r.chain} from the chain, ${r.total - r.chain} from the blueprint`}).
    </span>
  );
}
