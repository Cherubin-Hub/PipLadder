"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });
    setBusy(false);
    if (error) return setError(error.message === "Invalid login credentials" ? "Email or password is incorrect." : error.message);
    const next = params.get("next");
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm rounded-md border border-rule bg-panel p-5" aria-labelledby="login-title">
      <h1 id="login-title" className="text-lg font-semibold">Sign in</h1>
      <p className="mt-1 text-sm text-muted">This Pip Ladder is private. Sign in with the account created in Supabase.</p>
      <label className="mt-4 block text-sm">
        <span className="text-muted">Email</span>
        <input name="email" type="email" autoComplete="email" required className="mt-1 w-full rounded border border-control bg-ink px-3 py-2 text-text hover:border-muted focus:border-entry" />
      </label>
      <label className="mt-3 block text-sm">
        <span className="text-muted">Password</span>
        <input name="password" type="password" autoComplete="current-password" required className="mt-1 w-full rounded border border-control bg-ink px-3 py-2 text-text hover:border-muted focus:border-entry" />
      </label>
      {error && <p className="mt-3 text-sm text-short" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="mt-4 min-h-10 w-full rounded bg-entry px-3 font-medium text-ink hover:bg-entry/90 disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
