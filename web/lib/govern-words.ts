import type { ProposalView } from "./server/govern";

/** A proposal's phase in one word, with its chip's tone. */
export const PHASE: Record<ProposalView["phase"], { text: string; tone: "accent" | "waiting" | "kept" | "ink" }> = {
  draft: { text: "draft", tone: "waiting" },
  missed: { text: "draft closed", tone: "ink" },
  voting: { text: "voting", tone: "accent" },
  closing: { text: "voting over", tone: "waiting" },
  counting: { text: "counting", tone: "waiting" },
  decided: { text: "decided", tone: "kept" },
};

/** The word on a proposal's chip, with a decided one said as what happened. */
export function phaseWord(p: Pick<ProposalView, "phase" | "outcome" | "execute"> & { ended?: ProposalView["ended"] }) {
  if (p.ended?.how === "executed") return { text: "carried out", tone: "kept" as const };
  if (p.ended?.how === "closed") return { text: "closed", tone: "ink" as const };
  if (p.phase !== "decided") return PHASE[p.phase];
  const passed = p.outcome.carries && p.outcome.winner === 0;
  return passed ? (p.execute?.state === "confirmed" ? { text: "carried out", tone: "kept" as const } : { text: "passed", tone: "kept" as const }) : { text: "not passed", tone: "ink" as const };
}
