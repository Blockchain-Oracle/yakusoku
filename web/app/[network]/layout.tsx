import { notFound } from "next/navigation";
import { LiveRefresh, TopBar, type NetworkChoice } from "@/components/app/shell";
import { WalletProvider } from "@/components/app/wallet";
import { LandedNote } from "@/components/app/landed-note";
import { Kept } from "@/components/yk/bits";
import { isNetwork, NETWORK, NETWORKS } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { switcherProjects } from "@/lib/server/home";

export default async function NetworkLayout({ children, params }: LayoutProps<"/[network]">) {
  const { network } = await params;
  if (!isNetwork(network)) notFound();
  const here = availability(network);
  const v = here.open ? await viewer() : null;
  const session = v ? { keyHash: v.keyHash, address: v.address, name: v.name, wallet: v.wallet } : null;
  const projects = here.open ? await switcherProjects(network, v?.keyHash ?? null).catch(() => []) : [];
  const networks: NetworkChoice[] = NETWORKS.map((n) => availability(n)).filter((a) => a.network !== "devnet" || a.open);
  return (
    <WalletProvider network={network} session={session} devnet={network === "devnet" && here.open}>
      <TopBar projects={projects} networks={networks} closed={!here.open} />
      {here.open ? (
        <>
          <LiveRefresh network={network} />
          {children}
          <LandedNote />
          <Kept network={NETWORK[network].label} />
        </>
      ) : (
        <>
          <main className="mx-auto w-full max-w-[1264px] flex-1 px-4 pb-24 pt-14 sm:px-8 md:pt-24">
            <h1 className="t-display-md max-w-[14em] text-balance">
              {NETWORK[network].label} isn&apos;t open here yet.
            </h1>
            <p className="t-body mt-5 max-w-[34em] text-ink-2">{here.reason}</p>
            <a href="/preprod/home" className="mt-8 inline-flex h-10 items-center rounded-md bg-ink px-4 text-[14px] text-on-primary hover:opacity-85">
              Go to Preprod
            </a>
          </main>
          <Kept network={NETWORK[network].label} />
        </>
      )}
    </WalletProvider>
  );
}
