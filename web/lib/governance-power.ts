import type { StakeView, ProposalView } from "./server/govern";

export function votingPower(
  stakes: StakeView[],
  you: string | null,
  minimum: string,
  proposal?: Pick<ProposalView, "phase" | "thresholds" | "id">,
) {
  const mine = you ? stakes.filter((s) => (s.delegate ?? s.owner) === you) : [];
  const sum = (positions: StakeView[]) => positions.reduce((s, p) => s + BigInt(p.amount), 0n);
  const backing = proposal?.phase === "draft";
  const need = BigInt(proposal ? (backing ? proposal.thresholds.cosign : proposal.thresholds.vote) : minimum);
  const unlocked = mine.filter((s) => !s.locks.some((l) => l.proposal === proposal?.id));
  const eligible = unlocked.filter((s) => BigInt(s.amount) >= need);
  return {
    total: sum(mine),
    available: sum(eligible),
    delegated: sum(mine.filter((x) => x.owner !== you)),
    given: you ? sum(stakes.filter((x) => x.owner === you && x.delegate && x.delegate !== you)) : 0n,
    next: BigInt(eligible[0]?.amount ?? 0),
    held: sum(mine) - sum(unlocked),
    need,
    backing,
  };
}
export function discussionLink(input: string) {
  if (!input.trim() || input.length > 512) return null;
  try {
    const u = new URL(input.trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}
export function forumTopic(input: string) {
  const url = discussionLink(input);
  if (!url) return null;
  const u = new URL(url);
  if (u.origin !== "https://forum.cardano.org") return null;
  const m = /^\/t\/(?:(?!\d+\/)[^/]+\/)?([1-9]\d{0,8})(?:\/\d+)?\/?$/.exec(u.pathname);
  return m ? Number(m[1]) : null;
}
