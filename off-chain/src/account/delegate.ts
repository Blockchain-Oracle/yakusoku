// The account's own stake (ACC-14): which pool its ada backs and which DRep its
// vote follows. Every address the account holds money at carries
// `stake_guard(A)` as its stake part, so one certificate moves all of it.
//
// Mirrors `stake_guard(A)`'s publish: a treasury-funded account's vote follows
// Abstain and its ada backs no pool (the constitution's rule for treasury ada
// an account holds); any other account picks a pool and a DRep with the
// signers' threshold. Abstain alone needs no signatures, so anyone can put an
// account back to it. The opening registered the credential, so nothing here
// takes a deposit.

import {
  type AccountInfo,
  type BuiltTx,
  certificate,
  type IFetcher,
  type Payer,
  serializeRewardAddress,
  type TxBuilder,
  withdrawal,
} from "@meshsdk/core";

import { accountReads, teamParts, UNIT } from "./control.js";
import { homeParts } from "./deposit.js";
import { Refused } from "./pay.js";
import type { Loaded } from "./state.js";

/** A DRep id (CIP-129 or bech32), or one of the two built-in choices. */
export type DRepChoice = "alwaysAbstain" | "alwaysNoConfidence" | (string & {});

/** What a delegation sets: a pool, a DRep, or both. */
export type Delegation = { pool: string | null; drep: DRepChoice | null };

/** The reward address of the account's stake: `stake_guard(A)`'s credential. */
export function stakeAddress(loaded: Loaded): string {
  const networkId = loaded.scripts.addresses.wallet.startsWith("addr_test") ? 0 : 1;
  return serializeRewardAddress(loaded.scripts.scripts.stakeGuard.hash, true, networkId) as string;
}

/** Where the account's stake is delegated now, as the chain reports it. */
export async function delegationOf(fetcher: IFetcher, loaded: Loaded): Promise<AccountInfo> {
  return fetcher.fetchAccountInfo(stakeAddress(loaded));
}

export async function buildDelegation(
  builder: TxBuilder,
  loaded: Loaded,
  d: Delegation,
  signers: string[],
  payer: Payer,
): Promise<BuiltTx> {
  if (!d.pool && !d.drep) throw new Refused("nothing to delegate", "Name a pool, a DRep, or both.");
  if (loaded.control.record.closed) throw new Refused("closed", "The account is closed.");
  const terms = loaded.terms.record;
  const abstainOnly = !d.pool && d.drep === "alwaysAbstain";
  if (terms.treasuryFunded && !abstainOnly)
    throw new Refused("treasury ada votes abstain", "A treasury-funded account's vote follows Abstain and its ada backs no pool.");
  if (!abstainOnly && terms.mode.kind === "community")
    throw new Refused("not voted", "A community account's stake stays where its holders' vote put it; only Abstain needs no vote.");

  const guard = loaded.scripts.scripts.stakeGuard;
  const witness = { plutus: { code: guard.code, version: guard.version }, redeemer: { data: UNIT } };
  const stake = { type: "SCRIPT" as const, value: guard.hash };
  const cert =
    d.pool && d.drep
      ? certificate.stakeAndVoteDelegation({ stake, pool: d.pool, drep: d.drep, witness })
      : d.pool
        ? certificate.stakeDelegation({ stake, pool: d.pool, witness })
        : certificate.voteDelegation({ stake, drep: d.drep!, witness });

  // `stake_guard` reads the terms through the control record whatever the
  // choice; the team's signatures only when it isn't Abstain alone.
  const reads = abstainOnly ? accountReads(loaded) : teamParts(loaded, signers, "not enough signers");
  return builder.build([reads, cert], { payer });
}

/** Anyone sponsors the network fee. The full stake balance goes into the governed account. */
export async function buildRewardDeposit(builder: TxBuilder, loaded: Loaded, amount: bigint, payer: Payer): Promise<BuiltTx> {
  if (!loaded.wallet || loaded.control.record.closed) throw new Refused("closed", "Only an open account can accept rewards.");
  if (amount <= 0n) throw new Refused("nothing to collect", "No rewards or treasury payments are available.");
  const guard = loaded.scripts.scripts.stakeGuard;
  return builder.build(
    [
      accountReads(loaded),
      withdrawal.plutus({ script: { code: guard.code, version: guard.version }, redeemer: { data: UNIT }, amount }),
      homeParts(loaded, new Map([["lovelace", amount]])),
    ],
    { payer },
  );
}
