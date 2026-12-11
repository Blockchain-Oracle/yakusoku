import { redirect } from "next/navigation";

// Until the landing page (S11), the front door is Home on preprod: value first for a visitor,
// what needs you for a signer.
export default function Root() {
  redirect("/preprod/home");
}
