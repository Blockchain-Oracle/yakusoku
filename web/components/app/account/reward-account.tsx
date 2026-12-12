import { Suspense } from "react";
import type { ProjectRow } from "@/lib/server/accounts";
import { incoming } from "@/lib/server/reward-account";
import { money, shortHash } from "@/lib/format";
import { explorerAddress, type Network } from "@/lib/networks";
import { ChainActionButton } from "../chain-action";
import { CopyButton } from "../copy-text";
export function RewardAccount({ row }: { row: ProjectRow }) {
  return (
    <Suspense fallback={<p className="mt-4 text-sm text-ink-2">Checking incoming rewards…</p>}>
      <Balance row={row} />
    </Suspense>
  );
}
async function Balance({ row }: { row: ProjectRow }) {
  const state = await incoming(row).catch(() => null);
  const network = row.network as Network;
  const href = state && explorerAddress(network, state.source);
  return (
    <details className="mt-4 border-t border-hairline pt-4 text-sm">
      <summary className="cursor-pointer">
        Rewards and treasury payouts · {state ? money("lovelace", state.amount).text : "Unavailable"}
      </summary>
      {state ? (
        <div className="mt-3 grid gap-3 text-ink-2">
          <p>
            {BigInt(state.amount) > 0n
              ? "Anyone can move the full amount into " + row.name + ". The wallet that signs pays the fee."
              : "Nothing to move yet. Staking rewards and Cardano treasury payouts arrive here first."}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {href ? (
              <a className="text-blue" rel="noreferrer" target="_blank" href={href}>
                Reward account ↗
              </a>
            ) : (
              "Reward account"
            )}{" "}
            <code>{shortHash(state.source)}</code>
            <CopyButton text={state.source} what="reward address" />
          </div>
          {state.delegation && (
            <p className="break-all">
              Voting delegation · {state.delegation === "drep_always_abstain" ? "Always abstain" : state.delegation}
            </p>
          )}
          {state.pool && <p>Stake pool · {shortHash(state.pool)}</p>}
          {BigInt(state.amount) > 0n && (
            <ChainActionButton
              network={network}
              slug={row.slug}
              action={{ kind: "reward-deposit", amount: state.amount }}
              what={"Move " + money("lovelace", state.amount).text + " to " + row.name}
            >
              Move into account
            </ChainActionButton>
          )}
        </div>
      ) : (
        <p className="mt-2">Couldn’t read the reward account. Refresh to check again.</p>
      )}
    </details>
  );
}
