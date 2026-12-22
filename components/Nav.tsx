"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

const AUTH = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);

const LINKS = [
  { href: "/", label: "Live" },
  { href: "/history", label: "History" },
  { href: "/setups", label: "Setups" },
  { href: "/settings", label: "Settings" },
];

/** Five-rung ladder mark: TP2, TP1, entry, SL with the entry rung in entry. */
function Mark() {
  return (
    <svg width="20" height="22" viewBox="0 0 18 20" aria-hidden>
      <rect x="0" y="1" width="18" height="2" fill="var(--color-long)" opacity="0.55" />
      <rect x="0" y="6" width="18" height="2" fill="var(--color-long)" />
      <rect x="0" y="11" width="18" height="2" fill="var(--color-entry)" />
      <rect x="0" y="17" width="18" height="2" fill="var(--color-short)" />
    </svg>
  );
}

export function Nav() {
  const path = usePathname();
  const router = useRouter();
  if (path === "/login") {
    return (
      <header className="flex items-center gap-2 px-3 py-3 sm:px-5">
        <span className="flex min-h-10 items-center gap-2.5 text-base font-extrabold tracking-tight"><Mark />Pip Ladder</span>
      </header>
    );
  }
  async function signOut() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <header className="flex items-center gap-1.5 px-3 py-3 min-[360px]:gap-2 sm:gap-4 sm:px-5">
      <Link href="/" aria-label="Pip Ladder home" className="flex min-h-10 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md text-base font-extrabold tracking-tight">
        <Mark />
        <span className="hidden md:inline">Pip Ladder</span>
      </Link>
      <nav className="flex rounded-full border border-rule bg-panel p-1 text-[13px] min-[360px]:text-sm md:mx-auto" aria-label="Main">
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-9 items-center rounded-full px-1.5 font-semibold min-[360px]:px-2.5 sm:px-4 ${active ? "bg-text text-ink" : "text-muted hover:text-text"}`}
            >
              {l.label}
            </Link>
          );
        })}
      </nav>
      {AUTH && (
        <button
          type="button"
          onClick={signOut}
          aria-label="Sign out"
          className="ml-auto flex min-h-10 min-w-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-2 text-sm text-muted hover:bg-panel hover:text-text sm:px-3 md:ml-0"
        >
          {/* Phones: icon only, so four links fit at 320px. */}
          <svg className="sm:hidden" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7 3H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
            <path d="M11 12.5 14.5 9 11 5.5" />
            <path d="M14.5 9H7" />
          </svg>
          <span className="hidden sm:inline">Sign out</span>
        </button>
      )}
    </header>
  );
}
