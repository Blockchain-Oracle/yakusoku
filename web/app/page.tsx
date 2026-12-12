import { NetworkFrame } from "@/components/app/network-frame";
import { Landing } from "@/components/app/landing";
import { openNetworks } from "@/lib/server/chain";

export default async function Root() {
  const network = openNetworks()[0] ?? "preprod";
  return <NetworkFrame network={network}><Landing network={network} /></NetworkFrame>;
}
