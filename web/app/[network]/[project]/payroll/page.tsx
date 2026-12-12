import Link from "next/link";
import { projectContext } from "@/lib/server/project";
import { SignInButton } from "@/components/app/ctas";

export const metadata={title:"Payroll"};
export default async function Payroll({params}:PageProps<"/[network]/[project]/payroll">){
 const {network,project}=await params;
 const ctx=await projectContext(network,project);
 const base="/"+network+"/"+project;
 return <main className="desk stack account-body">
 {ctx.kind==="open" && ctx.role==="signer" ? <section className="panel">
   <h2>Approved recipients</h2>
   {ctx.view.payees.map(p=><p key={p.key} title={p.address}>{p.label}</p>)}
   <Link href={base+"/people/recipients"} className="pill">Add recipients</Link>
   <Link href={base+"/pay/new?payroll=1"} className="pill primary">Prepare payroll</Link>
 </section>:<section className="panel"><h2>Private payroll</h2><p>Sign in with the project signer wallet to manage payments.</p><SignInButton/></section>}
 </main>
}
