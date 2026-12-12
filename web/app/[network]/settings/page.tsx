import { Preferences } from "./preferences";
import { getDb } from "@/lib/db";
import { profiles } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { SignInButton } from "@/components/app/ctas";
import { CopyButton } from "@/components/app/copy-text";
import { ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { Logo } from "./logo";
import { ProfileForm } from "@/components/app/profile-form";
import { Art } from "@/components/app/art";
import { ProjectMark } from "@/components/app/shell";
import { NETWORK, type Network } from "@/lib/networks";
import { chosenName, viewer } from "@/lib/server/auth";
import { switcherProjects } from "@/lib/server/home";
import Link from "next/link";
import { emailFrom } from "@/lib/server/email";

export const metadata = { title: "Profile and settings" };

export default async function ProfilePage({ params, searchParams }: PageProps<"/[network]/settings">) {
  const network = (await params).network as Network;
  const session = await viewer();
  const v = session?.network === network ? session : null;
  const notice = (await searchParams).preferences;
  const [details] = v
    ? await (
        await getDb()
      ).db
        .select({ avatar: profiles.avatar, handle: profiles.handle })
        .from(profiles)
        .where(eq(profiles.userId, v.userId))
    : [];
  const mine = v ? (await switcherProjects(network, v.keyHash,true)).filter((p) => p.role) : [];
  const base = "/" + network;
  return (
    <main className="desk desk-start stack">
      <div className="desk-row">
        <Link className="back-link" href={base + "/home"}>
          <ArrowLeft size={16} />
          All accounts
        </Link>
        <span className="network-tag">{NETWORK[network].label}</span>
      </div>
      <h1>Profile and settings</h1>
      {v ? (
        <div className="desk-pair items-start">
          <div className="stack">
            <section className="panel editor-card">
              <div className="open-hero">
                <div>
                  <span className="network-tag">{v.wallet ?? "Connected wallet"}</span>
                  <h2>{chosenName(v) ?? "My wallet"}</h2>
                  {details?.handle && <p>@{details.handle}</p>}
                </div>
                <Art name={details?.avatar ?? "wallet"} />
              </div>
              <div className="p-6">
                <div className="desk-row">
                  <strong>Wallet address</strong>
                  <CopyButton text={v.address} what="your address" />
                </div>
                <p className="my-4 break-all font-mono text-xs text-ink-2">{v.address}</p>
                <Link className="back-link" href={base + "/explore/wallet"}>
                  My wallet <ArrowUpRight size={16} />
                </Link>
              </div>
            </section>
            <section className="panel">
              <h2>Your accounts</h2>
              {mine.length === 0 && <p>No accounts yet on {NETWORK[network].label}.</p>}
              {mine.map((p) => (
                <div key={p.slug}>
                  <Link className="work-row" href={base + "/" + p.slug}>
                    <ProjectMark slug={p.slug} name={p.name} color={p.color} size={36} />
                    <span className="grow">
                      {p.name}
                      <small>{p.role}{p.archived?" · Archived":""}{p.label?" · "+p.label:""}</small>
                    </span>
                    <ChevronRight size={16} />
                  </Link>
                  {p.role === "signer" && network !== "mainnet" && (
                    <Link className="pill" href={base + "/" + p.slug + "/agents"}>
                      Agent connections
                    </Link>
                  )}
                  {p.role === "signer" && p.state==="open" && <Link className="pill mb-3" href={base+"/"+p.slug+"/profile"}>Account settings</Link>}
                  {p.role === "signer" && p.brandOf===p.slug && <Logo network={network} slug={p.slug} name={p.name} exists={!!p.logo} />}
                </div>
              ))}
            </section>
          </div>
          <div className="stack">
            <section className="panel">
              <h2 className="mb-6">Personal details</h2>
              <ProfileForm
                key={v.keyHash}
                name={chosenName(v) ?? ""}
                email={v.notifyEmail ?? ""}
                placeholder={v.wallet?.replace(/\s*\(test\)$/, "") ?? "Your name"}
                emailFrom={emailFrom()}
              />
            </section>
            <Preferences network={network} notice={typeof notice === "string" ? notice : undefined} />
          </div>
        </div>
      ) : (
        <section className="panel welcome-panel">
          <Art name={details?.avatar ?? "wallet"} />
          <div>
            <h2>Sign in with your wallet</h2>
            <p>Set a display name and manage your notifications.</p>
            <SignInButton />
          </div>
        </section>
      )}
    </main>
  );
}
