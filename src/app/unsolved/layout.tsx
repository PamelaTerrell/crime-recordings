import type { ReactNode } from "react";
import SiteHeader from "../_components/site-header";
import SiteFooter from "../_components/site-footer";
import styles from "./unsolved.module.css";

export default function UnsolvedLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader currentPage="unsolved" />
      <main className={styles.page}>{children}</main>
      <SiteFooter />
    </>
  );
}
