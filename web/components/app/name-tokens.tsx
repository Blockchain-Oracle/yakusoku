"use client";

import { nameTokens, type Token } from "@/lib/format";

/** Names an account's own tokens for this browser before the amounts under it render (see `nameTokens`). */
export function NameTokens({ tokens }: { tokens: Token[] }) {
  nameTokens(tokens);
  return null;
}
