export const projectSections = [
  {
    key: "treasury",
    path: "",
    label: "Treasury",
    art: "safe",
    purpose: "What this project holds, who can move it and what’s waiting for approval.",
  },
  {
    key: "payroll",
    path: "payroll",
    label: "Payroll",
    art: "payroll",
    purpose: "Who you pay, how much, how often and when the next run is due.",
  },
  {
    key: "launch",
    path: "launch",
    label: "Token",
    art: "launch",
    purpose: "Who holds your token, what’s locked and how each allocation is progressing.",
  },
  {
    key: "governance",
    path: "govern",
    label: "Governance",
    art: "vote",
    purpose: "What’s being decided, whether you can vote and what happened after.",
  },
  {
    key: "rewards",
    path: "campaigns",
    label: "Rewards",
    art: "gift",
    purpose: "What people can earn through campaigns, airdrops and membership.",
  },
  {
    key: "agents",
    path: "agents",
    label: "Agents",
    art: "agent",
    purpose: "AI helpers can act for this project within the allowance you set.",
  },
] as const;

export type ProjectFeatures = { token?: boolean; dao?: boolean; template?: string };

/** Places only the project's own people see: everyone else gets the public project (W13). */
const PRIVATE = new Set<string>(["payroll", "agents"]);

/** Whether a role (any role at all: signer, overseer, payee, holder, member) makes the viewer one of the project's people. */
export const isMember = (role: string | null | undefined) => !!role;

/**
 * The project's places this viewer sees. Visitors see the public project: Treasury, its Token (if
 * any), Governance (if it votes) and Rewards. Payroll and Agents show only to its people.
 */
export function available(p: ProjectFeatures, role: string | null | undefined) {
  return projectSections.filter((s) =>
    s.key === "governance" ? p.dao : s.key === "launch" ? p.token || p.template === "community" : PRIVATE.has(s.key) ? isMember(role) : true,
  );
}

/** "a signer", "an overseer": the role as the project header says it. */
export function roleWithArticle(role: string) {
  const word = ROLE_WORDS[role] ?? role;
  return (/^[aeiou]/i.test(word) ? "an " : "a ") + word;
}
/** "Signer", "Card holder": the role as a menu or a list shows it. */
export function roleLabel(role: string) {
  const word = ROLE_WORDS[role] ?? role;
  return word.charAt(0).toUpperCase() + word.slice(1);
}
const ROLE_WORDS: Record<string, string> = {
  signer: "signer",
  overseer: "overseer",
  payee: "payee",
  holder: "holder",
  member: "member",
};

export function sectionFor(path: string, p: ProjectFeatures) {
  const part = path.split("/")[3] ?? "";
  if (part === "membership") return projectSections[4];
  if (part === "vesting" && p.token) return projectSections[2];
  if (part === "pay" && /\/(invoices|milestones)(\/|$)/.test(path)) return projectSections[1];
  return projectSections.find((s) => s.path === part) ?? projectSections[0];
}
