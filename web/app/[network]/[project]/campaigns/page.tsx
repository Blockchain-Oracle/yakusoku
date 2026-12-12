import Link from "next/link";
import { ArrowLeft, Search } from "lucide-react";
import { addressProblem,shortAddress } from "@/lib/address";
import { projectContext } from "@/lib/server/project";
import { campaignView } from "@/lib/server/campaigns";
import { CampaignBuilder, ClaimList } from "@/components/app/campaigns";
import { Art } from "@/components/app/art";
import { SignInButton } from "@/components/app/ctas";
import { NETWORK } from "@/lib/networks";
export const metadata = {title:"Reward campaigns"};

export default async function Campaigns({params,searchParams}:PageProps<"/[network]/[project]/campaigns">) {
  const {network:n,project:slug}=await params;
  const ctx=await projectContext(n,slug);
  if(ctx.kind!=="open")return null;
  const {view,viewer,role}=ctx;
  const network=view.network;
  const base="/"+network+"/"+slug+"/campaigns";
  const search=await searchParams;
  const address=typeof search.address==="string"?search.address.trim():viewer?.address??"";
  const problem=address?addressProblem(address,network,{key:true}):null;
  const operator=role==="signer"&&!!viewer;
  const create=search.new==="1"&&operator;
  const data=await campaignView(network,slug,problem?"":address).catch(e=>({error:e instanceof Error&&e.message.startsWith("This account uses")?e.message:"Couldn’t verify campaign balances. Try the network again in a moment."}));
  return <main className="product-page">
    <Link className="inline-flex items-center gap-2 text-ink-2 mb-6" href={create?base:"/"+network+"/explore/rewards"}><ArrowLeft size={16}/>{create?"Campaigns":"All rewards"}</Link>
    <div className="place-intro">
      <div><div className="mb-3 text-ink-2">{view.name} · {NETWORK[network].label}</div>
        <h1>{create?"Fund a campaign":"Reward campaigns"}</h1>
        <p>{create?"Publish a list, set a review period and set aside the full budget in one account payment.":"Check what you earned and collect eligible rewards with one wallet approval."}</p>
        {!create&&operator&&!("error" in data)&&<Link href={base+"?new=1"} className="connect-wallet">New campaign</Link>}
        {!viewer&&<SignInButton label="Connect to check my wallet"/>}
      </div><Art name="gift"/>
    </div>
    {"error" in data?<div className="ledger-box" role="alert">{data.error} <Link href={base} className="underline">Reload</Link></div>:create?
      <CampaignBuilder network={network} slug={slug} ready={data.ready} me={viewer.keyHash} members={view.members} overseers={view.overseers} threshold={view.threshold} balances={view.balances} tokens={view.tokens}/>:
      <div className="reward-grid">
        <aside><form className="ledger-box campaign-form" action={base}>
          <label htmlFor="lookup">Check an address</label>
          <input key={address} id="lookup" name="address" defaultValue={address} placeholder="Cardano payment address" autoComplete="off" required/>
          {problem&&<span role="alert" className="text-refused">{problem}</span>}
          <button className="connect-wallet"><Search size={16}/>Check eligibility</button>
          {address&&!problem&&<small>{viewer?.address===address?"Your address":"Read only"} · {shortAddress(address)}</small>}
          {viewer&&address!==viewer.address&&<Link className="underline" href={base}>Back to my wallet</Link>}
        </form></aside>
        <ClaimList key={address} network={network} slug={slug} address={problem?"":address} mine={!!viewer&&viewer.address===address} campaigns={data.campaigns}/>
      </div>}
  </main>;
}
