// Every refusal our validators can give, by its trace label, as a sentence for
// the person in front of it. The scripts keep their labels (the on-chain build
// keeps user-defined traces), so a transaction a rule refuses comes back as
// that rule's name and its sentence, never a raw script error. The builders
// also check most rules before building and throw the same labels.

import { Refused } from "./pay.js";

export const SENTENCES: Record<string, string> = {
  // The account's own rules (`account_rules`, `card_rules`), read on every payment.
  "the account is paused": "The account is paused: nothing leaves until it resumes.",
  "after the end date": "The account has passed its end date: nothing more leaves it.",
  "over the period's cap": "This passes the account's cap for the period.",
  "over a payee's total": "This passes what that payee may be paid in all.",
  "needs a higher approval tier": "An amount this size needs more signers.",
  "one period per payment": "A payment can't straddle two periods: send it once the period turns.",
  "rules out of date: swap them first": "The account's rules changed: put the new rules in force first.",
  "state not advanced honestly": "The account's running totals must record this payment exactly.",
  "cards are not rewritten": "A card's terms can't be rewritten: revoke it and issue a new one.",
  "the card has expired": "This card has expired.",
  "the card is frozen": "This card is frozen.",
  "not voted": "The holders haven't voted for this.",
  "malformed change": "The account can't live with this change: a threshold out of reach, a member twice, or terms that don't parse.",

  // Records, closing, the script store (`account`, `account_admin`, `script_store`).
  "needs the overseers": "This needs the overseers' signatures.",
  "not ended, not agreed": "The account hasn't reached its end date, and the team hasn't agreed to close it.",
  "close must go home": "Everything must go home when the account closes.",
  "close fee too high": "Closing may take only a small fee from what goes home; this takes more.",
  "its ada goes home": "A record's ada goes home when it closes.",
  "only with the wallet": "This happens only together with the account's wallet.",
  "records close only with the wallet": "The account's records close only together with its wallet.",
  "only the team removes a reference script": "Only the team removes a stored script.",

  // Streams and vestings (`schedules`).
  "nothing due yet": "Nothing is due yet.",
  "earned pay must reach the recipient": "What the stream has earned must be paid to its recipient.",
  "the recipient must be paid": "The recipient must be paid what they've earned.",
  "the rest must stay in the stream": "What isn't due must stay in the stream.",
  "the stream continues unchanged": "The stream must carry on with the same terms.",
  "one stream per claim": "A claim draws on one stream at a time.",
  "one stream per move": "A move draws on one stream at a time.",
  "only the recipient moves it": "Only the recipient moves their stream.",
  "only the team stops a stream": "Only the team stops a stream.",
  "the rest must go home": "The rest must go back into the account.",
  "what leaves a vesting must come home": "What leaves a vesting this way must go back into the account.",
  "it can only go home": "This can only go back into the account.",

  // Grants paid on delivery (`milestone`).
  "one grant per release": "A release draws on one grant at a time.",
  "needs the reviewers or the arbiter": "A release needs enough of the grant's reviewers, or its arbiter.",
  "past the deadline": "The grant's deadline has passed: it can only go home now.",
  "before the deadline": "The grant's deadline hasn't passed: it comes home after it.",
  "the tranche must reach the payee": "The tranche must be paid to the grant's payee, or into their vesting.",
  "the rest must stay in the grant": "The tranches not yet released must stay in the grant.",

  // Airdrops (`airdrop`).
  "the seed must be spent": "The output its name comes from must be spent in the same transaction.",
  "only a payment from the account opens an airdrop": "Only a payment out of the account opens an airdrop.",
  "nothing minted": "Opening an airdrop mints its shards' NFTs.",
  "each shard is named from the seed, into a well-formed shard": "Each shard needs its own NFT, named from the opening payment, and complete terms.",
  "retiring only burns": "Retiring only burns tokens.",
  "nothing claimed": "A claim must name at least one person.",
  "the airdrop has ended": "This airdrop has ended: what's left goes home.",
  "one shard per claim": "A claim draws on one shard at a time.",
  "each claim must reach its claimant": "Each claim must be paid to the person on the list, or into their vesting.",
  "the rest must stay in the shard": "What isn't claimed must stay in the shard.",
  "the airdrop is still open": "The airdrop is still open: its shards come home after it ends.",
  "its NFT must burn": "The shards' NFTs burn as they come home.",
  "pointer addresses are not supported": "Pointer addresses can't claim: use a base or enterprise address.",

  // Seasons and the revenue door (`claims`, `revenue_in`).
  "only the team opens a season": "Only the team opens a season.",
  "only the team posts a root": "Only the team posts a season's list.",
  "a post changes only the root": "A new list changes only the list, not the season's budget or dates.",
  "the window starts now": "A list's dispute window starts when it is posted; it can't be backdated.",
  "the dispute window is open": "The list is still in its dispute window: claims open when it ends.",
  "the season has ended": "This season has ended: what's left goes home.",
  "not in the entitlement tree": "This address isn't on the season's list.",
  "nothing more to claim": "Everything this person is owed has been claimed.",
  "the claimed tree must record this claim": "The season must record what was claimed.",
  "a claim takes only what is due": "A claim takes only what is owed; the rest stays in the season.",
  "the claimant must receive it": "The claim must be paid to the person on the list, or into their vesting.",
  "the season is still running": "The season is still running: it comes home after it ends.",
  "what is left goes home": "What's left must go back into the account.",
  "the holders' share must reach the pot": "The holders' share of the revenue must go into their pot.",
  "the rest goes home": "The rest of the revenue must go into the account.",

  // Points per purchase (`purchase_points`).
  "a points rate is positive": "A points rate must be positive.",
  "points are for money from outside the account": "Only money paid in from outside earns points, not the account's own coming home.",
  "points need a matching payment into the account": "Points need a matching payment into the account: this payment earns a different number.",
  "burning only burns": "Burning only burns points.",

  // The account's token (`token_policy`).
  "only the team launches the token": "Only the team launches the account's token.",
  "the token mints once: its seed must be spent": "A token mints once: the output its name comes from must be spent.",
  "mints exactly the supply and one reference token": "A launch mints exactly the supply and one reference token.",
  "the supply must be positive": "The supply must be more than zero.",
  "the name is too long": "The token's name is too long: 32 bytes at most.",
  "the metadata must parse": "The token's details must be complete and well formed.",
  "the whole supply goes into the account": "The whole supply goes into the account at launch.",
  "the reference token sits at the metadata address": "The token's reference token goes to its details' address.",
  "the reference token stays at the metadata address": "The token's reference token stays at its details' address.",
  "nothing more can ever be minted": "The supply is fixed: nothing more can be minted.",
  "only the team updates the metadata": "Only the team updates the token's details.",
  "only the team retires the metadata": "Only the team retires the token's details.",
  "only the team burns the reference token": "Only the team burns the token's reference token.",
  "the reference token must burn": "The reference token burns when the details retire.",

  // The holders' vote (`proposal_payload`, `dao_execute`, `dao_reject`).
  "the options must be yes (execute) and no (reject)": "A proposal's options are yes (do it) and no (don't).",
  "one payload, named like its proposal": "A proposal carries one set of instructions, named like the proposal.",
  "the payload sits at its own address": "A proposal's instructions sit at their own address.",
  "a payload leaves only when its proposal ends": "A proposal's instructions leave only when its vote ends.",
  "the deposit goes back to the proposer": "The proposal's deposit goes back to whoever proposed it.",
  "the vote did not choose this": "The vote didn't choose this.",
  "the vote did not say no": "The vote didn't say no.",
  "the payload burns": "The proposal's instructions burn when it ends.",
  "the payload must burn (no second execution)": "The instructions burn as they run, so a vote runs once.",
  "pays something the vote did not approve": "This pays something the vote didn't approve.",
  "spends something the vote did not approve": "This spends something the vote didn't approve.",
  "mints what the vote did not approve": "This mints something the vote didn't approve.",
  "publishes what the vote did not approve": "This publishes a certificate the vote didn't approve.",
  "changes a setting the vote did not approve": "This changes a setting the vote didn't approve.",
  "changes the account the vote did not approve": "This changes the account in a way the vote didn't approve.",
  "no reference script": "This output can't carry a script.",

  // Membership bonds (`bond_admin`).
  "only the team opens a bond": "Only the team opens a bond.",
  "only the team retires a bond": "Only the team retires a bond.",
  "only the team acts as the issuer": "Only the team acts for the account as the bond's issuer.",
  "one record, named from its seed": "A bond has one record, named from the output that opened it.",
  "the record's seed must be spent": "The output a bond's record is named from must be spent.",
  "the record stays with this script": "The bond's record stays at its own address.",
  "a record leaves only as it burns": "A bond's record leaves only when it burns.",
  "registering creates no vault": "Registering a bond can't create a vault.",
  "creating a vault registers nothing": "Creating a vault can't register anything.",
  "creating a vault moves no certificate": "Creating a vault can't move a membership card.",
  "a trigger creates no vault and registers nothing": "A points step can't create a vault or register anything.",
  "the vault is named from its seed": "A vault is named from the output that opens it.",
  "the vault's seed must be spent": "The output a vault is named from must be spent.",
  "the vault NFT goes to the bond's vault": "A vault's NFT goes to the bond's vault address.",
  "the vault starts with its reserve": "A new vault starts with its reserve.",
  "the reserve can't be negative": "A vault's reserve can't be negative.",
  "a vault holds only ada and its NFT": "A vault holds ada and its NFT, nothing else.",
  "the vault honours only the bond's coupons": "The vault pays only this bond's points.",
};

type WithLogs = { logs?: unknown; details?: { failures?: { logs?: unknown }[] }; cause?: unknown };

/** Every line the failed scripts logged, from an evaluation error (or one it wraps). */
function logsOf(e: unknown, depth = 0): string[] {
  if (!e || typeof e !== "object" || depth > 4) return [];
  const x = e as WithLogs;
  const own = Array.isArray(x.logs) ? x.logs.filter((l): l is string => typeof l === "string") : [];
  const failures = (x.details?.failures ?? []).flatMap((f) => (Array.isArray(f.logs) ? f.logs.filter((l): l is string => typeof l === "string") : []));
  return [...own, ...failures, ...logsOf(x.cause, depth + 1)];
}

/**
 * A refusal, from anything a build threw: our own `Refused` as it is, or a
 * script that failed with one of our labels, as that label and its sentence.
 * `null` when the error is something else (funds, the network, a bug).
 */
export function explain(e: unknown): Refused | null {
  if (e instanceof Refused) return e;
  const logs = logsOf(e).map((l) => l.trim());
  const label = logs.find((l) => l in SENTENCES);
  if (label) return new Refused(label, SENTENCES[label]!);
  // A `?` check: the script prints the expression that didn't hold.
  const check = logs.find((l) => l.endsWith(" ? False"));
  if (check?.startsWith("read.team_signed(")) return new Refused("not enough signers", "Not enough of the account's signers approved this.");
  if (check) return new Refused(check, `The account's scripts refused this: ${check.slice(0, -" ? False".length)} doesn't hold.`);
  return null;
}
