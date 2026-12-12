import "server-only";
import { clean, quantity } from "../format";
import { explorerTx } from "../networks";

export type ChainNet = "preprod" | "mainnet";
type Action = {
  proposal_id: string;
  proposal_tx_hash: string;
  proposal_index: number;
  proposal_type: string;
  block_time: number;
  title?: string | null;
  expiration: number;
  enacted_epoch: number | null;
  ratified_epoch: number | null;
  expired_epoch: number | null;
  dropped_epoch: number | null;
  withdrawal?: { amount: string }[] | null;
  meta_json?: { body?: Record<string, unknown> } | null;
};
type Epoch = { epoch_no: number; start_time: number; end_time: number; last_block_time: number };
export type Ballot = {
  block_time: number;
  voter_role: string;
  voter_id: string;
  voter_hex: string;
  vote: string;
  meta_url: string | null;
  meta_hash: string | null;
};
const actionId = /^gov_action1[a-z0-9]{55,65}$/;
const names: Record<string, string> = {
  InfoAction: "Information",
  TreasuryWithdrawals: "Treasury withdrawal",
  NewCommittee: "Committee update",
  ParameterChange: "Protocol parameters",
  NewConstitution: "Constitution",
  NoConfidence: "No confidence",
  HardForkInitiation: "Hard fork",
};
async function read<T>(net: ChainNet, path: string, fresh = false): Promise<T[]> {
  const url = "https://" + (net === "preprod" ? "preprod" : "api") + ".koios.rest/api/v1/" + path;
  const r = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8500),
    ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: 45 } }),
  });
  if (!r.ok) throw Error("Cardano data unavailable");
  const a: unknown = await r.json();
  if (!Array.isArray(a)) throw Error("Unexpected response");
  return a as T[];
}
async function clock(net: ChainNet, fresh = false) {
  const [epoch] = await read<Epoch>(net, "epoch_info?order=epoch_no.desc&limit=1", fresh);
  if (!epoch || !(epoch.end_time > epoch.start_time) || !Number.isSafeInteger(epoch.epoch_no))
    throw Error("Unknown voting deadline");
  return epoch;
}
function describe(net: ChainNet, p: Action, e: Epoch) {
  if (
    !actionId.test(p.proposal_id) ||
    !Number.isInteger(p.expiration) ||
    !Number.isSafeInteger(p.proposal_index) ||
    !/^[0-9a-f]{64}$/.test(p.proposal_tx_hash)
  )
    return null;
  const epochTime = (n: number) => (e.start_time + (n - e.epoch_no) * (e.end_time - e.start_time)) * 1000;
  const closes = epochTime(p.expiration);
  const state =
    p.enacted_epoch != null
      ? "Enacted"
      : p.ratified_epoch != null
        ? "Ratified"
        : p.expired_epoch != null || p.dropped_epoch != null || closes <= Date.now()
          ? "Closed"
          : "Voting";
  const change = p.enacted_epoch ?? p.ratified_epoch ?? p.expired_epoch ?? p.dropped_epoch ?? p.expiration;
  const kind = names[p.proposal_type] ?? clean(p.proposal_type, 70);
  const raw = p.title ?? p.meta_json?.body?.title;
  const title =
    (typeof raw === "string" && clean(raw, 220)) || kind + " · " + p.proposal_tx_hash.slice(0, 8) + "#" + p.proposal_index;
  const value = Array.isArray(p.withdrawal)
    ? p.withdrawal.reduce((t, a) => t + (/^\d+$/.test(a.amount) ? BigInt(a.amount) : 0n), 0n)
    : 0n;
  return {
    id: p.proposal_id,
    hash: p.proposal_tx_hash,
    index: p.proposal_index,
    kind,
    title,
    state,
    closes,
    at: p.block_time * 1000,
    end: epochTime(change),
    href: explorerTx(net, p.proposal_tx_hash)!,
    value: value ? quantity(value, 6) + (net === "mainnet" ? " ADA" : " tADA") : null,
  };
}
export type CardanoRow = NonNullable<ReturnType<typeof describe>>;
export async function council(net: ChainNet) {
  try {
    const select =
      "proposal_id,proposal_tx_hash,proposal_index,block_time,expiration,expired_epoch,dropped_epoch,ratified_epoch,enacted_epoch,proposal_type,withdrawal,title:meta_json-%3Ebody-%3E%3Etitle";
    const [e, list] = await Promise.all([
      clock(net),
      read<Action>(net, "proposal_list?select=" + select + "&order=block_time.desc&limit=1000"),
    ]);
    const proposals = list.map((p) => describe(net, p, e)).filter((p) => p !== null);
    if (list.length && !proposals.length) return null;
    return { proposals, at: e.last_block_time * 1000, net };
  } catch {
    return null;
  }
}
export async function actionInfo(net: ChainNet, id: string, fresh = false) {
  if (!actionId.test(id)) return null;
  const [e, [raw]] = await Promise.all([clock(net, fresh), read<Action>(net, "proposal_list?proposal_id=eq." + id, fresh)]);
  if (!raw || raw.proposal_id !== id) return null;
  const row = describe(net, raw, e);
  return row ? { row, raw, asOf: e.last_block_time * 1000 } : null;
}
async function ballots(net: ChainNet, id: string) {
  const out: Ballot[] = [];
  for (let i = 0; i < 20; i++) {
    const a = await read<Ballot>(
      net,
      "proposal_votes?_proposal_id=" + id + "&order=block_time.desc,voter_id.asc&limit=1000&offset=" + 1000 * i,
    );
    out.push(...a);
    if (a.length < 1000) return out;
  }
  throw Error("Vote roll exceeds query limit");
}
export async function cardanoDetail(net: ChainNet, id: string) {
  if (!actionId.test(id)) return null;
  const [info, votes, totals] = await Promise.all([
    actionInfo(net, id),
    ballots(net, id).catch(() => null),
    read<Record<string, number | string>>(net, "proposal_voting_summary?_proposal_id=" + id)
      .then((a) => a[0] ?? null)
      .catch(() => null),
  ]);
  if (!info) return null;
  const bytes = await read<{ tx_hash: string; cbor: string }>(net, "tx_cbor?_tx_hashes=%7B" + info.row.hash + "%7D").catch(
    () => [],
  );
  const cbor = bytes.find((x) => x.tx_hash === info.row.hash)?.cbor ?? null;
  return { ...info, votes, totals, cbor, net };
}
export async function registeredDrep(net: ChainNet, id: string, hash: string) {
  const [r] = await read<{ drep_status: string; hex: string; has_script: boolean }>(
    net,
    "drep_info?_drep_ids=%7B" + id + "%7D",
    true,
  );
  return !!r && r.hex === hash && !r.has_script && r.drep_status === "registered";
}
