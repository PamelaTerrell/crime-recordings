"use client";

import type { FormEvent } from "react";
import type { Continuation } from "@/lib/continuation";

export default function SwitchAccount({ intent = { next: "/account" } }: { intent?: Continuation }) {
  function preserveSection(event: FormEvent<HTMLFormElement>) {
    if (intent.next !== "case") return;
    const hash = window.location.hash;
    if (hash !== "#case-recordings" && hash !== "#case-photographs" && hash !== "#case-documents") return;
    const section = event.currentTarget.elements.namedItem("section");
    if (section instanceof HTMLInputElement) {
      section.disabled = false;
      section.value = hash.slice("#case-".length);
    }
  }

  return (
    <form action="/auth/switch-account" method="post" onSubmit={preserveSection}>
      <input type="hidden" name="next" value={intent.next} />
      {intent.caseIntent && (
        <>
          <input type="hidden" name="case" value={intent.caseIntent.slug} />
          <input type="hidden" name="section" defaultValue={intent.caseIntent.section}
            disabled={!intent.caseIntent.section} />
        </>
      )}
      <button type="submit" className="account-switch-button">Switch account</button>
    </form>
  );
}
