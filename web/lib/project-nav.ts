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

export function available(p: ProjectFeatures) {
  return projectSections.filter((s) =>
    s.key === "governance" ? p.dao : s.key === "launch" ? p.token || p.template === "community" : true,
  );
}

export function sectionFor(path: string, p: ProjectFeatures) {
  const part = path.split("/")[3] ?? "";
  if (part === "membership") return projectSections[4];
  if (part === "vesting" && p.token) return projectSections[2];
  if (part === "pay" && /\/(invoices|milestones)(\/|$)/.test(path)) return projectSections[1];
  return projectSections.find((s) => s.path === part) ?? projectSections[0];
}
