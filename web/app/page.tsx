import { cookies } from "next/headers";
import { landingNetwork, networkPreference } from "@/lib/network-navigation";
import { connection } from "next/server";
import { NetworkFrame } from "@/components/app/network-frame";
import { Landing } from "@/components/app/landing";
import { openNetworks } from "@/lib/server/chain";

export default async function Root() {
  // Per request, never prerendered: the build has no provider keys, so a prerender would bake in
  // "Preprod isn't open here yet" and serve it for a year.
  await connection();
  const available = openNetworks();
  const network = landingNetwork((await cookies()).get(networkPreference)?.value, available);
  return (
    <NetworkFrame network={network}>
      <Landing network={network} mainnetOpen={available.includes("mainnet")} />
    </NetworkFrame>
  );
}
