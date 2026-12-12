import { redirect } from "next/navigation";
export default async function Run({params}:PageProps<"/[network]/[project]/payroll/run">){
 const {network,project}=await params;
 redirect("/"+network+"/"+project+"/pay/new?payroll=1");
}
