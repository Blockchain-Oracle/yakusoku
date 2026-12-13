import { money, usd } from "../format";
import type { Network } from "../networks";
import type { Movement } from "./explorer";
import type { ConfirmedActivity } from "./ledger-activity";

export type RecordItem = {
  slug: string;
  hash: string;
  title: string;
  at: number;
  outputs: number[];
  kind: "account" | "wallet" | "reward" | "setup";
  signId?: string;
  movement?: Movement;
};

// Public transactions from the operator deployment, outside the app journal.
// The six opening steps follow deployments/mainnet.json. Only the relevant
// output numbers are linked here. The receipt always reads the complete ledger.
type Entry = {
  hash: string;
  block: number;
  utc: string;
  fee: number;
  title: string;
  outputs: number[];
  kind: RecordItem["kind"];
  flow?: { from: string; to: string; lovelace: number; detail: string };
};
const wallet = "Project wallet";
const treasury = "Yakusoku treasury";
const vesting = "Vesting contract";
const lockHash = "997318c882d7f4383ace681848180def775eec1edd29af25b3529e16c59b9301";
const claimHash = "8f7d3ec531d46420868280fd5e4e5a8e96f9282fd9f04ba8350ba7fb85706b82";
const activity: Entry[] = [
  {
    hash: "191ab6b270b959e521eb7ad259d00b82a3539a287f0a6b0324e52f2def20471e",
    block: 14323691, utc: "13:20:39", fee: 176985, kind: "setup", outputs: [0, 1, 2, 3],
    title: "Created four account seeds",
  },
  {
    hash: "8f2205dab6a2fc0bd0ef0a2bb9580f0f8a927edf23e3d80ae5c585fc06739a9f",
    block: 14323692, utc: "13:20:59", fee: 739569, kind: "setup", outputs: [0, 1],
    title: "Published wallet and control scripts",
  },
  {
    hash: "59bd486bfa292269f18ca25689b8953f377deafa6fa3079ba3e17d7ce7062682",
    block: 14323694, utc: "13:21:32", fee: 326923, kind: "setup", outputs: [0],
    title: "Minted the account control NFT",
  },
  {
    hash: "b442c52ec008e4a7ed1a4d0a6c77071e10f3f8fb27259308d7f11dd2d3c4b96a",
    block: 14323696, utc: "13:22:02", fee: 566517, kind: "setup", outputs: [0, 1],
    title: "Recorded signers and spending terms",
  },
  {
    hash: "e240bc30a9c49eb6e8336751bcb20b31251d97918e14426aba1682ee08aa8b7a",
    block: 14323699, utc: "13:22:35", fee: 776529, kind: "setup", outputs: [0, 1],
    title: "Published spending rules and deposit list",
  },
  {
    hash: "f606721b3130f4136062ee5b5694103b3d4a95c346f399148c873f2677d0eb40",
    block: 14323700, utc: "13:23:37", fee: 1093355, kind: "setup", outputs: [0],
    title: "Opened the smart wallet with ₳5",
  },
  {
    hash: "e3d602e96216bd08b6bd0e5066fd9c60d41de669c85bfb35c12580e1a4b1e53a",
    block: 14323702, utc: "13:24:31", fee: 395158, kind: "wallet", outputs: [0],
    title: "Treasury deposit",
    flow: { from: wallet, to: treasury, lovelace: 3000000, detail: "The ₳3 deposit raised the treasury from ₳5 to ₳8. Output #0 holds the new balance." },
  },
  {
    hash: "bb90992c04e71708588ee5439fffdca2f5fe4916b09b46fc139e2836b3713d74",
    block: 14323704, utc: "13:25:20", fee: 821025, kind: "account", outputs: [0],
    title: "Treasury payment",
    flow: { from: treasury, to: wallet, lovelace: 1250000, detail: "The project paid ₳1.25 to its own wallet. Output #1 returned ₳5.928975 to the treasury." },
  },
  {
    hash: lockHash,
    block: 14323708, utc: "13:25:57", fee: 839767, kind: "account", outputs: [0],
    title: "Vesting lock",
    flow: { from: treasury, to: vesting, lovelace: 2000000, detail: "The project locked ₳2 for its own wallet until 13:28:51 UTC." },
  },
  {
    hash: claimHash,
    block: 14323717, utc: "13:29:39", fee: 264353, kind: "wallet", outputs: [0],
    title: "Vesting claim · after fee",
    flow: { from: vesting, to: wallet, lovelace: 1735647, detail: "The contract released ₳2. The wallet received ₳1.735647 after the network fee." },
  },
];

const at = (entry: Entry) => Date.parse("2026-12-13T" + entry.utc + "Z");

export function publicActivity(network: Network, journal: RecordItem[], adaUsd: number | null): RecordItem[] {
  // A project approval, if present, keeps its real link even when a wallet
  // operation or an operator record also points to the same transaction.
  const unique = new Map<string, RecordItem>();
  for (const row of journal) {
    const existing = unique.get(row.hash);
    if (!existing || row.signId) unique.set(row.hash, row);
  }
  if (network === "mainnet") {
    for (const entry of activity) {
      const { hash, title, outputs, kind, flow } = entry;
      const row = unique.get(hash);
      unique.set(hash, {
        slug: "yakusoku", title, kind, hash, ...row,
        outputs: [...new Set([...outputs, ...(row?.outputs ?? [])])],
        at: at(entry),
        movement: row?.movement ?? (flow && {
          from: flow.from, to: flow.to,
          amount: money("lovelace", flow.lovelace).text,
          usd: usd("lovelace", flow.lovelace, adaUsd),
        }),
      });
    }
  }
  return [...unique.values()].sort((a, b) => b.at - a.at);
}

// An index entry adds context only after the live transaction matches.
export function deploymentContext(network: Network, receipt: ConfirmedActivity) {
  if (network !== "mainnet") return null;
  const { tx, inputs, outputs } = receipt;
  const entry = activity.find((e) => e.hash === tx.hash);
  if (!entry || entry.block !== tx.block_height || at(entry) !== Number(tx.block_time) * 1000 || entry.fee !== Number(tx.fees)) return null;
  if (!entry.outputs.every((index) => outputs.some((o) => o.output_index === index))) return null;
  if (tx.hash === claimHash) {
    const released = inputs[0];
    const net = outputs[0]?.amount.find((a) => a.unit === "lovelace")?.quantity;
    if (inputs.length !== 1 || released.tx_hash !== lockHash || released.output_index !== 0 || outputs.length !== 1 ||
        !released.amount.some((a) => a.unit === "lovelace" && Number(a.quantity) === 2000000) ||
        Number(net) !== entry.flow?.lovelace || Number(net) + entry.fee !== 2000000) return null;
  }
  return { ...entry, at: at(entry), related: tx.hash === claimHash ? lockHash : tx.hash === lockHash ? claimHash : null };
}
