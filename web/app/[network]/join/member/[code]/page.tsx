import { membership } from "@/app/[network]/[project]/members/actions";
import { SignInButton } from "@/components/app/ctas";
import { appRoles, openAccess } from "@/lib/server/access";
import { projectContext } from "@/lib/server/project";
import { isNetwork } from "@/lib/networks";

export const metadata = { title: "Join project", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default async function Join({ params }: PageProps<"/[network]/join/member/[code]">) {
  const { network, code } = await params;
  const closed = (
    <main className="pay-invite">
      <h1>Invitation closed</h1>
      <p>This invitation expired, was accepted or was cancelled.</p>
    </main>
  );
  if (!isNetwork(network)) return closed;
  const member = await openAccess(network, code);
  if (!member) return closed;
  const ctx = await projectContext(network, member.project);
  if (ctx.kind !== "open" || ctx.view.closed) return closed;
  return (
    <main className="pay-invite">
      <h1>Join {ctx.view.name}</h1>
      <p>App role · {member.role}</p>
      <p>{appRoles[member.role as keyof typeof appRoles]}. This gives no signing rights. You can leave from App members.</p>
      {!ctx.viewer ? (
        <SignInButton label="Connect invited wallet" />
      ) : ctx.viewer.keyHash !== member.keyHash ? (
        <p>Switch to the wallet named in this invitation.</p>
      ) : (
        <form action={membership.bind(null, network, member.project)}>
          <input name="code" type="hidden" value={code} />
          <button className="pill primary" name="action" value="join">
            Accept membership
          </button>
        </form>
      )}
    </main>
  );
}
