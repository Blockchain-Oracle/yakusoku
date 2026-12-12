"use server";
import { projectContext } from "@/lib/server/project";
import type { Network } from "@/lib/networks";
import { forumTopic } from "@/lib/governance-power";
import { governOf, governView, heldOf } from "@/lib/server/govern";
import { loadProject } from "@/lib/server/accounts";
import { listPayments } from "@/lib/server/payments";
import { connectForum, threadOf, checkForum, clearForum, sendReply } from "@/lib/server/forum";
export async function forumAction(
  n: Network,
  project: string,
  proposal: string,
  action: { kind: "connect" } | { kind: "check" | "clear"; id: string } | { kind: "post"; id: string; body: string },
) {
  try {
    const ctx = await projectContext(n, project);
    if (ctx.kind !== "open" || !ctx.viewer || ctx.view.mode !== "community") return { error: "Sign in with a holder wallet." };
    const { viewer: v, row } = ctx;
    const data = governOf(row);
    const topic = forumTopic(data.proposals?.[proposal]?.link ?? "");
    if (!topic || !data.token?.unit) throw Error("missing");
    const owner = JSON.stringify([v.userId, v.keyHash, n, project, proposal]);
    if (action.kind === "check") return { name: await checkForum(owner, topic, action.id) };
    if (action.kind === "clear") {
      clearForum(owner, topic, action.id);
      return { cleared: true };
    }
    const { loaded, view } = await loadProject(row, { fresh: true });
    const g = await governView(n, row, loaded, view, await listPayments(n, project));
    if (!g.proposals.some((p) => p.id === proposal) && !g.ended.some((p) => p.id === proposal)) throw Error("missing");
    if (
      !g.stakes.some((s) => s.owner === v.keyHash && BigInt(s.amount) > 0n) &&
      BigInt(await heldOf(n, v.address, data.token.unit)) <= 0n
    )
      return { error: "Hold or stake this project’s token before commenting." };
    const t = await threadOf(topic);
    if (t.closed) return { error: "The forum has closed this topic." };
    if (action.kind === "connect") return { device: await connectForum(owner, topic) };
    if (action.kind === "post") return { posted: await sendReply(owner, topic, action.id, action.body.trim()) };
    throw Error("invalid");
  } catch {
    return {
      error:
        action.kind === "post"
          ? "Posting could not be confirmed. Check the forum before trying again."
          : "Forum approval expired or the forum is unavailable. Open the discussion there or reconnect.",
    };
  }
}
