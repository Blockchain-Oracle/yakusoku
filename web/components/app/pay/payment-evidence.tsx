"use client";

import { useEffect, useRef, useState } from "react";
import { FileCheck2, Link2, Paperclip } from "lucide-react";
import { fileEvidence, linkEvidence, type PaymentEvidence } from "@/lib/payment-evidence";

export type EvidenceState = PaymentEvidence | "incomplete" | undefined;
type Kind = PaymentEvidence["kind"];

function Fingerprint({ value }: { value: PaymentEvidence }) {
  return (
    <div className="min-w-0 text-[12px] text-ink-2">
      SHA-256 · {value.kind === "file" ? "File contents" : "Exact link text"}
      <span className="mt-1 block font-mono text-[12px] break-all select-all">{value.sha256}</span>
    </div>
  );
}

// No form name or upload. Each new selection invalidates any pending read,
// including one left behind by a change of mode or a payroll import.
function Original({ kind, onChange, expected }: { kind: Kind; onChange?: (value: EvidenceState) => void; expected?: PaymentEvidence }) {
  const generation = useRef(0);
  const [result, setResult] = useState<PaymentEvidence>();
  const [message, setMessage] = useState("");
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function check(input?: File | string) {
    const serial = ++generation.current;
    setResult(undefined);
    onChange?.("incomplete");
    setMessage(input ? "Checking…" : "");
    if (!input) return;
    try {
      const value = typeof input === "string" ? await linkEvidence(input) : await fileEvidence(input);
      if (serial !== generation.current) return;
      setResult(value);
      setMessage("");
      onChange?.(value);
    } catch (e) {
      if (serial === generation.current)
        setMessage(kind === "link" && e instanceof Error ? e.message : "Couldn’t read this file. Choose it again.");
    }
  }
  const match = result && expected && result.sha256 === expected.sha256;
  return (
    <>
      <label className="block min-w-0 text-[13px] font-medium">
        {kind === "file" ? "Choose the original file" : "Enter the original HTTPS link"}
        {kind === "file" ? (
          <input
            type="file"
            className="mt-1 block w-full min-w-0 cursor-pointer truncate py-1 file:mr-2 file:rounded-full file:border file:border-hairline file:px-3 file:py-2"
            onChange={(e) => void check(e.currentTarget.files?.[0])}
          />
        ) : (
          <input
            className="mt-2 block h-11 w-full min-w-0 rounded-lg border border-hairline bg-sheet px-3 text-base font-normal"
            type="url"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            placeholder="https://"
            onChange={(e) => void check(e.currentTarget.value)}
          />
        )}
      </label>
      <div role="status" className="min-w-0 text-[13px]">
        {message}
        {result &&
          (expected ? (
            <strong className={match ? "text-kept-text" : "text-ink"}>
              {match
                ? kind === "file"
                  ? "Match. The file has the same contents."
                  : "Match. The link text is identical."
                : kind === "file"
                  ? "No match. Check the file version."
                  : "No match. Check every character in the link."}
            </strong>
          ) : (
            <Fingerprint value={result} />
          ))}
      </div>
    </>
  );
}

export function AttachEvidence({ onChange, publicLink }: { onChange: (value: EvidenceState) => void; publicLink: boolean }) {
  const [kind, setKind] = useState<Kind>();
  const choose = (next?: Kind) => {
    setKind(next);
    onChange(next ? "incomplete" : undefined);
  };
  return (
    <div className="grid min-w-0 gap-2 border-t border-hairline pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Payment evidence (optional)</strong>
        {kind && (
          <button type="button" className="text-blue underline" onClick={() => choose()}>
            Remove evidence
          </button>
        )}
      </div>
      <small>
        Only the fingerprint goes on chain. The original stays on this device. Anyone with a copy can check it against the whole payment.
      </small>
      {!kind ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => choose("file")} className="pill">
            <Paperclip size={15} />
            Add file fingerprint
          </button>
          {!publicLink && (
            <button type="button" onClick={() => choose("link")} className="pill">
              <Link2 size={15} />
              Add link fingerprint
            </button>
          )}
        </div>
      ) : (
        <>
          {kind === "link" && <small>This checks the link text only. The page it points to can change.</small>}
          <Original key={kind} kind={kind} onChange={onChange} />
        </>
      )}
    </div>
  );
}

export function CheckEvidence({ evidence, expanded = false, scope="the whole transaction" }: { scope?:string; evidence?: PaymentEvidence | null; expanded?: boolean }) {
  if (!evidence) return null;
  return (
    <details className="my-3 min-w-0 text-left text-sm font-normal text-ink" open={expanded || undefined}>
      <summary className="cursor-pointer text-blue">
        <FileCheck2 className="mr-1 inline" size={16} />
        Check {evidence.kind} fingerprint
      </summary>
      <div className="mt-2 grid min-w-0 gap-3 rounded-xl border border-hairline bg-sheet p-3">
        <Fingerprint value={evidence} />
        <small className="text-[12px] leading-5 text-ink-2">
          Applies to {scope}. Compare on this device without uploading anything.{" "}
          {evidence.kind === "link" ? "The page itself can change." : "A match confirms identical contents only."}
        </small>
        <Original key={evidence.sha256 + evidence.kind} kind={evidence.kind} expected={evidence} />
      </div>
    </details>
  );
}
