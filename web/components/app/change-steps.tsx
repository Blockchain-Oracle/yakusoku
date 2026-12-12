"use client";

// A change with notice, step by step, read from the chain: the signers sign it, it waits its notice
// in public, then it is applied (by the overseers, when the account has them; by anyone otherwise),
// then the account's rules are swapped to the new ones (anyone), and it is in force. Each step says
// who acts and offers the button to whoever can.

import Link from "next/link";
import { draftApplyAction } from "@/lib/actions";
import { listWords, moment, moneyShort } from "@/lib/format";
import { Check } from "lucide-react";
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
          Approve{" "}
          <Link href={`/${network}/sign/${change.id}`} className="text-blue hover:underline">
            {change.purpose?.kind==="signers"?"new signing authority":"proposed rules"}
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
      label: "Public notice",
      detail:
        change.s === "waiting" && change.applyAfter ? (
          <span className="block space-y-2">
            <span className="block" suppressHydrationWarning>Ready {moment(change.applyAfter)}</span>
            <Left repeat to={change.applyAfter} done="Waiting for the next block…" prefix="Time left · " className="inline-block rounded-lg bg-paper px-3 py-1.5 text-ink tabular-nums" />
          </span>
        ) : change.s === "collecting" && change.applyAfter ? (
          <>Earliest {moment(change.applyAfter)}, if it is signed in time. The notice counts from the latest moment it could land.</>
        ) : at > 1 ? (
          "Notice over"
        ) : null,
    },
    {
      key: "apply",
      label: change.overseers.length ? `Applied by ${listWords(change.overseers, "or")}` : "Apply the change",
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
      label: "Update the account rules",
      detail:
        change.s === "swap" ? (
          <span className="block space-y-1.5">
            {change.publish?<><span className="block">Publish the new deposit rule to keep the update within the transaction size limit. Your wallet supplies the ADA held with that script. Update the rules after it confirms.</span>
             <ChainActionButton network={network} slug={slug} action={{kind:"change-swap",publish:true}} what={`Publish deposit rule for change ${change.number}`} sentLine="Deposit rule published. Update the rules to finish.">Publish deposit rule</ChainActionButton>
            </>:<><ChainActionButton network={network} slug={slug} action={{ kind: "change-swap" }} what={`Update rules for change ${change.number}`} sentLine="The new rules are in force.">
              Update rules
            </ChainActionButton>
            {you && <FeeLine fee={change.fees.swap} />}</>}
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
      {rows.filter(r=>r.key!=="swap" || change.purpose?.kind!=="signers").map((r, i) => {
        const state = i < at || change.s === "in-force" ? "done" : i === at ? "now" : "next";
        return (
          <li key={r.key} aria-current={state==="now"?"step":undefined} className="relative flex gap-3">
            <span
              aria-hidden
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums",
                state === "done" && "bg-ink text-paper",
                state === "now" && "bg-orange-500 text-white",
                state === "next" && "border border-hairline text-ink-2",
              )}
            >{state==="done"?<Check size={14}/>:i+1}</span>
            <div className="min-w-0 flex-1 pt-0.5 text-sm leading-5">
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
      <ChainActionButton network={network} slug={slug} action={{ kind: "change-apply" }} what={change.purpose?.kind==="signers"?"Apply the new signing authority":"Apply the approved rules"} sentLine="Applied.">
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
