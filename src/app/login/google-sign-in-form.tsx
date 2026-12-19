"use client";

import Image from "next/image";
import { useActionState } from "react";
import { startGoogleSignIn } from "./actions";

export default function GoogleSignInForm({ fields }: { fields: [string, string][] }) {
  const [state, action, pending] = useActionState(startGoogleSignIn, {});

  return (
    <form action={action} aria-busy={pending}>
      {fields.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button className="google-sign-in" type="submit" disabled={pending}>
        <Image src="/google/g-logo.png" width={18} height={18} alt="" unoptimized />
        {pending ? "Connecting to Google…" : "Continue with Google"}
      </button>
      {state.error && <p className="form-message form-error" role="alert">{state.error}</p>}
    </form>
  );
}
