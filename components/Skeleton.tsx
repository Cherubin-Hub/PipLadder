/** Placeholder block shown while data loads. Hidden from screen readers; pair it with a role="status" message. */
export function Skeleton({ className = "" }: { className?: string }) {
  // Callers can pass their own radius (e.g. rounded-full for a dot); otherwise bars get the small default.
  const radius = /\brounded-/.test(className) ? "" : "rounded";
  return <div aria-hidden className={`skeleton ${radius} ${className}`} />;
}
