"use client";

import { CopyButton } from "@/components/app/copy-text";
import { Recovery } from "@/components/app/recovery";
import { useEffect } from "react";
import { RotateCw } from "lucide-react";

export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <Recovery
      title="We couldn’t load this page"
      label="Yakusoku · Connection interrupted"
      actions={
        <button onClick={reset} className="pill primary">
          <RotateCw size={16} /> Reload page
        </button>
      }
    >
      <p>Reload to check the latest records. If you just signed, check the original transaction in your wallet before sending again.</p>
      {error.digest && (
        <div className="mt-5 flex flex-wrap items-center gap-3 text-sm text-ink-2">
          <span>
            Support reference <code>{error.digest}</code>
          </span>
          <CopyButton text={error.digest} what="reference" />
        </div>
      )}
    </Recovery>
  );
}
