"use server";
// Proposal documents (anchor URLs) for the Cardano governance list cards' "Read" links.
import { openable } from "./links";

export async function proposalDocuments(net: string): Promise<Record<string, string>> {
  if (net !== "preprod" && net !== "mainnet") return {};
  try {
    const r = await fetch(
      "https://" +
        (net === "preprod" ? "preprod" : "api") +
        ".koios.rest/api/v1/proposal_list?select=proposal_id,meta_url,block_time&order=block_time.desc&limit=1000",
      { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8500), next: { revalidate: 300 } },
    );
    if (!r.ok) return {};
    const rows: unknown = await r.json();
    if (!Array.isArray(rows)) return {};
    const out: Record<string, string> = {};
    for (const row of rows as { proposal_id?: unknown; meta_url?: unknown }[]) {
      const href = openable(row.meta_url);
      if (typeof row.proposal_id === "string" && href) out[row.proposal_id] = href;
    }
    return out;
  } catch {
    return {};
  }
}
