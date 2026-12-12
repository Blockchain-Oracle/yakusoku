import { isNetwork } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { walletReport } from "@/lib/server/wallet-report";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ network: string }> }) {
  const { network } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!isNetwork(network) || !availability(network).open) return new Response(null, { status: 404, headers });
  // Never accept a caller-supplied address or the address being watched in Explore.
  const me = await viewer(request.headers);
  if (!me || me.network !== network) return new Response(null, { status: 401, headers });
  try {
    return Response.json(await walletReport(network, me), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
