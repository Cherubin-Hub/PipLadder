/** Placeholder block shown while data loads. Hidden from screen readers; pair it with a role="status" message. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded bg-raised ${className}`} />;
}
