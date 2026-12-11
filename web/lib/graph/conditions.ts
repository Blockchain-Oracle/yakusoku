// The availability module (S02): every condition that can stop an action, with the copy a person
// reads and the fix they can take, copied from context/product-fidelity/capability-graph.yaml
// (`conditions:`). Pages never write their own refusal copy: they name a condition and fill its
// blanks. Fixes are typed so a page can act on them (fill a field, open the deposit, rebuild).

export type FixKind = "field" | "modal" | "place" | "action" | "help" | "link";
export type Fix = { kind: FixKind; target: string; copy: string };
export type Condition = { id: ConditionId; copy: string; fix: Fix | null };

const C = {
  "no-wallet": ["Connect a wallet to sign", "modal:connect", "Connect wallet"],
  "wrong-network": ["Your wallet is on {wallet_network}. This page is on {network}", "help:/docs/wallets#network", "Switch your wallet to {network}"],
  "not-a-signer": ["Only this account's signers can do this", null, null],
  "not-an-overseer": ["Only this account's overseers can do this", null, null],
  "not-picked": ["{names} were picked to sign this payment. The transaction names each of them, so only they can sign it", null, null],
  "already-signed": ["You signed this", null, null],
  paused: ["Paused by an overseer. Payments are stopped", "place:/{account}/people#overseers", "Ask an overseer to resume"],
  ended: ["This account ended on {end_date}. Anyone can return what is left", null, null],
  "payee-not-listed": ["{address} isn't a payee of this account", "modal:change?kind=payee-add", "Propose adding a payee"],
  "over-month-cap": ["Only {left} of the limit is left this period. It resets on {reset_date}", "field:amount=max", "Pay {left}"],
  "over-payee-total": ["{payee} has {left} left of their {total} total", "field:amount=max", "Pay {left}"],
  "over-balance": ["The account holds {balance}; this needs about {needed} with the fee", "modal:deposit", "Add money"],
  "asset-not-allowed": ["This account holds only {assets}", null, null],
  "below-min-ada": ["Cardano needs at least {min} ada in each payment that carries {stablecoin}", "field:ada=min", "Add {min} ada"],
  "fee-over-cap": ["The network fee {fee} is above this account's fee cap {cap}", "modal:change?kind=fee-cap", "Propose a higher cap"],
  "window-closed": ["The signing window closed on {date}", "action:rebuild", "Rebuild and sign again"],
  stale: ["Another transaction changed the account first", "action:rebuild", "Rebuild and sign again"],
  "needs-signatures": ["{have} of {need} signatures · waiting for {names}", null, null],
  "needs-co-signature": ["Waiting for an overseer's signature", null, null],
  "over-tier": ["Above {line} this period, this also needs {who}", "field:signers=overseers", "Add {who} to who signs"],
  "overseer-conflict": ["An overseer can't also be a signer or a payee", "field:overseer", "Choose someone independent"],
  "signer-is-payee": ["{name} signs and is paid. Everyone will see this", null, null],
  "not-enough-signers": ["{need} of the account's {of} signers must sign; {have} picked", "field:signers", "Pick {need}"],
  "spans-periods": ["Its signing window would cross into the next period", null, null],
  "collateral-missing": ["Your wallet needs a little ada set aside to run scripts", "help:/docs/wallets#collateral", "How to set collateral"],
  "wallet-too-low": ["Your wallet holds too little for this and its fee", "link:faucet", "Get test ada"],
  "provider-down": ["Can't reach the Cardano network right now. Nothing was sent", "action:retry", "Try again"],
  "catching-up": ["Catching up with the chain · {pct}%", null, null],
  "mainnet-beta": ["Mainnet beta, unaudited: use small amounts", null, null],
  "not-on-network": ["{place} isn't on {network} yet", "action:switch-network", "Open it on {other_network}"],
  "nothing-to-pay": ["Add who to pay and how much", null, null],
  closed: ["This account is closed", null, null],
} as const satisfies Record<string, readonly [string, string | null, string | null]>;

export type ConditionId = keyof typeof C;

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));

/** A condition with its blanks filled. */
export function condition(id: ConditionId, vars: Record<string, string | number> = {}): Condition {
  const [copy, fix, fixCopy] = C[id];
  if (!fix || !fixCopy) return { id, copy: fill(copy, vars), fix: null };
  const i = fix.indexOf(":");
  return { id, copy: fill(copy, vars), fix: { kind: fix.slice(0, i) as FixKind, target: fill(fix.slice(i + 1), vars), copy: fill(fixCopy, vars) } };
}

/** The rule labels the account's scripts (and their off-chain mirror) refuse with, as conditions. */
export const LABEL_CONDITION: Record<string, ConditionId> = {
  "over the period's cap": "over-month-cap",
  "not a payee": "payee-not-listed",
  "over a payee's total": "over-payee-total",
  "not enough": "over-balance",
  "the account is paused": "paused",
  "after the end date": "ended",
  "needs a higher approval tier": "over-tier",
  "fee over the cap": "fee-over-cap",
  "asset not allowed": "asset-not-allowed",
  "not enough signers": "not-enough-signers",
  "one period per payment": "spans-periods",
  "nothing to pay": "nothing-to-pay",
  "wallet too low": "wallet-too-low",
  closed: "closed",
};

/** Fixes a page can't act on yet (the change flow arrives in S05) are shown as words, not buttons. */
export const actionable = (f: Fix | null) => !!f && !(f.kind === "modal" && f.target.startsWith("change"));
