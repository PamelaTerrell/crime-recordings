import Link from "next/link";
import type { Continuation } from "@/lib/continuation";
import SwitchAccount from "./switch-account";

export default function AccountNavigation({ email, intent, current }: { email?: string; intent?: Continuation; current?: boolean }) {
  return (
    <div className="account-navigation">
      <span className="account-navigation-email">
        {email && <span className="sr-only">Signed in as </span>}
        {email ?? "Signed in"}
      </span>
      <Link href="/account" aria-current={current ? "page" : undefined}>My Account</Link>
      <SwitchAccount intent={intent} />
    </div>
  );
}
