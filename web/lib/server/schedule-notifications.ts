// The operation worker can retry after an interrupted confirmation. One wallet
// gets one bell item per transaction, even when it also reviews the account.
import "server-only";
import { decodeAddress, shortAddress } from "../address";
import type { Network } from "../networks";
import { loadProject, projectRow } from "./accounts";
import { notify } from "./notifications";
import type { ScheduleChange, ScheduleEffect } from "./vesting";

export async function notifyScheduleOperation(network: Network, project: string, hash: string, effect: ScheduleChange | ScheduleEffect) {
  const row = await projectRow(network, project);
  const account = row?.name ?? project;
  const view = row && (await loadProject(row).catch(() => null))?.view;
  const titles = new Map<string, string>();
  const general =
    effect.action === "move"
      ? "Continuous pay moved to another wallet"
      : effect.action === "recover"
        ? "Unclaimed funds returned to the account"
        : effect.action === "push"
          ? "A payment was sent to its recipient"
          : "A scheduled payment was claimed";
  if (view) {
    for (const { key } of view.members) titles.set(key, general);
    if (effect.action === "recover") for (const { key } of view.overseers) titles.set(key, general);
  }
  if (effect.area === "schedule") {
    titles.set(effect.recipient, effect.action === "push" ? "A scheduled payment reached your wallet" : "Your claim was confirmed");
  } else if (effect.action === "recover") {
    if (effect.previousRecipient) titles.set(effect.previousRecipient, "Your unclaimed balance returned to the account");
  } else {
    if (effect.previousRecipient) titles.set(effect.previousRecipient, "Continuous pay moved to " + shortAddress(effect.destination));
    const next = decodeAddress(effect.destination);
    if (next?.keyPayment) titles.set(next.paymentHash, "This wallet now receives continuous pay");
  }
  for (const [recipientKey, title] of titles) {
    await notify({
      network,
      project,
      recipientKey,
      title,
      body: account,
      kind: "schedule-" + effect.action,
      item: network + "/" + hash,
      href: "/" + network + "/" + project + "/vesting/" + effect.schedule,
    });
  }
}
