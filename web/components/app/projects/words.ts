// How a project is named in lists (the directory, the Treasury home, the Projects menu).
// Plain functions, safe on the server and in the browser.
import type { DirectoryEntry } from "./data";

export function kindLabel(e: Pick<DirectoryEntry, "kind" | "dao">) {
  return e.kind === "community" ? (e.dao ? "DAO" : "Community") : e.kind === "company" ? "Company" : e.kind === "team" ? "Team" : "Custom";
}

/** What a project has, in the order its pages show them. */
export function features(e: Pick<DirectoryEntry, "ticker" | "dao" | "rewards">) {
  return ["Treasury", e.ticker ? "Token · " + e.ticker : null, e.dao ? "Governance" : null, e.rewards ? "Rewards" : null].filter(
    (x): x is string => !!x,
  );
}
