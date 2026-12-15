/** Runs once when the Next.js server starts, before it handles requests. */
export async function register() {
  // Only needed on machines behind a TLS-inspecting proxy; Vercel's servers don't have one, and
  // reading their system store just logs an OpenSSL warning on every cold start.
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.VERCEL) {
    const { trustSystemCertificates } = await import("./lib/server/system-ca");
    const r = trustSystemCertificates();
    if (r !== "ok") console.warn(`[pip-ladder] Could not add the system certificate store (${r}); HTTPS behind a TLS-inspecting proxy may fail.`);
  }
}
