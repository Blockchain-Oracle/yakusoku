import { notFound } from "next/navigation";
import { connection } from "next/server";
import { isNetwork } from "@/lib/networks";
import { availability } from "@/lib/server/chain";
import { Landing } from "@/components/app/landing";

export async function generateMetadata({ params }: PageProps<"/[network]">) {
  const { network } = await params;
  if (network === "mainnet") {
    return {
      title: "Cardano mainnet beta",
      description: "Check mainnet availability and review real ADA payments. Yakusoku’s contracts are unaudited. Use small amounts.",
    };
  }
  if (network === "preprod") {
    return {
      title: "Try Yakusoku on Cardano Preprod",
      description: "Try a free test wallet, inspect a payment receipt or follow a community vote using test funds on Cardano Preprod.",
    };
  }
  return {};
}

export default async function Start({ params }: PageProps<"/[network]">) {
  const { network } = await params;
  if (!isNetwork(network)) notFound();
  await connection();
  return <Landing network={network} mainnetOpen={availability("mainnet").open} />;
}
