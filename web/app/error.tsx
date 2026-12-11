"use client";

// Pages outside a network (Status, the component gallery) break here, with their bar kept.
import { ErrorView } from "@/components/error-view";
import { PlainBar } from "@/components/plain-bar";

export default function RootError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <>
      <PlainBar />
      <ErrorView {...props} />
    </>
  );
}
