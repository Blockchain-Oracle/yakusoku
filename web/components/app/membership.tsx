"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ChevronRight, TicketCheck } from "lucide-react";
import { draftMembershipAction } from "@/lib/actions";
import { money, memberInterval, moment, parseAmount, shortHash } from "@/lib/format";
import type { Network } from "@/lib/networks";
import type { membershipView, Issue, MemberDraft } from "@/lib/server/memberships";
import type { AccountView } from "@/lib/server/accounts";
import { Art } from "./art";
import { Left } from "./live-time";
import { CopyText } from "./copy-text";
import { ChainActionButton, defaultSigners, SignersPick, TroubleNote, useDraftItem } from "./chain-action";
import { SignInButton } from "./ctas";

type Pass = Awaited<ReturnType<typeof membershipView>>;
type Base = { network: Network; slug: string };
const ada = (q: bigint | string | number) => money("lovelace", q).text;

const status = {
  join: "Membership started",
  advance: "Reward collected",
  retire: "Deposit requested",
  redeem: "Reward fund paid your wallet",
};

export function IssueMembership({
  network,
  slug,
  me,
  members,
  threshold,
  pass,
  noticeMs,
}: Base & Pick<AccountView, "members" | "threshold" | "noticeMs"> & { me: string; pass: Pass | null }) {
  const { draft, busy, trouble } = useDraftItem(network);
  const [signers, setSigners] = useState(() => defaultSigners(members, threshold, me));
  const [terms, change] = useState<Issue>({
    title: "",
    principal: "",
    reward: "",
    steps: 3,
    intervalMinutes: network === "devnet" ? 1 : 43200,
  });
  const [unit, setUnit] = useState(network === "devnet" ? 1 : 1440);
  const [budget, setBudget] = useState("");
  const stage = pass?.stage ?? "open";
  const sum = pass
    ? pass.terms.amounts.reduce((v, n) => v + BigInt(n), 0n)
    : BigInt(Number.isSafeInteger(terms.steps) && terms.steps <= 255 ? terms.steps : 0) * (parseAmount(terms.reward, 6) ?? 0n);
  const minimum = sum + BigInt(pass?.terms.reserve ?? 5000000);
  const submit = (input: MemberDraft) => draft("Connect an account signer.", (payer) => draftMembershipAction(network, slug, input, payer));
  if (stage === "store" && pass)
    return (
      <section className="ledger-box">
        <h2>Publish the membership rules</h2>
        <p>Your wallet pays for the reference scripts. Members reuse them when they collect rewards.</p>
        <ChainActionButton
          network={network}
          slug={slug}
          action={{ kind: "member", step: "store", id: pass.id }}
          what="Publish membership rules"
          className="mt-5"
        >
          Review publishing
        </ChainActionButton>
      </section>
    );
  if (stage === "live") return null;
  const title =
    stage === "open"
      ? "Membership terms"
      : stage === "allow"
        ? "Approve the reward fund"
        : stage === "register"
          ? "Register the membership"
          : "Add reward funds";
  return (
    <form
      className="ledger-box campaign-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pass) return void submit({ stage: "open", terms, signers });
        if (stage === "fund") return void submit({ stage, id: pass.id, signers, budget });
        if (stage === "register" || stage === "allow") void submit({ stage, id: pass.id, signers });
      }}
    >
      <h2>{title}</h2>
      {!pass && (
        <>
          <label>
            Season or tier name
            <input value={terms.title} onChange={(e) => change({ ...terms, title: e.target.value })} maxLength={64} required />
          </label>
          <label>
            Refundable deposit · ADA
            <input inputMode="decimal" required value={terms.principal} onChange={(e) => change({ ...terms, principal: e.target.value })} />
          </label>
          <label>
            Reward per period · ADA
            <input inputMode="decimal" required value={terms.reward} onChange={(e) => change({ ...terms, reward: e.target.value })} />
          </label>
          <div className="member-inputs">
            <label>
              Reward periods
              <input
                type="number"
                min={1}
                max={255}
                required
                value={terms.steps || ""}
                onChange={(e) => change({ ...terms, steps: Number(e.target.value) })}
              />
            </label>
            <label>
              Every
              <input
                type="number"
                min={1}
                required
                value={terms.intervalMinutes / unit || ""}
                onChange={(e) => change({ ...terms, intervalMinutes: Number(e.target.value) * unit })}
              />
            </label>
            <label>
              Time unit
              <select
                value={unit}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  change({ ...terms, intervalMinutes: (terms.intervalMinutes / unit) * next });
                  setUnit(next);
                }}
              >
                <option value="1">Minutes</option>
                <option value="60">Hours</option>
                <option value="1440">Days</option>
              </select>
            </label>
          </div>
          <small>
            {memberInterval(terms.steps * terms.intervalMinutes)} total · {ada(sum)} in rewards per member. Registration and funding follow
            account approval.
          </small>
        </>
      )}
      {stage === "register" && <p>The registry links this issuer’s policy to the rules for collecting and redeeming rewards.</p>}
      {stage === "allow" && (
        <p>
          The account only pays approved addresses. The team must approve the reward fund before it can receive payments.
          {noticeMs > 0 ? " Notice lasts " + memberInterval(noticeMs / 60_000) + " from the close of signing." : ""} Apply the change before
          funding.
        </p>
      )}
      {stage === "allow" && pass && (
        <div className="tx-item">
          Reward fund address <CopyText label={shortHash(pass.vaultAddress)} text={pass.vaultAddress} />
        </div>
      )}
      {stage === "fund" && (
        <label>
          Reward budget · ADA
          <input inputMode="decimal" required value={budget} onChange={(e) => setBudget(e.target.value)} />
          <small>
            At least {ada(minimum)} including the reserve and one full reward schedule. Set aside enough for every planned member.
          </small>
        </label>
      )}
      <SignersPick members={members} threshold={threshold} you={me} value={signers} onChange={setSigners} />
      <button disabled={busy || signers.length < threshold} className="pill primary disabled:opacity-50">
        {busy ? "Preparing…" : threshold === 1 ? "Review transaction" : "Review with signers"} <ArrowRight size={16} />
      </button>
      <TroubleNote trouble={trouble} />
    </form>
  );
}

export function MemberWallet({ network, slug, pass, signedIn }: Base & { pass: Pass; signedIn: boolean }) {
  const { id, certificates, coupons, terms, vaults, receipts } = pass;
  const [vaultId, setVault] = useState("");
  const vault = vaults.find((v) => v.id === vaultId) ?? vaults[0];
  const balance = coupons.reduce((sum, c) => sum + BigInt(c.amount), 0n);
  const enough = vault && BigInt(vault.available) >= balance;
  if (pass.stage !== "live")
    return (
      <section className="ledger-box">
        <h2>Enrollment hasn’t opened</h2>
        <p>
          {pass.stage === "allow"
            ? "The issuer needs approval to fund this season. Check back after the account’s notice period."
            : pass.stage === "fund"
              ? "The membership is registered. Enrollment opens when the issuer funds this season."
              : "The issuer needs to publish and register the rules, then fund this season."}
        </p>
      </section>
    );
  return (
    <div className="inbox-stack">
      {vaults.length > 1 && (
        <label className="ledger-box campaign-form">
          Reward fund
          <select value={vault?.id} onChange={(e) => setVault(e.target.value)}>
            {vaults.map((v) => (
              <option key={v.id} value={v.id}>
                {shortHash(v.id)} · {ada(v.balance)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!signedIn ? (
        <section className="ledger-box">
          <h2>Check your membership</h2>
          <p>Sign in with your receiving wallet to join or resume a membership.</p>
          <SignInButton className="mt-4" />
        </section>
      ) : (
        !certificates.length &&
        !coupons.length &&
        vault && (
          <section className="ledger-box">
            <h2>{receipts.length ? "Your membership history" : "Join this season"}</h2>
            <p>
              {terms.amounts.length === 1 ? "One reward after" : terms.amounts.length + " rewards, one every"}{" "}
              {memberInterval(terms.interval / 60000)}. Collect each reward, then request your deposit and redeem it for ADA.
            </p>
            <p>Redemption depends on the funds available. Each transaction has a network fee.</p>
            <ChainActionButton
              network={network}
              slug={slug}
              action={{ kind: "member", step: { kind: "join", vault: vault.ref }, id }}
              what="Join membership"
              sentLine="Membership started."
              className="mt-5"
            >
              {receipts.length ? "Join again" : "Review deposit"} · {ada(terms.principal)}
            </ChainActionButton>
          </section>
        )
      )}
      {certificates.map((c) => (
        <section className="ledger-box" key={c.ref}>
          <div className="reward-line">
            <h2>{c.mature ? "Deposit ready to request" : "Your membership"}</h2>
            <small>
              {c.step} of {terms.amounts.length} collected
            </small>
          </div>
          <progress className="member-progress" value={c.step} max={terms.amounts.length} />
          <p>
            {c.mature
              ? "Request your deposit, then redeem it for ADA."
              : c.ready
                ? "Your next reward is available."
                : "Next reward on " + moment(c.due)}
          </p>
          {!c.ready && <Left to={c.due} prefix="Available in " />}
          {c.ready && (
            <ChainActionButton
              network={network}
              slug={slug}
              action={{ kind: "member", id, step: { kind: c.mature ? "retire" : "advance", certificate: c.ref } }}
              what={c.mature ? "Request deposit back" : "Collect reward"}
              sentLine="Ready to redeem for ADA."
              className="mt-5"
            >
              {c.mature ? "Request deposit" : "Collect reward"} · {ada(c.amount)}
            </ChainActionButton>
          )}
        </section>
      ))}
      {!!coupons.length && vault && (
        <section className="ledger-box">
          <div className="reward-line">
            <h2>Ready to redeem</h2>
            <TicketCheck size={21} />
          </div>
          <div className="claim-total">{ada(balance)}</div>
          <p>
            {enough
              ? "Redeem the balance in your wallet to receive ADA."
              : "The season needs more funds. Your balance stays in your wallet."}
          </p>
          <ChainActionButton
            network={network}
            slug={slug}
            action={{ kind: "member", id, step: { kind: "redeem", vault: vault.ref, coupons: coupons.map((c) => c.ref) } }}
            what="Redeem balance for ADA"
            disabled={!enough}
            sentLine="Redemption confirmed."
            className="mt-5"
          >
            Review redemption
          </ChainActionButton>
        </section>
      )}
      {receipts.length > 0 && (
        <section className="ledger-box">
          <h2>Membership activity</h2>
          {receipts.map((r) => (
            <div key={r.hash} id={"receipt-" + r.hash} className="money-line scroll-mt-28">
              <Art name={r.kind === "redeem" ? "coin1" : "medal"} className="size-10" />
              <span className="flex-1">
                {status[r.kind]}
                <small>
                  {moment(r.at)} · <CopyText text={r.hash} label={shortHash(r.hash)} />
                </small>
              </span>
              <strong>{ada(r.amount)}</strong>
            </div>
          ))}
          <Link className="fund-link" href={"/" + network + "/explore/wallet"}>
            My wallet <ChevronRight size={16} />
          </Link>
        </section>
      )}
    </div>
  );
}
