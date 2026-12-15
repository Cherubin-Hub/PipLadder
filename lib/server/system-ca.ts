import tls from "node:tls";

/**
 * Trust the operating system's certificate store as well as Node's built-in list, as browsers
 * do. Needed on networks where security software or a proxy re-signs HTTPS traffic with a
 * company root certificate: Windows trusts it, plain Node does not, and every Twelve Data
 * request fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE ("fetch failed").
 * Same effect as starting Node with --use-system-ca. Needs Node 22.19+ / 24.5+.
 */
type TlsCa = typeof tls & {
  getCACertificates?: (type: "bundled" | "system" | "extra" | "default") => string[];
  setDefaultCACertificates?: (certs: string[]) => void;
};

export function trustSystemCertificates(): "ok" | "unsupported" | "failed" {
  const t = tls as TlsCa;
  if (typeof t.getCACertificates !== "function" || typeof t.setDefaultCACertificates !== "function") return "unsupported";
  try {
    // "default" keeps anything already added via NODE_EXTRA_CA_CERTS / --use-system-ca.
    const certs = new Set([...t.getCACertificates("default"), ...t.getCACertificates("bundled"), ...t.getCACertificates("system")]);
    t.setDefaultCACertificates([...certs]);
    return "ok";
  } catch {
    return "failed";
  }
}
