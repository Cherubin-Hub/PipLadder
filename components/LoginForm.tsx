"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ui } from "@/lib/client/ui";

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
    <form onSubmit={onSubmit} className={`${ui.card} w-full max-w-sm sm:p-6`} aria-labelledby="login-title">
      <h1 id="login-title" className="text-2xl font-extrabold tracking-tight">Sign in</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">This Pip Ladder is private. Sign in with the account created in Supabase.</p>
      <label className="mt-4 block text-sm">
        <span className={ui.fieldLabel}>Email</span>
        <input name="email" type="email" autoComplete="email" required className={`${ui.field} mt-1.5`} />
      </label>
      <label className="mt-3 block text-sm">
        <span className={ui.fieldLabel}>Password</span>
        <input name="password" type="password" autoComplete="current-password" required className={`${ui.field} mt-1.5`} />
      </label>
      {error && <p className="mt-3 text-sm text-short" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className={`${ui.btnPrimary} mt-5 w-full`}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
