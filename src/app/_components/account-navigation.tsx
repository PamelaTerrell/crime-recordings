import Link from "next/link";
import type { Continuation } from "@/lib/continuation";
import SwitchAccount from "./switch-account";

export default function AccountNavigation({ email, intent }: { email?: string; intent?: Continuation }) {
  return (
    <div className="account-navigation">
      <span className="account-navigation-email">
        {email && <span className="sr-only">Signed in as </span>}
        {email ?? "Signed in"}
      </span>
      <Link href="/account">My Account</Link>
      <SwitchAccount intent={intent} />
    </div>
  );
}
