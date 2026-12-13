// Common copy and public, read-only examples used across the site and Markdown guides.
export const headline = ["Run your project", "on Cardano"] as const;
export const summary =
  "Pay your team, launch a token or let holders vote on treasury spending. Contributors and holders can check the rules and receipts.";

export const positioning = "Yakusoku is a financial management platform for Cardano teams, companies, DAOs and token projects.";
export const sources = {
  budget: "https://gov.liqwid.finance/t/liqwid-dao-core-development-team-operating-budget-2025-2026-salary-plan/1890",
  vesting: "https://gov.liqwid.finance/t/strengthening-institutional-readiness-and-liqwids-financial-foundations-with-a-private-lq-token-sale/1936",
  empowa: "https://www.empowa.io/news/community-update-unauthorised-transfers/",
  amaru: "https://github.com/pragma-org/amaru-treasury",
} as const;

const preprod = "/preprod";
export const examples = {
  studio: preprod + "/keta-studio",
  proof: preprod + "/keta-studio/proof#payments",
  invoice: preprod + "/explore/proof?receipt=85d3fe0de2c737850c50447e68d9329fa2e251c1a0c4539ace7145a034613b34",
  trade: preprod + "/lumen-works/launch#trade",
  lock: preprod + "/lumen-works/vesting",
  campaign: preprod + "/lumen-works/campaigns",
  vote: preprod + "/canopy-commons/govern",
} as const;
