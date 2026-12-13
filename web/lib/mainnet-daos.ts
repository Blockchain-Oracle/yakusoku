import type { Network } from "./networks";

// These communities run their own governance. Keep them separate from Yakusoku
// project records, account addresses and Cardano ledger actions.
type ExternalUrl = `https://${string}`;
export type MainnetDao = {
  slug: string;
  name: string;
  ticker: string;
  unit: string; // Cardano policy ID + hex asset name
  governance: ExternalUrl;
  governanceLabel?: string;
  forum: ExternalUrl;
  source: ExternalUrl;
  tokenSource: ExternalUrl;
  summary: string;
  proposal?: { title: string; url: ExternalUrl };
};

// Check each DAO's governance and token sources before adding an entry.
// public/art/dao/<ticker>.png comes from logo.value for the exact unit at
// https://github.com/cardano-foundation/cardano-token-registry/tree/master/mappings
export const mainnetDaos: readonly MainnetDao[] = [
  {
    slug: "liqwid",
    name: "Liqwid DAO",
    ticker: "LQ",
    unit: "da8c30857834c6ae7203935b89278c532b3995245295456f993e1d244c51",
    governance: "https://app.liqwid.finance/governance",
    forum: "https://gov.liqwid.finance/latest",
    source: "https://docs.liqwid.finance/docs/general/governance",
    tokenSource: "https://docs.liqwid.finance/docs/general/lq-token-details",
    summary: "Staked LQ lets members vote or delegate on lending markets, protocol settings and treasury spending.",
    proposal: {
      title: "Delist Wanchain-bridged assets from Liqwid",
      url: "https://app.liqwid.finance/governance/proposal/211",
    },
  },
  {
    slug: "minswap",
    name: "Minswap DAO",
    ticker: "MIN",
    unit: "29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e",
    governance: "https://minswap.org/governance",
    forum: "https://forum.minswap.org/",
    source: "https://docs.minswap.org/governance/proposals-and-snapshot-voting",
    tokenSource: "https://docs.minswap.org/developer/aggregator-widget",
    summary: "MIN holders weigh changes to the exchange. Proposals go through a temperature check before a formal vote.",
    proposal: {
      title: "Minswap V4 liquidity, swaps and lending yield (temperature check)",
      url: "https://minswap.org/governance/580c2730c5cbd0059715a9e88848b3402b3d0f51d86d9c2cfdc0077e965531be",
    },
  },
  {
    slug: "indigo",
    name: "Indigo DAO",
    ticker: "INDY",
    unit: "533bb94a8850ee3ccbe483106489399112b74c905342cb1792a797a0494e4459",
    governance: "https://app.indigoprotocol.io/indy-dao",
    forum: "https://forum.indigoprotocol.io/",
    source: "https://docs.indigoprotocol.io/readme/governance",
    tokenSource: "https://docs.indigoprotocol.io/readme/governance",
    summary: "Members stake INDY to vote on synthetic assets, collateral rules and treasury withdrawals.",
    proposal: {
      title: "Proposal to adjust iEUR and iJPY interest rates (forum)",
      url: "https://forum.indigoprotocol.io/t/proposal-recalibrate-ieurs-and-ijpys-v3-algorithmic-interest-parameters/14497",
    },
  },
  {
    slug: "sundaeswap",
    name: "SundaeSwap DAO",
    ticker: "SUNDAE",
    unit: "9a9693a9a37912a5097918f97918d15240c92ab729a0b7c4aa144d7753554e444145",
    governance: "https://forum.sundaeswap.finance/c/temperature-check/7",
    governanceLabel: "Temperature checks",
    forum: "https://forum.sundaeswap.finance/latest",
    source: "https://sundae.fi/blog/sundaeswap-governance-launch",
    tokenSource: "https://docs.sundaeswap.finance/",
    summary: "The community discusses exchange changes and treasury allocations in the forum before a SUNDAE vote.",
    proposal: {
      title: "Allocation strategy for NIGHT tokens (forum temperature check)",
      url: "https://forum.sundaeswap.finance/t/allocation-strategy-for-night-tokens/3468",
    },
  },
  {
    slug: "wingriders",
    name: "WingRiders DAO",
    ticker: "WRT",
    unit: "c0ee29a85b13209423b10447d3c2e6a50641a15c57770e27cb9d507357696e67526964657273",
    governance: "https://www.wingriders.com/voting",
    forum: "https://community.wingriders.com/c/dao-proposals/6",
    source: "https://docs.wingriders.com/dao-rules/voting",
    tokenSource: "https://www.wingriders.com/wrt",
    summary: "Members use WRT in their wallets and eligible exchange positions to vote on liquidity pools, rewards and DAO funds.",
    proposal: {
      title: "How should the DAO use repurchased WRT? (forum)",
      url: "https://community.wingriders.com/t/what-should-dao-do-with-buybacked-governance-tokens/242",
    },
  },
];

export function governanceView(network: Network, view: string) {
  if (network === "mainnet" && view === "daos") return "daos";
  return view === "projects" ? "projects" : "cardano";
}

export function searchDaos(query: string) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return mainnetDaos.filter(({ name, ticker, unit, summary, proposal }) => {
    const text = [name, ticker, unit, unit.slice(0, 56) + "." + unit.slice(56), summary, proposal?.title].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
