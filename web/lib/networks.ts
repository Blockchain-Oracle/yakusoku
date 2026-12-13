// The networks the app speaks, shared by server and browser. The network is the first segment of
// every link (NET-01), so a mainnet link never opens on preprod. The devnet is local only: it exists
// when the scaffold's .env seam (INDEXER_URL) is set on this machine, never in a hosted run (NET-06).

export const NETWORKS = ["preprod", "mainnet", "devnet"] as const;
export type Network = (typeof NETWORKS)[number];

export type NetworkMeta = {
  name: Network;
  /** The word shown everywhere money is: never colour alone (DESIGN.md → Colors). */
  label: string;
  /** CIP-142 network magic; CIP-30 network id. */
  magic: number | null;
  networkId: 0 | 1;
  /** External explorer base. Local Devnet uses the built-in transaction viewer. */
  explorer: string | null;
  test: boolean;
  /** ada's ticker on this network. */
  ada: string;
  /** The stablecoin promised beside ada (ACC-22). */
  stable: { unit: string; ticker: string; decimals: number } | null;
};

// Preprod-only asset issued by Canopy Commons. Match the whole unit, including
// the policy, before offering voting tokens to a new participant.
export const PREPROD_LEAF = "10dd83becc26455aed784f5d71e58dba6ecda01e041b45e234b404250014df1043616e6f7079204c656166";
export const TUSDM = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9" + "0014df10745553444d";
export const USDM = "c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad" + "0014df105553444d";

export const NETWORK: Record<Network, NetworkMeta> = {
  preprod: {
    name: "preprod",
    label: "Preprod",
    magic: 1,
    networkId: 0,
    explorer: "https://preprod.cexplorer.io",
    test: true,
    ada: "tADA",
    stable: { unit: TUSDM, ticker: "tUSDM", decimals: 6 },
  },
  mainnet: {
    name: "mainnet",
    label: "Mainnet beta",
    magic: 764824073,
    networkId: 1,
    explorer: "https://cexplorer.io",
    test: false,
    ada: "ADA",
    stable: { unit: USDM, ticker: "USDM", decimals: 6 },
  },
  devnet: {
    name: "devnet",
    label: "Devnet",
    magic: 42,
    networkId: 0,
    explorer: null,
    test: true,
    ada: "ADA",
    stable: null,
  },
};

export const isNetwork = (x: unknown): x is Network => typeof x === "string" && (NETWORKS as readonly string[]).includes(x);

/** Words that can never be a project's slug, because they are routes of their own. */
export const RESERVED = new Set(["home", "new", "me", "explore", "settings", "dev", "api", "a", "sign", "join", "deposit", "status", "pricing", "docs", "proof", "pay", "people", "activity", "claim", "wallet", "projects", "try"]);

export const devnetExplorer = "/devnet/explore/transaction/";
export function explorerTx(network: Network, hash: string, output?: number) {
  if (!/^[0-9a-f]{64}$/i.test(hash)) return null;
  const id = hash.toLowerCase();
  if (network === "devnet") {
    const anchor = output !== undefined && Number.isSafeInteger(output) && output >= 0 ? "#" + output : "";
    return devnetExplorer + id + anchor;
  }
  const origin = NETWORK[network].explorer;
  return origin ? origin + "/tx/" + id : null;
}
export const explorerAddress = (n: Network, address: string) => (NETWORK[n].explorer ? `${NETWORK[n].explorer}/address/${address}` : null);

/** Preprod's faucets (NET-04): shown on preprod only. */
export const FAUCETS = {
  ada: "https://docs.cardano.org/cardano-testnets/tools/faucet",
  tusdm: "https://tusdm.moneta.global/",
};
