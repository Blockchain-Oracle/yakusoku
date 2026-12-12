import { it, expect } from "vitest";
import { discussionLink, forumTopic, votingPower } from "./governance-power";
import type { StakeView } from "./server/govern";

const pos = (owner: string, amount: string, delegate: string | null = null, locks: StakeView["locks"] = []) => ({
  owner,
  delegate,
  amount,
  ref: owner,
  ownerLabel: owner,
  locks,
});
it("uses delegated stake and the first eligible position, with each existing proposal lock excluded", () => {
  const positions = [
    pos("me", "3"),
    pos("me", "60", "another"),
    pos("me", "90", null, [{ proposal: "P", until: 123 }]),
    pos("other", "20", "me"),
    pos("me", "40"),
  ];
  const result = votingPower(positions, "me", "10", {
    id: "P",
    phase: "voting",
    thresholds: { create: "5", execute: "50", accept: "5", vote: "10", cosign: "20" },
  });
  expect(result).toMatchObject({ held: 90n, total: 153n, available: 60n, next: 20n, delegated: 20n, given: 60n });
  expect(votingPower(positions, null, "10").total).toBe(0n);
});
it("recognizes only exact Cardano Forum topics, preserving external links as ordinary links", () => {
  expect(forumTopic("https://forum.cardano.org/t/28-days-of-cardano/152955/13")).toBe(152955);
  expect(forumTopic("https://forum.cardano.org/t/152955/13")).toBe(152955);
  expect(forumTopic("https://another.example.org/t/123")).toBeNull();
  expect(discussionLink("javascript:void(0)")).toBeNull();
});
