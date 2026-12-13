"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, X } from "lucide-react";
import { useRef, useState } from "react";
import { shortAddress } from "@/lib/address";
import { money, shortHash } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import type { Built } from "@/lib/server/chain-actions";
import { Art } from "./art";
import { Btn } from "./form";
import { useWallet } from "./wallet";

export type Review = {
  p: "review";
  network: Network;
  slug: string;
  address: string;
  title: string;
  built: Built;
  deposit?: { unit: string; q: string; account: string };
};

// Review the amounts returned by the builder. The exact same body goes to the wallet.
export function TransactionReview({
  review,
  network,
  slug,
  close,
  sign,
}: {
  review: Review;
  network: Network;
  slug: string;
  close: () => void;
  sign: () => Promise<void>;
}) {
  const { connected } = useWallet();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const { built, title, deposit, address } = review;
  const changed = connected?.address !== address || network !== review.network || slug !== review.slug;
  const { release, scheduleChange, rewards } = built;
  const moveTo = scheduleChange?.action === "move" ? scheduleChange.destination : null;
  const recovery=scheduleChange?.action==="recover";
  const change = built.ruleChange;
  const member = built.member;
  const membershipNotes = {
    join: "Your deposit goes to the membership fund. Your wallet also funds the ADA held with your membership certificate.",
    advance: "Your reward will be ready to redeem for ADA.",
    retire: "This ends your membership. Redeem your deposit to receive ADA.",
    redeem: "The membership fund will send the redeemed amount to your wallet.",
  };
  const fee = money("lovelace", built.fee).text;
  const confirm = async () => {
    if (lock.current || changed) return;
    lock.current = true;
    setBusy(true);
    await sign();
  };
  const art =
    release || scheduleChange
      ? "payroll"
      : built.seedDeposit
        ? "launch"
        : built.scriptDeposit
          ? "safe"
          : member
            ? "medal"
            : rewards
              ? "gift"
              : deposit
                ? "safe"
                : /vote|proposal/i.test(title)
                  ? "vote"
                  : "wallet";
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !lock.current) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content
          className="focus-box tx-review"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            e.currentTarget instanceof HTMLElement && e.currentTarget.focus();
          }}
        >
          <div className="focus-head">
            <div>
              <span className="network-tag">{NETWORK[review.network].label} · Review</span>
              <Dialog.Title>{release ? (release.action === "push" ? "Send unlocked funds" : "Claim unlocked funds") : title}</Dialog.Title>
            </div>
            <Art name={art} />
            <Dialog.Close aria-label="Close" className="grid size-9 shrink-0 place-items-center">
              <X size={17} />
            </Dialog.Close>
          </div>
          <div className="tx-facts">
            <Dialog.Description className="text-[14px] text-ink-2">
              {built.incoming ? "All available rewards go to the project account. You pay the network fee." : release
                ? "Check what leaves the schedule and where it goes. The amount is fixed for this transaction."
                : recovery ? "The entire unclaimed balance returns to the original account. Your wallet pays only the network fee. This ends the agreement." : moveTo
                  ? "Future claims will belong to this wallet. Check the full address before signing."
                  : change
                    ? change.stage === "apply"
                      ? "Apply the approved terms after public notice. The account may still need its wallet rules updated."
                      : "Update the wallet to match the approved terms. Existing payment records stay in place."
                    : built.seedDeposit
                      ? "This reserves the token identity. The deposit is returned to the project account when the token is minted."
                      : built.scriptDeposit
                        ? "Your wallet funds the ADA held with the published rules. It stays on chain so members can reuse the scripts."
                        : member
                          ? membershipNotes[member.kind]
                          : rewards
                            ? `One approval for ${rewards.length} ${rewards.length === 1 ? "reward" : "rewards"}. Each payment has its own receipt.`
                            : deposit
                              ? "Money added to this account follows its spending rules."
                              : "Check the details before you approve this transaction."}
            </Dialog.Description>
            {built.payouts?.map((x, i) => (
              <div key={x.address + i} className="tx-item"><span>To {shortAddress(x.address)}</span><strong>{money("lovelace", x.lovelace).text}</strong></div>
            ))}
            {built.incoming&&<>
              <div className="tx-item"><span>To</span><strong>{built.incoming.name}</strong></div>
              <div className="tx-item"><span>Amount</span><strong>{money("lovelace",built.incoming.amount).text}</strong></div>
              <div className="tx-details"><span>From reward account</span><code>{built.incoming.source}</code></div>
            </>}
            {release && (
              <>
                <div className="tx-item">
                  <span>Unlocked</span>
                  <strong>{money(release.unit, release.released).text}</strong>
                </div>
                {release.unit !== "lovelace" && BigInt(release.adaReleased) > 0n && (
                  <div className="tx-item">
                    <span>ADA with tokens</span>
                    <strong>{money("lovelace", release.adaReleased).text}</strong>
                  </div>
                )}
                <details className="tx-details">
                  <summary>Recipient · {shortAddress(release.destination)}</summary>
                  <code>{release.destination}</code>
                  {release.unit !== "lovelace" && (
                    <>
                      <span>Token identifier</span>
                      <code>{release.unit}</code>
                    </>
                  )}
                </details>
              </>
            )}
            {scheduleChange && <>
              <div className="tx-item"><span>{recovery?"Return to":"Account"}</span><strong>{scheduleChange.account}</strong></div>
              <div className="tx-item"><span>{recovery?"Unclaimed balance":"Still promised"}</span><strong>{money(scheduleChange.unit,scheduleChange.amount).text}</strong></div>
              {recovery&&scheduleChange.unit!=="lovelace"&&<div className="tx-item"><span>ADA with tokens</span><strong>{money("lovelace",scheduleChange.ada).text}</strong></div>}
              <div className="tx-details"><span>{recovery?"Account address":"New recipient"}</span><code>{scheduleChange.destination}</code></div>
            </>}
            {change && (
              <>
                <div className="tx-item">
                  <span>Account</span>
                  <strong>{change.account}</strong>
                </div>
                <div className="tx-item">
                  <span>Change</span>
                  <strong>{change.what}</strong>
                </div>
                {change.previousBuild && (
                  <p className="my-3 text-sm">
                    This also replaces a recipient rule from an earlier contract. Existing campaigns keep their original terms.
                  </p>
                )}
                {(change.removed.length > 0 || change.added.length > 0) && (
                  <details className="my-4 text-sm">
                    <summary className="cursor-pointer">
                      Rules · {change.removed.length} removed, {change.added.length} added
                    </summary>
                    {[...change.removed, ...change.added].map((hash) => (
                      <div key={hash} className="mt-2 break-all font-mono text-xs">
                        {change.removed.includes(hash) ? "Remove" : "Add"} · {hash}
                      </div>
                    ))}
                  </details>
                )}
                {change.registrationDelta && BigInt(change.registrationDelta) !== 0n && (
                  <div className="tx-item">
                    <span>{BigInt(change.registrationDelta) > 0n ? "Rule deposit" : "Rule refund"}</span>
                    <strong>{money("lovelace", change.registrationDelta).text}</strong>
                  </div>
                )}
              </>
            )}
            {built.seedDeposit && (
              <div className="tx-item">
                <span>Token deposit</span>
                <strong>{money("lovelace", built.seedDeposit).text}</strong>
              </div>
            )}
            {built.stakeReserve&&<div className="tx-item"><span>Additional ADA held with the stake</span><strong>{money("lovelace",built.stakeReserve).text}</strong></div>}
            {built.scriptDeposit && (
              <div className="tx-item">
                <span>Held with scripts</span>
                <strong>{money("lovelace", built.scriptDeposit).text}</strong>
              </div>
            )}
            {member && (
              <div className="tx-item">
                <span>
                  {member.title} · {member.kind === "join" ? "Deposit" : member.kind === "redeem" ? "Vault payout" : "Voucher"}
                </span>
                <strong>{money("lovelace", member.amount).text}</strong>
              </div>
            )}
            {member?.certificate && (
              <div className="tx-item">
                <span>Held with certificate</span>
                <strong>{money("lovelace", member.certificate).text}</strong>
              </div>
            )}
            {rewards?.map((r) => (
              <div key={r.name} className="tx-item">
                <span>{r.title}</span>
                <strong>{money(r.unit, r.paid).text}</strong>
              </div>
            ))}
            {deposit && (
              <div className="tx-item">
                <span>{deposit.account}</span>
                <strong>{money(deposit.unit, deposit.q).text}</strong>
              </div>
            )}
            <div className="tx-item">
              <span>Network fee</span>
              <strong>{fee}</strong>
            </div>
            {release?.streamTopUp && <>
              <div className="tx-item"><span>Wallet top-up for minimum ADA</span><strong>{money("lovelace",release.streamTopUp).text}</strong></div>
              <p className="my-3 text-sm">The signing wallet adds this to the recipient’s output to meet the network minimum.</p>
            </>}
            {release?.receivedAda !== undefined && (
              <div className="tx-item">
                <span>ADA after fee</span>
                <strong>{money("lovelace", release.receivedAda).text}</strong>
              </div>
            )}
            {member?.certificate && (
              <div className="tx-item">
                <span>Total from wallet</span>
                <strong>{money("lovelace", BigInt(member.amount) + BigInt(member.certificate) + BigInt(built.fee)).text}</strong>
              </div>
            )}
            {member?.kind === "redeem" && (
              <div className="tx-item">
                <span>Vault payout less fee</span>
                <strong>{money("lovelace", BigInt(member.amount) - BigInt(built.fee)).text}</strong>
              </div>
            )}
            {(built.seedDeposit || built.scriptDeposit || deposit?.unit === "lovelace") && (
              <div className="tx-item">
                <span>Total from wallet</span>
                <strong>
                  {money("lovelace", BigInt(built.seedDeposit ?? built.scriptDeposit ?? deposit?.q ?? "0") + BigInt(built.stakeReserve??"0")+BigInt(built.fee)).text}
                </strong>
              </div>
            )}
            <details className="tx-details">
              <summary>
                {rewards ? "Receiving wallet" : "Signing wallet"} · {shortAddress(address)}
              </summary>
              <code>{address}</code>
              <span>Transaction ID · {shortHash(built.txHash)}</span>
              <code>{built.txHash}</code>
            </details>
            {changed && <p role="alert">Your wallet or account changed. Close this review and start again.</p>}
          </div>
          <footer className="tx-buttons">
            <Btn variant="quiet" disabled={busy} onClick={close}>
              Cancel
            </Btn>
            <Btn busy={busy} disabled={changed} onClick={confirm}>
              Sign with {connected?.name ?? "wallet"} <ArrowRight size={16} />
            </Btn>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
