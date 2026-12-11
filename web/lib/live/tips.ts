// Where each network's follower stands: read from the database only, never from the chain, so a page
// render or a stream connect costs no provider call.

import { getDb } from "../db";
import { chainCursor } from "../db/schema";
import { getConfig, type NetworkName } from "../server/config";
import { followerStates } from "../follower";

export type NetworkTip = {
  network: NetworkName;
  enabled: boolean;
  reason: string | null;
  height: number | null;
  hash: string | null;
  time: number | null;
  chainTip: number | null;
  behind: number | null;
  status: string; // off | starting | standby | catching_up | live | degraded
  error: string | null;
};

export async function readTips(): Promise<NetworkTip[]> {
  const cfg = getConfig();
  const { db } = await getDb();
  const rows = await db.select().from(chainCursor);
  const states = followerStates();
  return (["preprod", "mainnet"] as const).map((name) => {
    const n = cfg.networks[name];
    if (!n.enabled) {
      return { network: name, enabled: false, reason: n.reason, height: null, hash: null, time: null, chainTip: null, behind: null, status: "off", error: null };
    }
    const r = rows.find((x) => x.network === name);
    const s = states.get(name);
    return {
      network: name,
      enabled: true,
      reason: null,
      height: r?.height ?? null,
      hash: r?.hash ?? null,
      time: r?.time ?? null,
      chainTip: r?.chainTip ?? null,
      behind: r && r.chainTip != null ? Math.max(0, r.chainTip - r.height) : null,
      // The live state in this process wins; the row is what the last leader wrote.
      status: s?.status === "standby" ? "standby" : (r?.status ?? s?.status ?? "starting"),
      error: s?.lastError ?? r?.lastError ?? null,
    };
  });
}
