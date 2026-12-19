"use client";

import Link from "next/link";
import { reportConversion } from "@/lib/conversion-events";

type HomeLinkProps = { children: React.ReactNode; className?: string } & (
  | { href: "/membership"; placement: "header" | "hero" | "membership" }
  | { href: "/cases"; placement: "header" | "hero" | "featured" }
);

export default function HomeLink(props: HomeLinkProps) {
  function measure() {
    if (props.href === "/membership") {
      reportConversion({ event: "homepage_membership_click", placement: props.placement });
    } else {
      reportConversion({ event: "homepage_archive_click", placement: props.placement });
    }
  }

  return <Link href={props.href} className={props.className} onClick={measure}>{props.children}</Link>;
}
