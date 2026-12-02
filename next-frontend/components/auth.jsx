"use client";

import Link from "next/link";
import { Shell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { request } from "@/lib/api";
import { challenges } from "@/lib/ctf/challenges";

const registration = [
  ["f_name", "First name", "text", "given-name"], ["l_name", "Last name", "text", "family-name"],
  ["phone_number", "Phone number", "tel", "tel"], ["birth_date", "Birth date", "date", "bday"],
  ["home_address", "Home address", "text", "street-address"],
];

export default function Auth({ registering, demoOwner }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const emailInput = useRef(null);
  const passwordInput = useRef(null);

  function fillDemoCredentials() {
    emailInput.current.value = demoOwner.email;
    passwordInput.current.value = demoOwner.password;
    emailInput.current.form.querySelector('button[type="submit"]').focus();
  }

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      await request(registering ? "auth/register" : "auth/login", data);
      if (registering) {
        const nextPage = data.has("create_company") ? "?next=company" : "";
        setSuccess("/login" + nextPage);
      } else {
        const params = new URLSearchParams(window.location.search);
        const next = params.get("next");
        const challenge = params.get("challenge");
        router.replace(next === "company" ? "/create-company"
          : next === "ctf-missing-field" ? "/dashboard?challenge=projected-profile"
          : challenges.some(({ id }) => id === challenge) ? `/dashboard?challenge=${encodeURIComponent(challenge)}` : "/dashboard");
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <main className="auth-shell">
    <div className="auth-visual" aria-hidden="true"><div className="horizon-light"/><div className="horizon-disc"/></div>
    <Link className="brand" href="/"><Shell size={23}/> VulGent</Link>
    <section className="auth-card">
      <h1>{registering ? "Create your account" : "Sign in"}</h1>
      {demoOwner && <section className="demo-credentials" aria-labelledby="demo-owner-heading">
        <div className="demo-credentials-header">
          <h2 id="demo-owner-heading">Demo Owner account</h2>
          <button type="button" className="button quiet compact" onClick={fillDemoCredentials} disabled={busy}>Fill credentials</button>
        </div>
        <dl>
          <dt>Email</dt><dd>{demoOwner.email}</dd>
          <dt>Password</dt><dd>{demoOwner.password}</dd>
        </dl>
      </section>}
      {success ? <><p role="status">Account created. Check your inbox if email confirmation is required.</p><Link className="button ivory" href={success}>Continue to sign in</Link></> : <form onSubmit={submit}>
        {registering && <div className="form-grid">{registration.map(([name, label, type, complete]) => <label key={name}>{label}<input name={name} type={type} autoComplete={complete} required/></label>)}</div>}
        <label>Email<input ref={emailInput} name="email" type="email" autoComplete="username" required/></label>
        <label>Password<input ref={passwordInput} name="password" type="password" autoComplete={registering ? "new-password" : "current-password"} minLength={registering ? 6 : undefined} required/></label>
        {registering && <label className="check"><input name="create_company" type="checkbox" value="true"/> Set up a company after signing in</label>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="button ivory" disabled={busy}>{busy ? "Please wait..." : registering ? "Create account" : "Sign in"}</button>
      </form>}
      {!success && <p className="auth-switch">{registering ? "Already registered? " : "New to VulGent? "}<Link href={registering ? "/login" : "/register"}>{registering ? "Sign in" : "Create an account"}</Link></p>}
    </section>
  </main>;
}
