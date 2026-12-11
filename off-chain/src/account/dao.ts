// The holders' vote (Community mode): the library's DAO (stake positions,
// proposals, votes, tally) decides, and our glue makes a won vote do exactly
// what its proposal said.
//
// - The DAO's settings record is the library's `settings`, proposed through
//   `team_auth(A)` and applied through `apply_no_close(A)` after the account's
//   notice, like the account's own records.
// - Each proposal has two options: `dao_execute` (yes) and `dao_reject` (no).
//   Beside the proposal sits its payload, minted by `proposal_payload` in the
//   same transaction: the payouts (exact outputs), and what else it may spend,
//   change, mint or publish.
// - Executing is one transaction: the proposal ends with `dao_execute` as the
//   winner, the payload burns (its deposit back to the proposer), and the
//   wallet pays exactly the payload's outputs.
//
// A Community account runs without the payee allow list (`payees: null`):
// every wallet spend needs the won vote (`account_rules`), and the vote names
// every output exactly, so the list would only block the proposer's refund.

import {
  type BuiltTx,
  certificate,
  mConStr0,
  mConStr1,
  mConStr2,
  type MeshWallet,
  mint,
  output,
  type PartEntry,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";
import {
  acceptDraftParts,
  addressToData,
  createProposalParts,
  createStakePositionParts,
  daoSettingsToData,
  endProposalParts,
  endVotingStageParts,
  nftNameFromRef,
  type ProposalDatum,
  type ProposalThresholds,
  type ProposalTimingConfig,
  proposalScript,
  mintRedeemer as settingsMintRedeemer,
  settingsDatumToData,
  settingsScript,
  type StakePositionDatum,
  stakeScript,
  tallyParts,
  voteParts,
  voteScript,
} from "@contracts-library/meshjs";

import { type Payout } from "./pay.js";
import { batches, buildStoreScripts, byReference, type StoredScripts, storedScripts } from "./refs.js";
import { assetOfUnit, outRefToData, SETTINGS_TOKEN } from "./data.js";
import { type AccountScripts, named, type OutRef, ours, scriptAddress, type Script } from "./scripts.js";
import type { Loaded } from "./state.js";

const UNIT = mConStr0([]);

export type DaoTerms = { thresholds: ProposalThresholds; timings: ProposalTimingConfig };

/** What re-derives the DAO's scripts: its settings record's seed, the token it stakes, its terms. */
export type DaoRef = { seed: OutRef; stakeUnit: string; terms: DaoTerms };

export function deriveDao(account: AccountScripts, ref: DaoRef) {
  const { policy, name } = assetOfUnit(ref.stakeUnit);
  const settings = named(
    settingsScript({
      seedUtxo: ref.seed,
      proposeAuth: { kind: "script", hash: account.scripts.teamAuth.hash },
      applyAuth: { kind: "script", hash: account.scripts.applyNoClose.hash },
      applyDelay: account.settings.noticeMs,
      settingsTokenName: SETTINGS_TOKEN,
    }),
    "dao settings",
  );
  const params = { stakeTokenPolicy: policy, stakeTokenName: name, settingsPolicy: settings.hash, settingsTokenName: SETTINGS_TOKEN };
  const stake = named(stakeScript(params), "dao stake");
  const proposal = named(proposalScript(params), "dao proposal");
  const vote = named(voteScript(params), "dao vote");
  const reject = ours("dao.dao_reject", [proposal.hash]);
  const payload = ours("dao.proposal_payload", [account.a, proposal.hash, reject.hash]);
  const execute = ours("dao.dao_execute", [account.a, proposal.hash, payload.hash]);
  const n = account.settings.networkId;
  return {
    ref,
    settings,
    stake,
    proposal,
    vote,
    reject,
    payload,
    execute,
    addresses: {
      settings: scriptAddress(settings.hash, null, n),
      stake: scriptAddress(stake.hash, null, n),
      proposal: scriptAddress(proposal.hash, null, n),
      vote: scriptAddress(vote.hash, null, n),
      payload: scriptAddress(payload.hash, null, n),
    },
    /** Which of its scripts sit at the account's store, as reference scripts (see `withStoredScripts`). */
    stored: new Map() as StoredScripts,
  };
}

export type Dao = ReturnType<typeof deriveDao>;

/** Every DAO transaction is built through here, reading its large scripts from the store when they sit there. */
function build(builder: TxBuilder, dao: Dao, parts: PartEntry | PartEntry[], options: Parameters<TxBuilder["build"]>[1]) {
  return builder.build(byReference(parts as PartEntry, dao.stored) as PartEntry[], options);
}

/**
 * The scripts a vote runs, too large to carry inline together: proposal,
 * stake, vote, payload and execute. A proposal alone carries three of them,
 * an execution three plus the wallet's.
 */
export const daoStoredScripts = (dao: Dao) => [dao.proposal, dao.stake, dao.vote, dao.payload, dao.execute];

/** Publishes the DAO's large scripts at the account's store, one transaction per batch, in order. */
export function daoStoreSteps(dao: Dao, store: string) {
  return batches(daoStoredScripts(dao)).map((scripts) => ({
    name: `dao store: ${scripts.map((x) => x.name).join(", ")}`,
    build: (builder: TxBuilder, payer: Payer) => buildStoreScripts(builder, store, scripts, payer),
  }));
}

/** The DAO with what sits at the account's store. */
export async function withStoredScripts(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, loaded: Loaded, dao: Dao): Promise<Dao> {
  const all = await storedScripts(fetcher, loaded.scripts.addresses.store);
  const mine = new Set(daoStoredScripts(dao).map((x) => x.hash));
  return { ...dao, stored: new Map([...all].filter(([hash]) => mine.has(hash))) };
}

const plutus = (s: Script) => ({ code: s.code, version: s.version });

/**
 * Opens the DAO: its settings record (the library's `settings`, minted through
 * `apply_no_close(A)`), and the stake credentials of the two effects. The seed
 * is one of the payer's UTxOs, spent here, so the scripts are known before
 * anything is built.
 */
export async function buildDaoOpen(
  builder: TxBuilder,
  loaded: Loaded,
  seed: UTxO,
  stakeUnit: string,
  terms: DaoTerms,
  payer: Payer,
): Promise<{ tx: BuiltTx; dao: Dao }> {
  const dao = deriveDao(loaded.scripts, { seed: { txHash: seed.input.txHash, outputIndex: seed.input.outputIndex }, stakeUnit, terms });
  const tx = await build(builder, dao, 
    [
      referenceInput({ utxo: loaded.control.utxo }),
      withdrawal.plutus({ script: plutus(loaded.scripts.scripts.applyNoClose), redeemer: { data: UNIT }, amount: 0n }),
      spend.pubKey({ utxo: seed }),
      mint.plutus({
        script: plutus(dao.settings),
        redeemer: { data: (tx) => settingsMintRedeemer(tx.output("dao settings")) },
        assets: { [SETTINGS_TOKEN]: 1n },
      }),
      output({
        label: "dao settings",
        address: dao.addresses.settings,
        value: { [dao.settings.hash + SETTINGS_TOKEN]: 1n },
        datum: {
          type: "inline",
          data: settingsDatumToData({
            current: daoSettingsToData({
              thresholds: terms.thresholds,
              timings: terms.timings,
              stakeValidator: dao.stake.hash,
              proposalValidator: dao.proposal.hash,
              voteValidator: dao.vote.hash,
            }),
            next: null,
            nextApply: null,
          }),
        },
      }),
      [dao.execute, dao.reject].map((x) => certificate.legacyStakeRegistration({ stake: { type: "SCRIPT", value: x.hash } })),
    ],
    { payer },
  );
  return { tx, dao };
}

/** The DAO's settings record UTxO. */
export async function daoSettingsUtxo(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, dao: Dao): Promise<UTxO> {
  const u = (await fetcher.fetchAddressUTxOs(dao.addresses.settings)).find((x) =>
    x.output.amount.some((a) => a.unit === dao.settings.hash + SETTINGS_TOKEN),
  );
  if (!u) throw new Error("The DAO's settings record is not on chain");
  return u;
}

/** A holder stakes `amount` of the token into a new stake position. */
export async function buildStake(builder: TxBuilder, dao: Dao, holder: MeshWallet, keyHash: string, amount: bigint): Promise<BuiltTx> {
  const utxos = await holder.getUtxos();
  const seed = utxos.find((u) => u.output.amount.some((a) => a.unit === dao.ref.stakeUnit)) ?? utxos[0]!;
  const datum: StakePositionDatum = { owner: { kind: "key", hash: keyHash }, delegatee: null, locks: [] };
  return build(builder, dao, 
    createStakePositionParts({
      script: plutus(dao.stake),
      seedUtxo: seed,
      owner: { keyHash },
      datum,
      stakedTokens: [{ unit: dao.ref.stakeUnit, quantity: amount.toString() }],
    }),
    { payer: holder },
  );
}

// ------------------------------------------------------------------ payload

/** One payout of a payload: an exact output. */
export type Pay = { address: string; value: Record<string, bigint>; inlineDatum?: unknown };

export type Payload = { pays: Pay[]; refund: string };

/** A value as the ledger orders it (ada first, then by policy and name), as `amounts` sees it on chain. */
function amountsToData(value: Record<string, bigint>) {
  const entries = Object.entries(value)
    .filter(([, q]) => q !== 0n)
    .map(([unit, q]) => ({ ...assetOfUnit(unit), q }))
    .sort((x, y) => (x.policy === y.policy ? (x.name < y.name ? -1 : x.name > y.name ? 1 : 0) : x.policy < y.policy ? -1 : 1));
  return entries.map((e) => mConStr0([e.policy, e.name, e.q]));
}

export function payloadToData(p: Payload) {
  return mConStr0([
    p.pays.map((pay) =>
      mConStr0([addressToData(pay.address), amountsToData(pay.value), pay.inlineDatum === undefined ? mConStr0([]) : mConStr2([pay.inlineDatum as never])]),
    ),
    [],
    new Map(),
    mConStr1([]),
    [],
    [],
    addressToData(p.refund),
  ]);
}

// ---------------------------------------------------------------- proposals

export type ProposalState = { utxo: UTxO; datum: ProposalDatum; id: string; payload: Payload };

/** The proposal's two options: yes runs `dao_execute`, no runs `dao_reject`. */
export const options = (dao: Dao) => [dao.execute.hash, dao.reject.hash];

/**
 * A holder proposes: the proposal (from their stake position) and its payload,
 * named alike, in one transaction. `proposal_payload` checks the account is in
 * Community mode and the options are yes and no.
 */
export async function buildPropose(
  builder: TxBuilder,
  loaded: Loaded,
  dao: Dao,
  settings: UTxO,
  stakeUtxo: UTxO,
  owner: { wallet: TxWallet; keyHash: string },
  payload: Payload,
  from: number,
  windowMs = 20_000,
): Promise<{ tx: BuiltTx; id: string; datum: ProposalDatum }> {
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const startTime = builder.timeAt(builder.slotAt(validFrom + windowMs));
  const id = nftNameFromRef(stakeUtxo.input);
  const staked = BigInt(stakeUtxo.output.amount.find((a) => a.unit === dao.ref.stakeUnit)?.quantity ?? "0");
  const t = dao.ref.terms;
  const datum: ProposalDatum = {
    thresholds: t.thresholds,
    timingConfig: t.timings,
    startTime,
    status: { kind: "Draft", cosigningStake: staked },
    results: options(dao),
  };
  const lockedStake: StakePositionDatum = {
    owner: { kind: "key", hash: owner.keyHash },
    delegatee: null,
    locks: [{ proposalId: id, unlockTime: startTime + t.timings.draftLength, stake: staked }],
  };
  const tx = await build(builder, dao, 
    [
      createProposalParts({
        proposalScript: plutus(dao.proposal),
        stakeScript: plutus(dao.stake),
        stakeUtxo,
        stakeDatum: lockedStake,
        settingsUtxo: settings,
        proposalDatum: datum,
        validFrom,
        validUntil: startTime,
        networkId: loaded.scripts.settings.networkId,
      }),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      mint.plutus({ script: plutus(dao.payload), redeemer: { data: mConStr0([]) }, assets: { [id]: 1n } }),
      output({ address: dao.addresses.payload, value: { [dao.payload.hash + id]: 1n }, datum: { type: "inline", data: payloadToData(payload) } }),
    ],
    { payer: owner.wallet },
  );
  return { tx, id, datum };
}

export async function buildAccept(builder: TxBuilder, dao: Dao, p: ProposalState, from: number, payer: Payer) {
  const datum: ProposalDatum = { ...p.datum, status: { kind: "Voting" } };
  const tx = await build(builder, dao, 
    acceptDraftParts({ script: plutus(dao.proposal), proposalUtxo: p.utxo, datum: p.datum, validFrom: from, continuationDatum: datum }),
    { payer },
  );
  return { tx, datum };
}

export async function buildVote(
  builder: TxBuilder,
  dao: Dao,
  settings: UTxO,
  p: ProposalState,
  voterStake: UTxO,
  voter: { wallet: TxWallet; keyHash: string },
  option: 0 | 1,
  from: number,
) {
  const stake = BigInt(voterStake.output.amount.find((a) => a.unit === dao.ref.stakeUnit)?.quantity ?? "0");
  const t = dao.ref.terms.timings;
  return build(builder, dao, 
    voteParts({
      voteScript: plutus(dao.vote),
      stakeScript: plutus(dao.stake),
      stakeUtxo: voterStake,
      stakeDatum: {
        owner: { kind: "key", hash: voter.keyHash },
        delegatee: null,
        locks: [{ proposalId: p.id, unlockTime: p.datum.startTime + t.draftLength + t.votingLength, stake }],
      },
      proposalUtxo: p.utxo,
      proposalDatum: p.datum,
      settingsUtxo: settings,
      voteDatum: { stakeOwner: { kind: "key", hash: voter.keyHash }, proposal: p.id, votedOption: option, stake },
      validFrom: from,
    }),
    { payer: voter.wallet },
  );
}

export async function buildEndVoting(builder: TxBuilder, dao: Dao, p: ProposalState, from: number, payer: Payer) {
  const datum: ProposalDatum = { ...p.datum, status: { kind: "Tally", votes: options(dao).map(() => 0n) } };
  const tx = await build(builder, dao, 
    endVotingStageParts({ script: plutus(dao.proposal), proposalUtxo: p.utxo, datum: p.datum, validFrom: from, continuationDatum: datum }),
    { payer },
  );
  return { tx, datum };
}

export async function buildTally(
  builder: TxBuilder,
  dao: Dao,
  settings: UTxO,
  p: ProposalState,
  votes: { voteUtxo: UTxO; ownerAddress: string; option: number; stake: bigint }[],
  from: number,
  payer: Payer,
) {
  const counted = options(dao).map((_, i) => votes.filter((v) => v.option === i).reduce((s, v) => s + v.stake, 0n));
  const datum: ProposalDatum = { ...p.datum, status: { kind: "Tally", votes: counted } };
  const tx = await build(builder, dao, 
    tallyParts({
      script: plutus(dao.proposal),
      proposalUtxo: p.utxo,
      settingsUtxo: settings,
      datum: p.datum,
      validFrom: from,
      continuationDatum: datum,
      voteScript: plutus(dao.vote),
      votes: votes.map(({ voteUtxo, ownerAddress }) => ({ voteUtxo, ownerAddress })),
    }),
    { payer },
  );
  return { tx, datum };
}

/** Parts without their validity interval (a transaction holds one; the payment sets it). */
function withoutValidity(parts: PartEntry): PartEntry {
  if (Array.isArray(parts)) return parts.map(withoutValidity).filter((x) => x !== null) as PartEntry;
  if (parts && typeof parts === "object" && (parts as { kind?: string }).kind === "validity") return null as unknown as PartEntry;
  return parts;
}

/**
 * The execution's extra parts, for `buildPayment` with `voted: true`: the
 * proposal ends with `dao_execute` as the winner (its withdraw-0 runs), the
 * payload burns, and its deposit goes back to the proposer. The payouts are
 * the payload's pays, which the payment makes as exact outputs.
 */
export function executionParts(dao: Dao, p: ProposalState, payloadUtxo: UTxO, from: number): { payouts: Payout[]; parts: PartEntry[] } {
  // Everything the payload held but its NFT, tagged with the payload's input.
  const nft = `${dao.payload.hash}${p.id}`;
  const refund = Object.fromEntries(payloadUtxo.output.amount.filter((a) => a.unit !== nft).map((a) => [a.unit, BigInt(a.quantity)]));
  const tag = { type: "inline" as const, data: outRefToData(payloadUtxo.input.txHash, payloadUtxo.input.outputIndex) };
  return {
    payouts: p.payload.pays.map((pay) => ({ address: pay.address, assets: pay.value })),
    parts: byReference([
      // Ending checks the tally phase is over from the transaction's start,
      // which the payment sets (`from`, the same time): its validity part goes.
      withoutValidity(
        endProposalParts({ script: plutus(dao.proposal), proposalUtxo: p.utxo, datum: p.datum, validFrom: from, winnerEffect: { script: plutus(dao.execute) } }),
      ),
      spend.plutus({ utxo: payloadUtxo, script: plutus(dao.payload), redeemer: { data: UNIT } }),
      mint.plutus({ script: plutus(dao.payload), redeemer: { data: mConStr1([]) }, assets: { [p.id]: -1n } }),
      output({ address: p.payload.refund, value: refund, datum: tag }),
    ], dao.stored) as PartEntry[],
  };
}
