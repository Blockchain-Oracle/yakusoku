// The committed, network-specific facts (NET-08): every script's hash and address, policy IDs, where
// each reference script sits, and the external IDs we build on. Written only by the deploy command;
// read by the CLI, the web app and the README's address table. Everything else defaults.

import { z } from "zod";

const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`), `${bytes}-byte hex`);

export const ReferenceScriptSchema = z.object({
  txHash: hex(32),
  index: z.number().int().nonnegative(),
});

export const ScriptDeploymentSchema = z.object({
  /** The script hash (blake2b-224). */
  hash: hex(28),
  plutusVersion: z.enum(["V1", "V2", "V3"]),
  /** Spending scripts: the address funds sit at (no stake part unless the flow sets one). */
  address: z.string().nullable(),
  /** Minting scripts: the policy ID (equal to `hash`). */
  policyId: hex(28).nullable(),
  /** The parameters the script was applied with, as the blueprint names them. */
  parameters: z.record(z.string(), z.string()).default({}),
  referenceScript: ReferenceScriptSchema.nullable(),
  sizeBytes: z.number().int().positive().nullable(),
});

export const DeploymentSchema = z.object({
  $schema: z.string().optional(),
  network: z.enum(["preprod", "mainnet"]),
  networkMagic: z.number().int(),
  /** When the deploy command last wrote this file (ISO 8601), or null before the first deploy. */
  updatedAt: z.iso.datetime().nullable(),
  /** The commit the scripts were compiled from. */
  commit: z.string().nullable(),
  /** The address that holds every reference script (never listed by wallet UTxO scans). */
  referenceScriptAddress: z.string().nullable(),
  scripts: z.record(z.string(), ScriptDeploymentSchema),
  /** IDs of things we build on but don't deploy (e.g. the Cardano Foundation's CIP-113 core). */
  external: z.record(z.string(), z.record(z.string(), z.string())).default({}),
});

export type ScriptDeployment = z.infer<typeof ScriptDeploymentSchema>;
export type Deployment = z.infer<typeof DeploymentSchema>;

export const NETWORK_MAGIC = { preprod: 1, mainnet: 764824073 } as const;

/** An empty deployment for a network: the shape before the first deploy. */
export function emptyDeployment(network: Deployment["network"]): Deployment {
  return {
    $schema: "./deployment.schema.json",
    network,
    networkMagic: NETWORK_MAGIC[network],
    updatedAt: null,
    commit: null,
    referenceScriptAddress: null,
    scripts: {},
    external: {},
  };
}

/** Parse a deployment file's JSON, with errors that say which field is wrong. */
export function parseDeployment(json: unknown, source = "deployment"): Deployment {
  const r = DeploymentSchema.safeParse(json);
  if (!r.success) {
    throw new Error(`${source} is not a valid deployment:\n${z.prettifyError(r.error)}`);
  }
  if (r.data.networkMagic !== NETWORK_MAGIC[r.data.network]) {
    throw new Error(`${source}: networkMagic ${r.data.networkMagic} does not match ${r.data.network}`);
  }
  return r.data;
}
