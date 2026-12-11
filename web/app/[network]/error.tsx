"use client";

import { ErrorView } from "@/components/error-view";

export default function NetworkError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView {...props} />;
}
