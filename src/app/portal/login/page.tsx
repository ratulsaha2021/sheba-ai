"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    // On success PortalShell sees the new session and redirects to the call list.
    if (signInError) {
      setError(signInError.status === 400 ? "That email and password do not match." : "We could not sign you in. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="grid flex-1 place-items-center bg-surface/60 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-full bg-ink text-white">B</span>
          <h1 className="text-2xl font-semibold tracking-tight">Staff portal</h1>
          <p className="mt-1 text-sm text-muted">Sign in to see calls, bookings and callbacks.</p>
        </div>
        <form onSubmit={signIn} className="card space-y-4">
          <label className="block text-sm font-medium">
            Email
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-line px-3 py-2.5 font-normal outline-none focus:border-ink"
            />
          </label>
          <label className="block text-sm font-medium">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-line px-3 py-2.5 font-normal outline-none focus:border-ink"
            />
          </label>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary w-full !py-3 disabled:opacity-60">
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-muted">
          <Link href="/" className="underline underline-offset-4 hover:text-ink">Back to the landing page</Link>
        </p>
      </div>
    </div>
  );
}
