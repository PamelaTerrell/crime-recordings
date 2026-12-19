"use client";

import { useActionState } from "react";
import { beginStaffEnrollment, verifyStaffFactor } from "./actions";

export function StaffVerification({ factorId }: { factorId: string }) {
  const [state, action, pending] = useActionState(verifyStaffFactor, {});

  return (
    <form className="login-form" action={action}>
      <input type="hidden" name="factor" value={factorId} />
      <div className="form-field">
        <label htmlFor="authenticator-code">Authenticator code</label>
        <input id="authenticator-code" name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" disabled={pending} />
      </div>
      <button className="login-submit" type="submit" disabled={pending}>{pending ? "Verifying…" : "Verify and continue"}</button>
      {state.error && <p className="form-message form-error" role="alert">{state.error}</p>}
    </form>
  );
}

export function StaffEnrollment() {
  const [state, action, pending] = useActionState(beginStaffEnrollment, {});
  if (state.secret && state.factorId) {
    return (
      <>
        <p className="auth-introduction">In your authenticator app, add a time-based account named Crime Recordings using this setup key.</p>
        <div className="form-field">
          <label htmlFor="authenticator-key">Setup key</label>
          <input id="authenticator-key" readOnly value={state.secret} spellCheck={false} autoComplete="off" />
        </div>
        <StaffVerification factorId={state.factorId} />
      </>
    );
  }

  return (
    <form className="login-form" action={action}>
      <button className="login-submit" type="submit" disabled={pending}>{pending ? "Preparing setup…" : "Set up an authenticator"}</button>
      {state.error && <p className="form-message form-error" role="alert">{state.error}</p>}
    </form>
  );
}
