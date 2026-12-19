"use client";

import { useEffect } from "react";

const switchEvent = "crime-recordings-account-switch";

export function AccountSwitchNotice({ googleEnabled }: { googleEnabled: boolean }) {
  useEffect(() => {
    try {
      localStorage.setItem(switchEvent, crypto.randomUUID());
    } catch {
      // A browser with storage disabled can still switch through a full navigation.
    }
  }, []);

  return <p className="auth-introduction" role="status">{googleEnabled
    ? "Choose Google or enter the email for the account you want to use."
    : "Enter the email for the account you want to use."}</p>;
}

export default function AccountSessionHistory() {
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === switchEvent && window.location.pathname !== "/login") window.location.reload();
    }
    function onPageHide(event: PageTransitionEvent) {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return null;
}
