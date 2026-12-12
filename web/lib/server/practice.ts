import "server-only";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { practiceSigners } from "../db/schema";
import { getChain } from "./chain";
import { offchainServer } from "./offchain";
import { protect, reveal } from "./work-requests";
import type { PaymentRow } from "./payments";

const network = "preprod";
async function pair(owner:string){
 const {db}=await getDb();
 const [r]=await db.select().from(practiceSigners).where(eq(practiceSigners.owner,owner));
 return r
}
export async function practiceFor(owner:string){
 const {db}=await getDb();
 const existing=await pair(owner);
 if(existing)return existing.address;
 const lib=await offchainServer();
 const words=lib.newMnemonic();
 const w=await lib.mnemonicWallet(await getChain(network),words);
 const address=await w.getChangeAddress();
 const keyHash=lib.paymentKeyOf(address);
 await db.insert(practiceSigners).values({owner,keyHash,address,sealed:protect("practice/preprod/"+owner,Buffer.from(JSON.stringify(words)))}).onConflictDoNothing()
 const saved=await pair(owner);
 if(!saved) throw Error("Practice signer could not be created.");
 return saved.address
}
export async function practiceKeys(keys:string[]){
 if(!keys.length)return new Set<string>()
 const {db}=await getDb()
 const rows=await db.select({key:practiceSigners.keyHash}).from(practiceSigners).where(inArray(practiceSigners.keyHash,keys))
 return new Set(rows.map(r=>r.key))
}
// Only the signed-in owner may request this witness, on the exact stored
// transaction they have already signed. No arbitrary transaction input.
export async function withPractice(row:PaymentRow,owner:string){
 if(row.network!==network||row.state!=="collecting"||!(row.signed as string[]).includes(owner))return row
 const required=row.signers as string[]
 if(!required.includes(owner)||required.length<2)return row
 const r=await pair(owner)
 if(!r||!required.includes(r.keyHash)||(row.signed as string[]).includes(r.keyHash))return row
 const {loadProject,projectRow}=await import("./accounts")
 const project=await projectRow(network,row.project)
 if(!project||project.state!=="open")return row
 const {loaded}=await loadProject(project,{fresh:true})
 if(loaded.signers.threshold<2||![owner,r.keyHash].every(k=>loaded.signers.members.includes(k)))return row
 const lib=await offchainServer()
 const w=await lib.mnemonicWallet(await getChain(network),JSON.parse(reveal("practice/preprod/"+owner,r.sealed).toString()))
 if(await w.getChangeAddress()!==r.address||lib.paymentKeyOf(r.address)!==r.keyHash)throw Error("Practice key no longer matches this account.")
 const {signPayment}=await import("./payments")
 return signPayment(network,row.id,await w.signTx(row.tx,true,false))
}
