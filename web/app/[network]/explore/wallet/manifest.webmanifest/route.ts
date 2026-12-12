import type { MetadataRoute } from "next";
import { isNetwork, NETWORK } from "@/lib/networks";
import { availability } from "@/lib/server/chain";

export async function GET(_: Request, { params }: { params: Promise<{ network: string }> }) {
  const { network } = await params;
  if (!isNetwork(network) || !availability(network).open) return new Response(null, { status: 404 });
  const wallet = "/" + network + "/explore/wallet";
  const manifest: MetadataRoute.Manifest = {
    id: wallet,
    name: "Yakusoku Wallet · " + NETWORK[network].label,
    short_name: NETWORK[network].test ? "YK " + NETWORK[network].label : "Yakusoku",
    description: "Check your claims, upcoming payments and receipts.",
    start_url: wallet,
    scope: "/" + network + "/",
    display: "standalone",
    background_color: "#f7f7f5",
    theme_color: "#f7f7f5",
    icons: [192, 512].map((n) => ({ src: "/wallet-" + n + ".png", sizes: n + "x" + n, type: "image/png" })),
  };
  return Response.json(manifest, { headers: { "Content-Type": "application/manifest+json" } });
}
