import { SignInButton } from "@/components/app/ctas";
import { CopyButton } from "@/components/app/copy-text";
import { ChevronRight } from "lucide-react";
import { ProfileForm } from "@/components/app/profile-form";
import { ActionBox } from "@/components/yk/action";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { NETWORK, type Network } from "@/lib/networks";
import { chosenName, viewer } from "@/lib/server/auth";
import { switcherProjects } from "@/lib/server/home";
import Link from "next/link";

export const metadata = { title: "Profile" };

export default async function ProfilePage({ params }: PageProps<"/[network]/settings">) {
  const { network: n } = await params;
  const network = n as Network;
  const v = await viewer();
  if (!v)
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-sm text-balance">
          Your profile. <span className="text-ink-2">Sign in with your wallet to set your name and email.</span>
        </h1>
        <SignInButton className="mt-8" />
      </main>
    );
  const mine = await switcherProjects(network, v.keyHash);
  const chosen = chosenName(v);
  return (
    <main className="mx-auto grid w-full max-w-[1100px] flex-1 grid-cols-1 gap-10 px-4 pb-24 pt-10 sm:px-8 md:pt-14 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-x-14 lg:gap-y-6 lg:items-start">
      <div className="min-w-0">
        <div className="flex items-center gap-4">
          <Identicon seed={v.address} size={48} you />
          <div className="min-w-0">
            <h1 className="t-display-sm truncate">{chosen ?? "Your profile"}</h1>
            <p className="mt-1 text-[13.5px] text-ink-2">
              {chosen ? "Your profile" : "No display name yet"} on {NETWORK[network].label}
            </p>
          </div>
        </div>
        <div className="mt-8 rounded-[12px] bg-sunken p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-ink-2">Your address</span>
            <CopyButton text={v.address} what="your address" />
          </div>
          <p className="mt-2 break-all font-mono text-[12.5px] leading-[19px] text-ink">{v.address}</p>
        </div>
      </div>
      {/* On phones the form comes right after who you are; on wide screens it sits beside both. */}
      <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <ActionBox>
          <ProfileForm name={chosen ?? ""} email={v.notifyEmail ?? ""} placeholder={v.wallet?.replace(/\s*\(test\)$/, "") ?? "Your name"} />
        </ActionBox>
      </div>
      <div className="min-w-0 lg:col-start-1">
        <p className="max-w-[34em] text-[14.5px] leading-[21px] text-ink-2">
          You signed in with {v.wallet ?? "your wallet"} by signing a message. Your address is who you are here: there is no password, and nothing here can move your money.
        </p>
        <Label className="mt-10 block">Your accounts</Label>
        {mine.length === 0 ? (
          <p className="mt-3 text-[14px] text-ink-3">None yet on {NETWORK[network].label}.</p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
            {mine.map((p) => (
              <li key={p.slug}>
                <Link href={`/${network}/${p.slug}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 text-[14px] text-ink transition-colors hover:bg-sunken">
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <Chip>{p.role}</Chip>
                  <ChevronRight className="size-4 shrink-0 text-ink-3" strokeWidth={1.8} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
