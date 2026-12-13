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
  minCoin,
  output,
  type PartEntry,
  type Payer,
  referenceInput,
  spend,
  validity,
  type TxBuilder,
  type TxWallet,
  type UTxO,
  serializeAddressObj,
  withdrawal,
} from "@meshsdk/core";
import {
  acceptDraftParts,
  cosignProposalParts,
  rejectDraftParts,
  addressToData,
  closePositionParts,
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

import { type Payout, Refused } from "./pay.js";
import { batches, buildStoreScripts, byReference, type StoredScripts, storedScripts } from "./refs.js";
import { assetOfUnit, bytes, constr, credentialOf, decode, int, list, optionOf, outRefToData, type PlutusJson, SETTINGS_TOKEN, unitOf, assetOf } from "./data.js";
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
  const reject = ours("dao.dao_reject", [proposal.hash],account.settings.validatorBuild);
  const payload = ours("dao.proposal_payload", [account.a, proposal.hash, reject.hash],account.settings.validatorBuild);
  const execute = ours("dao.dao_execute", [account.a, proposal.hash, payload.hash],account.settings.validatorBuild);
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

/**
 * Every DAO transaction is built through here, reading its large scripts from the store when they
 * sit there. With `dao.until` set (the network's forecast horizon from now), no upper bound goes
 * past it: the library bounds an action by its phase's end, which can lie beyond what the node
 * accepts. The phase's end still bounds it when it comes first.
 */
async function build(builder: TxBuilder, dao: Dao & { until?: number }, parts: PartEntry | PartEntry[], options: Parameters<TxBuilder["build"]>[1]) {
  const {params}=await builder.chain();
  // A new proposal or vote can lengthen the locks datum beyond the ADA
  // carried by the original stake. Preserve all assets and any larger coin.
  const coverStake = (part:PartEntry):PartEntry => {
    if(Array.isArray(part))return part.map(coverStake) as PartEntry;
    const x=part as {kind?:string;output?:{address?:string;amount?:{coin?:string}}};
    if(x?.kind!=="output"||x.output?.address!==dao.addresses.stake||!x.output?.amount?.coin)return part;
    const minimum=minCoin(part as ReturnType<typeof output>,params);
    if(BigInt(x.output.amount.coin)>=minimum)return part;
    return {...x,output:{...x.output,amount:{...x.output.amount,coin:String(minimum)}}} as PartEntry;
  };
  const placed = coverStake(byReference(parts as PartEntry, dao.stored)) as PartEntry[];
  return builder.build(dao.until === undefined ? placed : (clampUntil(placed, dao.until) as PartEntry[]), options);
}

/** Validity parts with their upper bound no later than `until`. */
function clampUntil(parts: PartEntry, until: number): PartEntry {
  if (Array.isArray(parts)) return parts.map((x) => clampUntil(x, until)) as PartEntry;
  const v = parts as { kind?: string; from?: number; until?: number } | null;
  if (v && typeof v === "object" && v.kind === "validity") return validity({ from: v.from, until: v.until === undefined ? until : Math.min(v.until, until) }) as PartEntry;
  return parts;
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
export async function buildStake(
  builder: TxBuilder,
  dao: Dao,
  holder: MeshWallet | (TxWallet & { getUtxos(): Promise<UTxO[]> }),
  keyHash: string,
  amount: bigint,
): Promise<BuiltTx> {
  if (amount <= 0n) throw new Error("Stake more than nothing");
  const utxos = ((await holder.getUtxos()) ?? []) as UTxO[];
  const held = utxos.reduce((s, u) => s + BigInt(u.output.amount.find((a) => a.unit === dao.ref.stakeUnit)?.quantity ?? "0"), 0n);
  if (held < amount) throw new Error(`The wallet holds ${held} of the token; ${amount} asked`);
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

/**
 * The payload's pays as exact outputs the ledger takes: each raised to its minimum ada. The
 * execution pays exactly these, so a pay below the minimum would make a proposal that can pass
 * and never run.
 */
export async function exactPays(builder: TxBuilder, pays: Pay[]): Promise<Pay[]> {
  const { params } = await builder.chain();
  return pays.map((pay) => {
    const datum = pay.inlineDatum === undefined ? undefined : { type: "inline" as const, data: pay.inlineDatum as never };
    const min = minCoin(output({ address: pay.address, value: pay.value, datum }), params);
    return (pay.value.lovelace ?? 0n) >= min ? pay : { ...pay, value: { ...pay.value, lovelace: min } };
  });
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
  const position = stakePositionOf(stakeUtxo.output.plutusData!);
  if (position.owner.hash !== owner.keyHash) throw new Refused("only the position's owner proposes", "This stake position belongs to someone else.");
  if (staked < t.thresholds.create)
    throw new Refused("not enough stake to propose", `A proposal needs ${t.thresholds.create} staked; this position holds ${staked}.`);
  const datum: ProposalDatum = {
    thresholds: t.thresholds,
    timingConfig: t.timings,
    startTime,
    status: { kind: "Draft", cosigningStake: staked },
    results: options(dao),
  };
  // The stake validator pushes the new lock in front of the ones it holds.
  const lockedStake: StakePositionDatum = {
    ...position,
    locks: [{ proposalId: id, unlockTime: startTime + t.timings.draftLength, stake: staked }, ...position.locks],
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
  const t = p.datum.timingConfig;
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const unlock = p.datum.startTime + t.draftLength + t.votingLength;
  const position = stakePositionOf(voterStake.output.plutusData!);
  const who = position.delegatee ?? position.owner;
  if (who.hash !== voter.keyHash) throw new Refused("only the position's owner or delegate votes", "This stake position votes through someone else.");
  if (p.datum.status.kind !== "Voting") throw new Refused("the proposal is not open for votes", "Votes open once the proposal is accepted.");
  if (validFrom >= unlock) throw new Refused("voting has ended", "The voting window of this proposal has closed.");
  if (position.locks.some((l) => l.proposalId === p.id))
    throw new Refused("this stake already stands behind the proposal", "A position that proposed or co-signed a proposal, or voted on it, cannot vote on it again.");
  if (stake < p.datum.thresholds.vote) throw new Refused("not enough stake to vote", `A vote needs ${p.datum.thresholds.vote} staked; this position holds ${stake}.`);
  return build(builder, dao, 
    voteParts({
      voteScript: plutus(dao.vote),
      stakeScript: plutus(dao.stake),
      stakeUtxo: voterStake,
      stakeDatum: {
        ...position,
        locks: [...position.locks.filter((l) => l.unlockTime > validFrom), { proposalId: p.id, unlockTime: unlock, stake }],
      },
      proposalUtxo: p.utxo,
      proposalDatum: p.datum,
      settingsUtxo: settings,
      voteDatum: { stakeOwner: position.owner, proposal: p.id, votedOption: option, stake },
      validFrom,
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
  if (p.datum.status.kind !== "Tally") throw new Refused("voting has not ended", "Votes are counted after the voting window closes.");
  // Each tally adds the votes it spends to what earlier tallies counted.
  const prior = p.datum.status.votes;
  const counted = options(dao).map((_, i) => (prior[i] ?? 0n) + votes.filter((v) => v.option === i).reduce((s, v) => s + v.stake, 0n));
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
    // Exact outputs, as the payload lists them: its datum too, when it names one.
    payouts: p.payload.pays.map((pay) => ({
      address: pay.address,
      assets: pay.value,
      ...(pay.inlineDatum === undefined ? {} : { datum: { type: "inline" as const, data: pay.inlineDatum as never } }),
    })),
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


// ------------------------------------------------------------------ reading

const vote0 = (j: PlutusJson) => constr(j);

/** A proposal's datum, as `proposalDatumToData` writes it. */
export function proposalOf(cbor: string): ProposalDatum {
  const f = constr(decode(cbor), "proposal").fields;
  const th = constr(f[0]!).fields.map(int);
  const tm = constr(f[1]!).fields.map((x) => Number(int(x)));
  const st = constr(f[3]!);
  const status: ProposalDatum["status"] =
    st.index === 0 ? { kind: "Draft", cosigningStake: int(st.fields[0]!) } : st.index === 1 ? { kind: "Voting" } : { kind: "Tally", votes: list(st.fields[0]!).map(int) };
  return {
    thresholds: { create: th[0]!, cosign: th[1]!, accept: th[2]!, vote: th[3]!, execute: th[4]! },
    timingConfig: { draftLength: tm[0]!, votingLength: tm[1]!, tallyLength: tm[2]! },
    startTime: Number(int(f[2]!)),
    status,
    results: list(f[4]!).map(bytes),
  };
}

export function stakePositionOf(cbor: string): StakePositionDatum {
  const f = constr(decode(cbor), "stake position").fields;
  return {
    owner: credentialOf(f[0]!),
    delegatee: optionOf(f[1]!, credentialOf),
    locks: list(f[2]!).map((l) => {
      const g = vote0(l).fields;
      return { proposalId: bytes(g[0]!), unlockTime: Number(int(g[1]!)), stake: int(g[2]!) };
    }),
  };
}

export type VoteRecord = { stakeOwner: { kind: "key" | "script"; hash: string }; proposal: string; votedOption: number; stake: bigint };

export function voteOf(cbor: string): VoteRecord {
  const f = constr(decode(cbor), "vote").fields;
  return { stakeOwner: credentialOf(f[0]!) as VoteRecord["stakeOwner"], proposal: bytes(f[1]!), votedOption: Number(int(f[2]!)), stake: int(f[3]!) };
}

/** A payload's pays and refund, as `payloadToData` writes them. */
export function payloadOf(cbor: string, networkId: 0 | 1): Payload {
  const f = constr(decode(cbor), "payload").fields;
  const address = (j: PlutusJson) => serializeAddressObj(j as Parameters<typeof serializeAddressObj>[0], networkId);
  return {
    pays: list(f[0]!).map((p) => {
      const g = constr(p).fields;
      const value: Record<string, bigint> = {};
      for (const a of list(g[1]!)) {
        const h = constr(a).fields;
        value[unitOf({ policy: bytes(h[0]!), name: bytes(h[1]!) })] = int(h[2]!);
      }
      const d = constr(g[2]!);
      return d.index === 2 ? { address: address(g[0]!), value, inlineDatum: d.fields[0] } : { address: address(g[0]!), value };
    }),
    refund: address(f[6]!),
  };
}

export type StakeState = { utxo: UTxO; datum: StakePositionDatum; amount: bigint };
export type VoteState = { utxo: UTxO; datum: VoteRecord };
export type DaoState = {
  settings: UTxO | null;
  proposals: (ProposalState & { payloadUtxo: UTxO | null })[];
  stakes: StakeState[];
  votes: VoteState[];
};

/** Everything the vote holds now: its settings record, proposals with their payloads, stake positions, votes not yet counted. */
export async function loadDao(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, loaded: Loaded, dao: Dao): Promise<DaoState> {
  const n = loaded.scripts.settings.networkId;
  const [settingsUtxos, proposalUtxos, stakeUtxos, voteUtxos, payloadUtxos] = await Promise.all([
    fetcher.fetchAddressUTxOs(dao.addresses.settings),
    fetcher.fetchAddressUTxOs(dao.addresses.proposal),
    fetcher.fetchAddressUTxOs(dao.addresses.stake),
    fetcher.fetchAddressUTxOs(dao.addresses.vote),
    fetcher.fetchAddressUTxOs(dao.addresses.payload),
  ]);
  const settings = settingsUtxos.find((x) => x.output.amount.some((a) => a.unit === dao.settings.hash + SETTINGS_TOKEN)) ?? null;
  const nftOf = (u: UTxO, policy: string) => u.output.amount.find((a) => a.unit.startsWith(policy) && a.unit.length > 56)?.unit.slice(56) ?? null;
  const payloads = new Map<string, UTxO>();
  for (const u of payloadUtxos) {
    const id = nftOf(u, dao.payload.hash);
    if (id && u.output.plutusData) payloads.set(id, u);
  }
  const proposals: DaoState["proposals"] = [];
  for (const u of proposalUtxos) {
    const id = nftOf(u, dao.proposal.hash);
    if (!id || !u.output.plutusData) continue;
    try {
      const pu = payloads.get(id) ?? null;
      const payload = pu ? payloadOf(pu.output.plutusData!, n) : { pays: [], refund: "" };
      proposals.push({ utxo: u, datum: proposalOf(u.output.plutusData), id, payload, payloadUtxo: pu });
    } catch {
      // Not one of ours.
    }
  }
  const stakes: StakeState[] = [];
  for (const u of stakeUtxos) {
    if (!u.output.plutusData || !nftOf(u, dao.stake.hash)) continue;
    try {
      stakes.push({ utxo: u, datum: stakePositionOf(u.output.plutusData), amount: BigInt(u.output.amount.find((a) => a.unit === dao.ref.stakeUnit)?.quantity ?? "0") });
    } catch {
      // Not a stake position.
    }
  }
  const votes: VoteState[] = [];
  for (const u of voteUtxos) {
    if (!u.output.plutusData || !nftOf(u, dao.vote.hash)) continue;
    try {
      votes.push({ utxo: u, datum: voteOf(u.output.plutusData) });
    } catch {
      // Not a vote.
    }
  }
  return { settings, proposals, stakes, votes };
}

/**
 * Where a proposal stands at `time`: its status on chain and the clock
 * together, since the validator checks both.
 * - `draft`: co-signing is open; once the co-signed stake reaches `accept`,
 *   anyone accepts it and voting opens at once (no need to wait for the draft
 *   to end).
 * - `missed`: still a draft after its draft window; it can only be closed.
 * - `voting`: accepted, votes taken until the voting window ends.
 * - `closing`: the voting window is over; anyone ends voting to start the count.
 * - `counting`: votes are counted (in batches) until the tally window ends.
 * - `decided`: the count is final; the winner (if any) is executed, or the
 *   proposal is closed.
 */
export type Phase = "draft" | "missed" | "voting" | "closing" | "counting" | "decided";

export function phaseBounds(p: ProposalDatum) {
  const t = p.timingConfig;
  const draftEnd = p.startTime + t.draftLength;
  const votingEnd = draftEnd + t.votingLength;
  return { draftEnd, votingEnd, tallyEnd: votingEnd + t.tallyLength };
}

export function phaseOf(p: ProposalDatum, time: number): Phase {
  const b = phaseBounds(p);
  switch (p.status.kind) {
    case "Draft":
      return time < b.draftEnd ? "draft" : "missed";
    case "Voting":
      return time < b.votingEnd ? "voting" : "closing";
    case "Tally":
      return time < b.tallyEnd ? "counting" : "decided";
  }
}

/**
 * How the count stands: the strict winner (no tie for the most votes) and
 * whether it carries at least the `execute` threshold, which is what the
 * library's `EndProposal` declares. Option 0 is yes, 1 is no.
 */
export function outcomeOf(p: ProposalDatum): { votes: bigint[]; winner: number | null; carries: boolean } {
  const votes = p.status.kind === "Tally" ? p.status.votes : p.results.map(() => 0n);
  let best = -1n;
  let winner: number | null = null;
  for (const [i, v] of votes.entries()) {
    if (v > best) [best, winner] = [v, i];
    else if (v === best) winner = null;
  }
  return { votes, winner, carries: winner !== null && best >= p.thresholds.execute };
}

/** A holder adds their stake behind a draft; once the co-signed stake reaches `accept`, it can be accepted. */
export async function buildCosign(
  builder: TxBuilder,
  dao: Dao,
  settings: UTxO,
  p: ProposalState,
  stakeUtxo: UTxO,
  signer: { wallet: TxWallet; keyHash: string },
  from: number,
): Promise<BuiltTx> {
  if (p.datum.status.kind !== "Draft") throw new Refused("the proposal is past its draft", "Only a draft takes co-signers.");
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const { draftEnd } = phaseBounds(p.datum);
  if (validFrom >= draftEnd) throw new Refused("the draft window has closed", "This draft can no longer be co-signed.");
  const stake = BigInt(stakeUtxo.output.amount.find((a) => a.unit === dao.ref.stakeUnit)?.quantity ?? "0");
  const position = stakePositionOf(stakeUtxo.output.plutusData!);
  if ((position.delegatee ?? position.owner).hash !== signer.keyHash)
    throw new Refused("only the position's owner or delegate co-signs", "This stake position signs through someone else.");
  if (position.locks.some((l) => l.proposalId === p.id)) throw new Refused("this stake already stands behind the proposal", "This position already backs it.");
  if (stake < p.datum.thresholds.cosign) throw new Refused("not enough stake to co-sign", `Co-signing needs ${p.datum.thresholds.cosign} staked; this position holds ${stake}.`);
  return build(
    builder,
    dao,
    cosignProposalParts({
      script: plutus(dao.proposal),
      proposalUtxo: p.utxo,
      settingsUtxo: settings,
      datum: p.datum,
      validFrom,
      stakeScript: plutus(dao.stake),
      stakeUtxo,
      stakeDatum: { ...position, locks: [...position.locks, { proposalId: p.id, unlockTime: draftEnd, stake }] },
      proposalDatum: { ...p.datum, status: { kind: "Draft", cosigningStake: p.datum.status.cosigningStake + stake } },
    }),
    { payer: signer.wallet },
  );
}

/**
 * Close a proposal that will not run: a draft that missed its window, or a
 * count with no winner that carries, or a carried "no". The proposal and its
 * payload burn and the payload's deposit goes back to the proposer.
 */
export async function buildCloseProposal(builder: TxBuilder, dao: Dao, p: ProposalState & { payloadUtxo: UTxO | null }, from: number, payer: Payer): Promise<BuiltTx> {
  const validFrom = builder.timeAt(builder.slotAt(from, "up"));
  const phase = phaseOf(p.datum, validFrom);
  if (phase !== "missed" && phase !== "decided") throw new Refused("the proposal is still open", "A proposal closes after its draft window lapses or its count is final.");
  const outcome = outcomeOf(p.datum);
  if (phase === "decided" && outcome.carries && outcome.winner === 0)
    throw new Refused("the proposal passed", "A passed proposal is executed, not closed.");
  const ending =
    phase === "missed"
      ? rejectDraftParts({ script: plutus(dao.proposal), proposalUtxo: p.utxo, datum: p.datum, validFrom })
      : endProposalParts({
          script: plutus(dao.proposal),
          proposalUtxo: p.utxo,
          datum: p.datum,
          validFrom,
          ...(outcome.carries ? { winnerEffect: { script: plutus(dao.reject) } } : {}),
        });
  const pu = p.payloadUtxo;
  const nft = `${dao.payload.hash}${p.id}`;
  return build(
    builder,
    dao,
    [
      ending,
      pu
        ? [
            spend.plutus({ utxo: pu, script: plutus(dao.payload), redeemer: { data: UNIT } }),
            mint.plutus({ script: plutus(dao.payload), redeemer: { data: mConStr1([]) }, assets: { [p.id]: -1n } }),
            output({
              address: p.payload.refund,
              value: Object.fromEntries(pu.output.amount.filter((a) => a.unit !== nft).map((a) => [a.unit, BigInt(a.quantity)])),
              datum: { type: "inline", data: outRefToData(pu.input.txHash, pu.input.outputIndex) },
            }),
          ]
        : [],
    ],
    { payer },
  );
}

/** After its locks have passed, the owner takes the whole position back. */
export async function buildUnstake(builder: TxBuilder, dao: Dao, s: StakeState, owner: { wallet: TxWallet; keyHash: string }, from: number): Promise<BuiltTx> {
  const late = s.datum.locks.find((l) => l.unlockTime > from);
  if (late) throw new Error(`This stake is locked by a vote until ${new Date(late.unlockTime).toISOString()}`);
  return build(builder, dao, closePositionParts({ script: plutus(dao.stake), stakeUtxo: s.utxo, owner: { kind: "key", hash: owner.keyHash }, validFrom: from }), {
    payer: owner.wallet,
  });
}
