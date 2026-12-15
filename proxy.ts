import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Login gate (Supabase Auth). Runs before every page and API route except static files and
 * the private scheduled scan. Without a signed-in user: pages redirect to /login and API
 * routes answer 401. With no Supabase project configured (local use), everything is open.
 */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  // A new client per request (never shared across requests).
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });
  // Nothing may run between creating the client and getClaims() (session refresh).
  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;
  const path = request.nextUrl.pathname;

  if (path === "/login") {
    if (!signedIn) return response;
    const home = request.nextUrl.clone();
    home.pathname = "/";
    home.search = "";
    return withCookies(NextResponse.redirect(home), response);
  }
  if (signedIn) return response;
  if (path.startsWith("/api/")) return withCookies(NextResponse.json({ error: "Sign in required" }, { status: 401 }), response);
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = path !== "/" ? `?next=${encodeURIComponent(path)}` : "";
  return withCookies(NextResponse.redirect(login), response);
}

/** Keep any refreshed session cookies when answering with a different response. */
function withCookies(res: NextResponse, from: NextResponse) {
  from.cookies.getAll().forEach((c) => res.cookies.set(c));
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron/).*)"],
};
