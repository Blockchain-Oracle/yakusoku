// Where a Cardano governance action lives outside Yakusoku (walk W14): its proposal
// document (the on-chain anchor), its discussion when the document names one, GovTool and
// Cardanoscan. Pure helpers, shared by the list cards and the action page.

/** A link a browser can open: ipfs:// goes through a public gateway; anything but http(s) is dropped. */
export function openable(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  const u = uri.trim();
  const ipfs = /^ipfs:\/\/(?:ipfs\/)?([A-Za-z0-9][^\s?#]*)/i.exec(u);
  if (ipfs) return "https://ipfs.io/ipfs/" + ipfs[1];
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export type Reference = { label: string; href: string };
/** CIP-108 `body.references`: [{ "@type", label, uri }]. */
export function references(body: Record<string, unknown> | null | undefined): Reference[] {
  const list = body?.references;
  if (!Array.isArray(list)) return [];
  return list.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const { label, uri } = r as { label?: unknown; uri?: unknown };
    const href = openable(uri);
    if (!href) return [];
    return [{ label: typeof label === "string" && label.trim() ? label.trim().slice(0, 160) : href, href }];
  });
}

/** The reference that is the proposal's public discussion, if any (a forum thread first). */
export function discussionOf(refs: Reference[]): Reference | null {
  const score = (r: Reference) => {
    const url = new URL(r.href);
    if (url.hostname === "forum.cardano.org") return 4;
    if (/^(forum|discourse|community)\./.test(url.hostname) || /\/discussions?(\/|$)/.test(url.pathname)) return 3;
    if (/forum|discussion|discuss/i.test(r.label) && !/ipfs/i.test(url.hostname + url.pathname)) return 2;
    return 0;
  };
  let best: Reference | null = null,
    top = 0;
  for (const r of refs) {
    const s = score(r);
    if (s > top) [best, top] = [r, s];
  }
  return best;
}

export type ActionLinks = { document: string | null; discussion: string | null; govtool: string | null; cardanoscan: string };
export function actionLinks(
  net: string,
  action: { id: string; hash: string; index: number },
  anchor?: unknown,
  body?: Record<string, unknown> | null,
): ActionLinks {
  return {
    document: openable(anchor),
    discussion: discussionOf(references(body))?.href ?? null,
    // GovTool runs on mainnet (gov.tools) and Preview only; it has no Preprod deployment.
    govtool: net === "mainnet" ? "https://gov.tools/governance_actions/" + action.hash + "#" + action.index : null,
    cardanoscan: "https://" + (net === "mainnet" ? "" : "preprod.") + "cardanoscan.io/govAction/" + action.id,
  };
}
