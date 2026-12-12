import { LiveRefresh, TopBar, type NetworkChoice } from "@/components/app/shell";
import { WalletProvider } from "@/components/app/wallet";
import { LandedNote } from "@/components/app/landed-note";
import Link from "next/link";
import { YakusokuMark } from "@/components/mark";
import { type Network, NETWORK, NETWORKS } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { switcherProjects } from "@/lib/server/home";

export async function NetworkFrame({network,children}: {network: Network; children: React.ReactNode}) {
  const here = availability(network);
  const signed = here.open ? await viewer() : null;
  const v = signed?.network === network ? signed : null;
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
          <footer className="mx-auto mt-auto flex w-[90%] max-w-[1420px] flex-wrap items-center justify-between gap-6 border-t py-10 text-[13px]">
            <YakusokuMark href={`/${network}`}/>
            <div className="flex flex-wrap gap-5">
              <Link href={`/${network}/home`}>Accounts</Link>
              <Link href={`/${network}/settings`}>Settings</Link>
              <Link href={`/${network}/explore/proof`}>Public proof</Link>
              <Link href="/status">Status</Link>
            </div>
            <span>{NETWORK[network].label}</span>
          </footer>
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

        </>
      )}
    </WalletProvider>
  );
}
