// Preserve the exact hash and post-confirmation work across lost HTTP responses,
// browser reloads and process restarts. No private keys or wallet APIs are stored.
import "server-only";
import { and, eq, inArray, lt, isNull, sql } from "drizzle-orm";
import { getDb,type Db } from "../db";
import { operations, payments } from "../db/schema";
import type { Network } from "../networks";
import { invalidate } from "./accounts";
import { publishApp } from "./app-events";
import { availability, getChain } from "./chain";
import { offchainServer } from "./offchain";
import type { GovernanceEffect } from "./govern";
import type { CardEffect } from "./cards";

export type Effect = import("./vesting").ScheduleChange | import("./vesting").ScheduleEffect | import("./memberships").MembershipEffect | GovernanceEffect | CardEffect | import("./campaigns").ClaimEffect;
const key = (network:Network,hash:string) => and(eq(operations.network,network),eq(operations.hash,hash));

export async function prepareOperation(network:Network,project:string,hash:string,kind:string,effect?:Effect) {
  const {db}=await getDb();
  await db.insert(operations).values({network,hash,project,kind,effect}).onConflictDoNothing();
}

export async function submitOperation(network:Network,project:string,tx:string,witnesses:string,deposit=false,reserve?:(tx:Db,hash:string)=>Promise<void>){
  const {db}=await getDb();
  const {mergeWitness,resolveTxHash,submitTx}=await offchainServer();
  const chain=await getChain(network);
  const hash=resolveTxHash(tx);
  const [op]=await db.select().from(operations).where(key(network,hash));
  if(!op||op.project!==project||deposit!==(op.kind==="deposit"))throw new Error("Reopen this action on its original account and network.");
  if(op.state!=="prepared"){if(reserve)throw Error("This release is already in progress.");return {txHash:hash};}
  const merged=await mergeWitness(tx,witnesses);
  if(!merged.signed.length)throw new Error("No wallet signature was received.");
  // The worker's schedule and signed hash change together, before any
  // submission. A concurrent cancellation invalidates the entire reservation.
  const claimed=await db.transaction(async connection=>{
    const [record]=await connection.update(operations).set({state:"pending",signedTx:merged.tx,submittedAt:new Date()})
      .where(and(key(network,hash),eq(operations.state,"prepared"))).returning();
    if(reserve){
      if(!record)throw Error("This release is already in progress.");
      await reserve(connection,hash);
    }
    return record;
  });
  if(claimed){
    // Only the process that changed the state may submit. A timeout can occur
    // after acceptance. The worker and each receipt query follow this hash.
    try { await submitTx(chain,merged.tx); }
    catch { return {txHash:hash}; }
    invalidate(network,project);
    await publishApp({kind:"project",network,project});
  }
  return {txHash:hash};
}

export async function reconcile(network:Network,hash:string):Promise<boolean>{
  const {db}=await getDb();
  const [op]=await db.select().from(operations).where(key(network,hash));
  if(op?.appliedAt)return true;
  const {isOnChain}=await offchainServer();
  if(!await isOnChain(await getChain(network),hash))return false;
  if(!op||op.state==="prepared")return true;
  // Claim a short lease. A worker crash releases it automatically. Descriptive
  // effects are idempotent because they may be replayed after a restart.
  const [owned]=await db.update(operations).set({state:"confirmed",confirmedAt:new Date()})
    .where(and(key(network,hash),isNull(operations.appliedAt),sql`(${operations.confirmedAt} is null or ${operations.confirmedAt}< now()-interval '60 seconds')`)).returning();
  if(!owned)return false;
  const effect=owned.effect as Effect|null;
  const at=owned.submittedAt?.getTime()??Date.now();
  if(effect?.area==="card")await (await import("./cards")).applyCardEffect(network,owned.project,hash,at,effect);
  if(effect?.area==="govern")await (await import("./govern")).applyGovernanceEffect(network,owned.project,hash,at,effect);
  if(effect?.area==="schedule"||effect?.area==="schedule-change")
    await (await import("./schedule-notifications")).notifyScheduleOperation(network,owned.project,hash,effect);
  await db.update(operations).set({appliedAt:new Date(),signedTx:null}).where(key(network,hash));
  invalidate(network,owned.project);
  await publishApp({kind:"project",network,project:owned.project});
  return true;
}

export async function reconcilePending(){
  const {db}=await getDb();
  // Abandoned fee estimates age out. Never prune an attempted payment.
  await db.delete(operations).where(and(eq(operations.state,"prepared"),lt(operations.createdAt,new Date(Date.now()-48*3600_000))));
  const pending=await db.select({network:operations.network,hash:operations.hash}).from(operations)
    .where(and(inArray(operations.state,["pending","confirmed"]),isNull(operations.appliedAt)));
  for(const op of pending){
    const n=op.network as Network;
    if(availability(n).open)await reconcile(n,op.hash).catch(()=>false);
  }
  const {refreshPayment}=await import("./payments");
  const sending=await db.select({network:payments.network,id:payments.id}).from(payments).where(eq(payments.state,"sending"));
  for(const item of sending){
    const n=item.network as Network;
    if(availability(n).open)await refreshPayment(n,item.id).catch(()=>null);
  }
}
