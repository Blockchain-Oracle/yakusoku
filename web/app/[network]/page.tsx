import { notFound } from "next/navigation";
import { isNetwork } from "@/lib/networks";
import { Landing } from "@/components/app/landing";

export default async function Start({ params }: PageProps<"/[network]">) {
  const { network } = await params;
  if (!isNetwork(network)) notFound();
  return <Landing network={network} />;
}
