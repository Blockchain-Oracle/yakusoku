// The on-chain blueprint (CIP-57), inlined at build time by
// scripts/bundle-blueprint.mjs so the library carries its validators with it.

/**
 * The fields of `blueprint/plutus.json` this library reads; the index
 * signatures tolerate the rest (preamble, redeemer, datum schemas…).
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export { bundledBlueprint } from "./blueprint.generated.js";
