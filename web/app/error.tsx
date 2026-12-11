"use client";

// Pages outside a network (Status, the component gallery) break here, with their bar kept.
import { ErrorView } from "@/components/error-view";
import { PlainBar } from "@/components/plain-bar";
import { Kept } from "@/components/yk/bits";

export default function RootError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-screen flex-col">
      <PlainBar />
      <ErrorView {...props} />
      <Kept />
    </div>
  );
}
