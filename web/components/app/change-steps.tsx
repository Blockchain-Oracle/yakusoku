"use client";

// A change with notice, step by step, read from the chain: the signers sign it, it waits its notice
// in public, then it is applied (by the overseers, when the account has them; by anyone otherwise),
// then the account's rules are swapped to the new ones (anyone), and it is in force. Each step says
// who acts and offers the button to whoever can.

import Link from "next/link";
import { draftApplyAction } from "@/lib/actions";
import { listWords, moment, moneyShort } from "@/lib/format";
import { Countdown } from "@/components/yk/countdown";
import type { Network } from "@/lib/networks";
import type { ChangeView } from "@/lib/server/changes";
import { cn } from "@/lib/utils";
import { ChainActionButton, TroubleNote, useDraftItem } from "./chain-action";
import { Btn } from "./form";
import { Left } from "./live-time";

const ORDER = ["collecting", "waiting", "apply", "swap", "in-force"] as const;

export function ChangeSteps({
  network,
  slug,
  change,
  you,
  overseer,
  compact,
}: {
  network: Network;
  slug: string;
  change: ChangeView;
  /** The signed-in key, if any. */
  you: string | null;
  /** Whether you are one of the account's overseers. */
  overseer: boolean;
  compact?: boolean;
}) {
  const at = ORDER.indexOf(change.s as (typeof ORDER)[number]);
  const rows: { key: (typeof ORDER)[number]; label: React.ReactNode; detail: React.ReactNode }[] = [
    {
      key: "collecting",
      label: (
        <>
          Signers sign{" "}
          <Link href={`/${network}/sign/${change.id}`} className="text-blue hover:underline">
            change {change.number}
          </Link>
        </>
      ),
      detail:
        change.s === "collecting" ? (
          <Link href={`/${network}/sign/${change.id}`} className="text-blue hover:underline">
            {change.signed} of {change.signers} signed · open to sign
          </Link>
        ) : (
          "Signed and on chain"
        ),
    },
    {
      key: "waiting",
      label: "Waits its notice, in public",
      detail:
        change.s === "waiting" && change.applyAfter ? (
          <span className="block space-y-2">
            {!compact && <Countdown to={new Date(change.applyAfter).toISOString()} label="Can apply in" size={3} />}
            <span className="block" suppressHydrationWarning>
              {compact && (
                <>
                  Can apply in <Left to={change.applyAfter} done="a moment" className="font-mono text-ink" /> ·{" "}
                </>
              )}
              Ready at {moment(change.applyAfter)}: the notice counts from the latest moment it could have landed, so it can run a little past the account&apos;s own.
            </span>
          </span>
        ) : change.s === "collecting" && change.applyAfter ? (
          <>Earliest {moment(change.applyAfter)}, if it is signed in time. The notice counts from the latest moment it could land.</>
        ) : at > 1 ? (
          "Notice over"
        ) : null,
    },
    {
      key: "apply",
      label: change.overseers.length ? `Applied by ${listWords(change.overseers, "or")}` : "Applied by any signer",
      detail:
        change.s === "apply" ? (
          <span className="block space-y-1.5">
            <ApplyNow network={network} slug={slug} change={change} you={you} overseer={overseer} />
            {you && (!change.needsOverseers || overseer) && <FeeLine fee={change.fees.apply} />}
          </span>
        ) : at > 2 ? (
          "Applied"
        ) : change.overseers.length ? (
          `${listWords(change.overseers, "and")} ${change.overseers.length === 1 ? "is" : "are"} told in the bell when it lands.`
        ) : null,
    },
    {
      key: "swap",
      label: "The account's rules swapped to the new ones",
      detail:
        change.s === "swap" ? (
          <span className="block space-y-1.5">
            <ChainActionButton network={network} slug={slug} action={{ kind: "change-swap" }} what={`Swap the rules for change ${change.number}`} sentLine="The new rules are in force.">
              Swap the rules
            </ChainActionButton>
            {you && <FeeLine fee={change.fees.swap} />}
          </span>
        ) : at > 3 ? (
          "Swapped"
        ) : null,
    },
    { key: "in-force", label: "In force", detail: change.s === "in-force" ? "The account runs the new rules." : null },
  ];

  if (change.s === "lost")
    return (
      <p className="text-pretty text-[13.5px] leading-5 text-refused-text">
        Change {change.number} can&apos;t apply: another change reached the chain first. Propose it again from what is in force now.
      </p>
    );

  return (
    <ol className={cn("space-y-3", compact && "space-y-2")} aria-label={`Change ${change.number}: ${change.what}`}>
      {rows.map((r, i) => {
        const state = i < at || change.s === "in-force" ? "done" : i === at ? "now" : "next";
        return (
          <li key={r.key} className="flex gap-3">
            <span
              aria-hidden
              className={cn(
                "mt-[5px] size-2.5 shrink-0 rounded-[2px]",
                state === "done" && "bg-kept",
                state === "now" && "bg-waiting ring-4 ring-waiting/25",
                state === "next" && "border-2 border-dot-empty",
              )}
            />
            <div className="min-w-0 flex-1 text-[13.5px] leading-5">
              <div className={state === "next" ? "text-ink-2" : "text-ink"}>
                {r.label}
                {state === "now" && <span className="sr-only"> (now)</span>}
              </div>
              {r.detail && (state !== "next" || r.key === "apply") && <div className="mt-1 text-ink-2">{r.detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** What the step costs whoever sends it: the last such fee here, the exact one in the wallet. */
function FeeLine({ fee }: { fee: string | null }) {
  return (
    <span className="block text-[12px] leading-[17px] text-ink-3">
      {fee ? `Your wallet pays its network fee, about ${moneyShort("lovelace", fee).text}; the exact fee shows before you sign.` : "Your wallet pays its network fee; it shows before you sign."}
    </span>
  );
}

function ApplyNow({ network, slug, change, you, overseer }: { network: Network; slug: string; change: ChangeView; you: string | null; overseer: boolean }) {
  const d = useDraftItem(network);
  if (!change.needsOverseers)
    return (
      <ChainActionButton network={network} slug={slug} action={{ kind: "change-apply" }} what={`Apply change ${change.number}`} sentLine="Applied.">
        Apply the change
      </ChainActionButton>
    );
  if (!overseer || !you) return <span>Waiting for {change.overseers.join(" or ")} to apply it.</span>;
  if (change.overseerThreshold <= 1)
    return (
      <ChainActionButton network={network} slug={slug} action={{ kind: "change-apply" }} what={`Apply change ${change.number} as an overseer`} sentLine="Applied.">
        Apply it as an overseer
      </ChainActionButton>
    );
  const others = change.overseerKeys.filter((k) => k !== you).slice(0, change.overseerThreshold - 1);
  return (
    <div className="space-y-2">
      <Btn busy={d.busy} onClick={() => d.draft("Connect your overseer wallet to apply it.", (payer) => draftApplyAction(network, slug, [you, ...others], payer))}>
        Draft the apply for the overseers
      </Btn>
      <TroubleNote trouble={d.trouble} />
    </div>
  );
}
