import { SignInButton } from "@/components/app/ctas";
import { CopyText } from "@/components/app/copy-text";
import { ProfileForm } from "@/components/app/profile-form";
import { ActionBox } from "@/components/yk/action";
import { Chip, Identicon, Label } from "@/components/yk/bits";
import { shortAddress } from "@/lib/address";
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
  return (
    <main className="mx-auto grid w-full max-w-[1100px] flex-1 grid-cols-1 gap-10 px-4 pb-24 pt-10 sm:px-8 md:pt-14 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-14">
      <div className="min-w-0">
        <Label>Profile · {NETWORK[network].label}</Label>
        <div className="mt-4 flex items-center gap-4">
          <Identicon seed={v.address} size={48} you />
          <div className="min-w-0">
            <h1 className="t-display-sm truncate">{v.name}</h1>
            <CopyText text={v.address} label={shortAddress(v.address)} className="font-mono text-[12px] text-ink-3" />
          </div>
        </div>
        <p className="mt-6 max-w-[34em] text-[14.5px] leading-[21px] text-ink-2">
          You signed in with {v.wallet ?? "your wallet"} by signing a message. Your address is who you are here: there is no password, and nothing here can move your money.
        </p>
        <Label className="mt-10 block">Your accounts</Label>
        {mine.length === 0 ? (
          <p className="mt-3 text-[14px] text-ink-3">None yet on {NETWORK[network].label}.</p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
            {mine.map((p) => (
              <li key={p.slug}>
                <Link href={`/${network}/${p.slug}`} className="flex items-center justify-between gap-3 py-3 text-[14px] text-ink hover:text-blue">
                  {p.name} <Chip>{p.role}</Chip>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <ActionBox>
          <ProfileForm name={chosenName(v) ?? ""} email={v.notifyEmail ?? ""} />
        </ActionBox>
      </div>
    </main>
  );
}
