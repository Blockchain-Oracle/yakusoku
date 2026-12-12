import { notFound } from "next/navigation";
import { isNetwork } from "@/lib/networks";
import { NetworkFrame } from "@/components/app/network-frame";

export default async function NetworkLayout({ children, params }: LayoutProps<"/[network]">) {
  const { network } = await params;
  if (!isNetwork(network)) notFound();
  return <NetworkFrame network={network}>{children}</NetworkFrame>;
}
