"use client";

import { createBrowserClient } from "@supabase/ssr";

/** Browser client: only used for signing in and out. All data goes through the app's server. */
export function supabaseBrowser() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
}
