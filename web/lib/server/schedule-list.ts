import { stopLines } from "../stream-stop";
import "server-only";

import type { Network } from "../networks";
import { matchScheduleIds, type ScheduleLine } from "../schedule-list";
import { listPayments, type PaymentRow } from "./payments";
import type { ProjectRow } from "./accounts";
import { fundsSchedule, legacyScheduleIdOfTx, scheduleEnd, scheduleIdOfTx, schedulesOf, termsOfTx } from "./vesting";

// Parse the original funding transactions locally. Looking up an agreement by
// matching a recipient, amount and date can merge two separate releases.
export async function scheduleList(row: ProjectRow) {
  const asOf = Date.now();
  const [{ found, loaded, skipped }, payments] = await Promise.all([
    schedulesOf(row, asOf),
    listPayments(row.network as Network, row.slug),
  ]);
  const live = found.map((f) => f.view).sort((a, b) => a.start - b.start);
  const mine = payments.filter((p) => fundsSchedule(p) || p.kind === "stop");
  const confirmed = mine.filter((p) => p.state === "confirmed");
  const stops = confirmed.filter((p) => p.kind === "stop");
  const stoppedLines = stops.flatMap((p) => stopLines(p.detail).map((line) => ({ p, key: line.schedule })));
  const needAliases = stoppedLines.some(({ key }) => /^[0-9a-f]{16}$/.test(key));
  const funded = await Promise.all(
    confirmed
      .filter((p) => fundsSchedule(p))
      .map(async (p) => ({
        p,
        id: p.tx ? await scheduleIdOfTx(loaded, p.tx).catch(() => null) : null,
        legacyId: needAliases && p.tx ? await legacyScheduleIdOfTx(loaded, p.tx).catch(() => null) : null,
      })),
  );
  const byId = new Map(funded.flatMap((f) => (f.id ? [[f.id, f.p] as const] : [])));
  const resolve = matchScheduleIds(
    funded.flatMap((f) => (f.id ? [{ id: f.id, legacyId: f.legacyId }] : [])),
    live,
  );
  const stopped = stoppedLines.map(({ p, key }) => ({ p, id: resolve(key) || null }));
  const activeIds = new Set(live.map((s) => s.id));
  const stoppedIds = new Set(stopped.map((f) => f.id));
  const history = [...stopped, ...funded.filter((f) => !f.id || (!activeIds.has(f.id) && !stoppedIds.has(f.id)))].sort(
    (a, b) => b.p.number - a.p.number,
  );
  return { asOf, loaded, skipped, mine, live, byId, history, funded, stopped };
}

export async function exportScheduleLines(row: ProjectRow) {
  const { asOf, loaded, live, byId, history, funded, stopped, skipped } = await scheduleList(row);
  if (skipped) throw new Error("Some outputs are unavailable. The schedule export would be incomplete.");
  if (funded.some((f) => !f.id) || stopped.some((f) => !f.id || !byId.has(f.id))) {
    throw new Error("An agreement could not be matched to its funding output.");
  }
  const original = async (p: PaymentRow) => {
    const terms = p.tx && (await termsOfTx(loaded, p.tx));
    if (!terms) throw new Error("Could not read funded terms.");
    return terms;
  };
  const lines: ScheduleLine[] = await Promise.all(
    live.map(async (s) => {
      const p = byId.get(s.id);
      return {
        id: s.id,
        terms: p ? await original(p) : { ...s, recipientKey: s.recipient.key },
        live: s,
        status: s.state,
        fundingTx: p?.txHash,
      };
    }),
  );
  // Only the screen truncates history. Keep network reads sequential for large
  // accounts and never infer a full payout from an output disappearing.
  for (const { id, p } of history) {
    const made = id && byId.get(id);
    if (!made || !id) throw new Error("Could not identify the funding transaction.");
    const stop = p.kind === "stop";
    const end = await scheduleEnd(row, id);
    // Do not export a final transaction with a blank or unrelated history.
    if (end && (!end.events?.length || end.events.at(-1)?.tx !== end.tx)) {
      throw new Error("The closing transaction could not be reconciled with its release history.");
    }
    if (stop && (end?.how !== "stopped" || end.tx !== p.txHash)) throw new Error("Could not verify the stop transaction.");
    lines.push({
      id,
      terms: await original(made),
      fundingTx: made.txHash,
      status:
        end?.how === "stopped"
          ? "stopped"
          : end?.how === "claimed"
            ? "claimed"
            : end?.how === "home"
              ? "recovered"
              : "checking final payment",
      finalTx: end?.tx,
      finalOutput: end?.output,
      finalAt: end?.at,
      events: end?.events,
    });
  }
  return { asOf, lines };
}
