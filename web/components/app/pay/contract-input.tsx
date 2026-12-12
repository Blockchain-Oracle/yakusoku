"use client";
import { useState } from "react";
import { fileLimit } from "@/lib/business";

export function contractForm(file?: File) {
  if (!file) return;
  const data = new FormData();
  data.set("file", file);
  return data;
}

export function ContractInput({ file, change }: { file?: File; change: (file?: File) => void }) {
  const [problem, setProblem] = useState("");
  return (
    <div className="mt-4 border-t border-hairline pt-4">
      <label className="flex flex-col gap-2 text-sm">
        <strong>Private contract PDF (optional)</strong>
        <span className="text-ink-2">
          The recipient, signers and overseers can open this PDF. Only its fingerprint goes on chain when confirmed. Up to 4 MB.
        </span>
        {!file && (
          <input
            aria-label="Private contract PDF"
            type="file"
            accept=".pdf,application/pdf"
            className="max-w-full file:mr-3 file:cursor-pointer file:rounded-full file:bg-raised file:px-4 file:py-2"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              e.target.value = "";
              if (f.size > fileLimit || !f.size || !/\.pdf$/i.test(f.name)) {
                setProblem("Choose a PDF up to 4 MB.");
                return;
              }
              setProblem("");
              change(f);
            }}
          />
        )}
      </label>
      {file && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <span className="break-all text-sm">{file.name}</span>
          <button type="button" className="back-link" onClick={() => change()}>
            Remove contract
          </button>
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}
