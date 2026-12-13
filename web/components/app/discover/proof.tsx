import {WalletCheck} from "./wallet-check";
import {publicSearch,movementSummary,transferLines} from "@/lib/server/explorer";
import {directory} from "@/lib/server/discovery";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Search } from "lucide-react";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { payments, operations } from "@/lib/db/schema";
import { CheckEvidence } from "../pay/payment-evidence";
import { evidenceOfMetadata, evidenceOfTx } from "@/lib/payment-evidence";
import { offchainServer } from "@/lib/server/offchain";
import { deploymentContext } from "@/lib/server/public-activity";
import { readLedgerActivity } from "@/lib/server/ledger-activity";
import { getChain } from "@/lib/server/chain";
import { NETWORK, explorerTx, type Network } from "@/lib/networks";
import { parseReceiptReference, receiptInputLimit } from "@/lib/receipt-links";
import { proofPath } from "@/lib/wallet-report";
import { getConfig } from "@/lib/server/config";
import { adaPrice } from "@/lib/server/prices";
import { clean, exactMoment, quantity, usd } from "@/lib/format";
import { CopyButton } from "../copy-text";
import { Art } from "../art";
import type { ClaimEffect } from "@/lib/server/campaigns";

export function CheckReceipt({ network, input = "" }: { network: Network; input?: string }) {
  const path = "/" + network + "/explore/proof";
  return (
    <section className="proof-search">
      <Art name="proof" />
      <div>
        <small>{NETWORK[network].label} · Public record</small>
        <h1>Explorer</h1><p>Check any account, payment or token yourself, without a wallet.</p>

        <form action={path} role="search" key={input}>
          <Search size={18} />
          <input
            name="receipt"
            defaultValue={input}
            aria-label="Transaction ID or receipt"
            placeholder="Account, address, token, proposal or transaction ID"
            required
            autoCapitalize="none"
            spellCheck={false}
            maxLength={receiptInputLimit}
          />
          <button className="connect-wallet">Search</button>
        </form>
        <WalletCheck network={network} key={network}/>
      </div>
    </section>
  );
}
async function inspect(network: Network, hash: string) {
  try {
    const { provider } = await getChain(network);
    const receipt = await readLedgerActivity(provider, network, hash);
    if (!receipt?.valid) return receipt;
    const metadata = await provider.get(`txs/${hash}/metadata`).catch(() => null);
    return { ...receipt, metadata };
  } catch {
    return null;
  }
}
// Token names are local annotations from a confirmed issuance. Always keep
// the exact units and policy ID readable, even if the project index is offline.
async function issuedAssets(network: Network, units: string[]) {
  const assets = new Map<string,{ticker:string; decimals:number; hash:string}>();
  if (!units.length) return assets;
  const {db}=await getDb();
  const rows=await db.select({detail:payments.detail,hash:payments.txHash})
    .from(payments).where(and(eq(payments.network,network),eq(payments.kind,"launch"),eq(payments.state,"confirmed"),
      inArray(sql<string>`${payments.detail} -> 'issuance' ->> 'unit'`, units)));
  for(const row of rows){
    const {ticker,issuance}=row.detail as {ticker?:string; issuance?:{unit:string;decimals:number}};
    if(!issuance || typeof ticker!=="string" || !Number.isInteger(issuance.decimals) || issuance.decimals<0 || issuance.decimals>18) continue;
    assets.set(issuance.unit,{ticker:clean(ticker), decimals:issuance.decimals,hash:row.hash});
  }
  return assets;
}
export async function Receipt({ network, input }: { network: Network; input: string }) {
  const path = "/" + network + "/explore/proof";
  // The request host only compares a pasted link to this site. It is never
  // used to issue a link or select a provider.
  const origin = getConfig().publicUrl ?? "https://" + ((await headers()).get("host") ?? "");
  const match = parseReceiptReference(network, input, origin);
  const heading = (
    <>
      <Link className="back-link mb-5" href={path}>
        <ArrowLeft size={16} />
        Public proof
      </Link>
      <CheckReceipt network={network} input={input.slice(0, receiptInputLimit)} />
    </>
  );
  const problem = (title: string, text: string) => (
    <main className="product-page">
      {heading}
      <section className="ledger-box" role="alert">
        <h2>{title}</h2>
        <p>{text}</p>
      </section>
    </main>
  );
  if((!match.ok&&match.reason!=="network")||/^[a-f0-9]{64}$/i.test(input)){
    const hits=await publicSearch(network,input);
    const found=match.ok?hits.filter(h=>h.href.includes("/govern/")):hits;
    if(found.length)return <main className="product-page">{heading}<section className="ledger-box">
      <h2>{found.length} result{found.length===1?"":"s"}</h2>
      {found.slice(0,60).map(h=><Link className="browse-account" href={h.href} key={h.href}><span>{h.label}<small className="block">{h.detail}</small></span><ArrowUpRight size={16}/></Link>)}
      {found.length>60&&<p>Showing the first 60. Refine your search to narrow the results.</p>}
    </section></main>;
  }
  if (!match.ok) {
    if (match.reason === "network")
      return problem("This receipt belongs to another network", "Switch to " + NETWORK[match.network].label + " to verify this link.");
    return problem(
      "No matching public records",
      "Search for an account, token, policy, proposal or address. You can also paste a receipt link or transaction ID with an optional #output.",
    );
  }
  const { hash, index } = match;
  // A URL copied after lookup should open the same output directly. Build our
  // own path from the validated values instead of nesting a pasted URL in it.
  if (input !== (index === null ? hash : hash + "#" + index)) redirect(proofPath(network, hash, index ?? undefined));
  const result = await inspect(network, hash);
  if (!result)
    return problem(
      "We couldn’t verify this transaction",
      "Check the network and ID. The transaction may still be confirming or the provider may be unavailable. Keep the receipt and check again before paying.",
    );
  if (!result.valid)
    return result.valid === false
      ? problem("The transaction failed", "The script did not pass. This transaction cannot prove a payout.")
      : problem("Validation status unavailable", "The network has a record of this transaction. Its script result could not be verified.");
  const { tx, outputs } = result;
  const deployment = deploymentContext(network, result);
  const visible = outputs.filter((o) => index === null || index === o.output_index);
  if (!visible.length)
    return problem(
      "Output not found",
      "The transaction exists, but has no output #" + index + ". Remove the output number to inspect all destinations.",
    );
  const units=[...new Set(visible.flatMap(o=>o.amount.map(a=>a.unit)).filter(u=>u!=="lovelace"))];
  const assets=await issuedAssets(network,units).catch(()=>null);
  const tokenAmount=(a:{unit:string;quantity:string})=>{
    const asset=assets?.get(a.unit);
    return asset ? quantity(a.quantity,asset.decimals)+" "+asset.ticker : null;
  };
  const context = await (async () => {
    const { db } = await getDb();
    const [[payment], [op]] = await Promise.all([
      db
        .select({ slug: payments.project, id: payments.id,payouts:payments.payouts, tx: payments.tx })
        .from(payments)
        .where(and(eq(payments.network, network), eq(payments.txHash, hash), eq(payments.state, "confirmed"))),
      db
        .select({ slug: operations.project, kind: operations.kind, effect: operations.effect })
        .from(operations)
        .where(and(eq(operations.network, network), eq(operations.hash, hash), eq(operations.state, "confirmed"))),
    ]);
    return { payment, op };
  })().catch(() => null);
  let evidence = evidenceOfMetadata(result.metadata);
  const signed = context?.payment?.tx;
  if (!evidence && signed && !Array.isArray(result.metadata)) {
    try {
      if ((await offchainServer()).resolveTxHash(signed) === hash) evidence = evidenceOfTx(signed);
    } catch {
      // Optional evidence must not prevent viewing a verified transfer.
    }
  }
  const op = context?.op;
  const claims = op?.kind === "campaign-claim" ? (op.effect as ClaimEffect) : null;
  const release = op?.kind === "schedule" ? op.effect as import("@/lib/server/vesting").ScheduleEffect | import("@/lib/server/vesting").ScheduleChange | null : null;
  const flow=await (async()=>{
   if(deployment?.flow || !context?.payment || index !== null) return null;
   const lines=transferLines(context.payment.payouts);
   if(!lines.length)return null;
   const describe=await movementSummary(network,(await directory(network)).rows,lines.map(x=>x.unit));
   return describe(context.payment.slug,lines);
  })().catch(()=>null);
  const deploymentUsd = deployment?.flow && index === null
    ? usd("lovelace", deployment.flow.lovelace, (await adaPrice(network).catch(() => null))?.adaUsd ?? null)
    : null;
  const outside = explorerTx(network, hash, index ?? undefined);
  const ada = (q: string) => quantity(q, 6) + " " + NETWORK[network].ada;
  return (
    <main className="product-page proof-detail">
      <Link className="back-link mb-5" href={path}>
        <ArrowLeft size={16} /> Public proof
      </Link>
      <section className="ledger-box receipt-paper">
        <div className="receipt-banner">
          <div>
            <small>Cardano · {NETWORK[network].label}</small>
            <h1>{index === null ? "Transaction receipt" : "Receipt for output #" + index}</h1>
            {index !== null && (
              <strong>
                {visible[0].amount
                  .map((a) => (a.unit === "lovelace" ? ada(a.quantity) : tokenAmount(a) ?? quantity(a.quantity, 0) + " token base units"))
                  .join(" + ")}
              </strong>
            )}
          </div>
          <Art name="proof" />
        </div>
        <div className="browse-line">
          <h2>
            <CheckCircle2 size={22} /> Confirmed on {NETWORK[network].label}
          </h2>
          <CopyButton text={hash} what="transaction ID" label="Copy ID" />
        </div>
        <code>{hash}</code>
        {network!=="devnet"&&<a href={"https://"+(network==="preprod"?"preprod.":"")+"cardanoscan.io/transaction/"+hash} target="_blank" rel="noreferrer">Cardanoscan ↗</a>}
        <div className="browse-line">
          <span>
            {tx.block_height != null ? "Block " + tx.block_height : "Slot " + tx.slot} · Network fee {ada(String(tx.fees))}
          </span>
          {outside && (
            <a href={outside} rel="noreferrer" target="_blank">
              {network==="devnet"?"Devnet transaction":"Cexplorer"} <ArrowUpRight size={15} />
            </a>
          )}
        </div>
        {flow&&<div className="receipt-summary"><small>Project transfer · excluding fee</small><strong>{flow.amount} {flow.usd&&<span>{flow.usd} now{network!=="mainnet"?" · test estimate":""}</span>}</strong>
          <p>{flow.from} → {flow.to}</p></div>}
        {deployment && (index === null || deployment.outputs.includes(index)) && (
          <div className="receipt-summary">
            <small>Yakusoku · {exactMoment(deployment.at)}</small>
            <strong>{deployment.title} {deploymentUsd && <span>{deploymentUsd} now</span>}</strong>
            {deployment.flow && <p>{deployment.flow.detail}</p>}
            {deployment.related && (
              <Link className="underline" href={proofPath(network, deployment.related)}>
                {deployment.kind === "wallet" ? "See original lock" : "See claim"} <ArrowUpRight size={15} />
              </Link>
            )}
          </div>
        )}
        <CheckEvidence evidence={evidence} />
        {context?.payment && (
          <Link className="underline" href={"/" + network + "/sign/" + context.payment.id}>
            See approvals
          </Link>
        )}
        {op && (release?.area === "schedule" || release?.area === "schedule-change") && (
          <Link className="back-link" href={"/" + network + "/" + op.slug + "/vesting/" + release.schedule}>
            View release schedule <ArrowUpRight size={16} />
          </Link>
        )}
        {op && (
          <Link className="underline" href={"/" + network + "/" + op.slug + "/proof"}>
            View account rules
          </Link>
        )}
      </section>
      <section className="ledger-box">
        <div className="browse-line">
          <h2>{index === null ? "Outputs (" + outputs.length + ")" : "Output #" + index}</h2>
          {index !== null && (
            <Link className="underline" href={path + "?receipt=" + hash}>
              All outputs
            </Link>
          )}
        </div>
        {visible.map((output) => {
          const ref = hash + "#" + output.output_index;
          const claim = claims?.lines.find((c) => c.outputIndex === output.output_index);
          const verified =
            claim &&
            claims?.address === output.address &&
            output.amount.some((a) => a.unit === claim.unit && BigInt(a.quantity) >= BigInt(claim.paid));
          return (
            <article key={ref}>
              <div className="browse-line">
                <b>
                  #{output.output_index}
                  {verified ? " · Reward payout" : ""}
                </b>
                <CopyButton text={ref} what="receipt" label="Copy receipt" />
              </div>
              <code>{output.address}</code>
              {output.amount.map((a) => (
                <div key={a.unit}>
                  {a.unit === "lovelace" ? (
                    <b>{ada(a.quantity)}</b>
                  ) : (
                    <>
                      {assets?.has(a.unit) && <div className="browse-line">
                        <b>{tokenAmount(a)}</b>
                        {assets.get(a.unit)?.hash!==hash && <Link className="underline" href={path+"?receipt="+assets.get(a.unit)?.hash}>Verify issuance</Link>}
                      </div>}
                      <span>{quantity(a.quantity, 0)} {a.quantity.toString()==="1"?"base unit":"base units"}</span>
                      <code>{a.unit}</code>
                    </>
                  )}
                </div>
              ))}
              {verified && claim.unit !== "lovelace" && <p>The ADA held alongside the token is part of this output.</p>}
              {index === null && (
                <Link className="underline" href={path + "?receipt=" + encodeURIComponent(ref)}>
                  Open this output
                </Link>
              )}
            </article>
          );
        })}
      </section>
      <details className="receipt-lookup">
        <summary>Check another receipt</summary>
        <CheckReceipt network={network} />
      </details>
    </main>
  );
}
