"use client";

// Pages outside a network (Status, the component gallery) break here, with their bar kept.
import { ErrorView } from "@/components/error-view";
import { PlainBar, PlainFooter } from "@/components/plain-bar";

export default function RootError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-screen flex-col">
      <PlainBar />
      <ErrorView {...props} />
      <PlainFooter />
    </div>
  );
}
