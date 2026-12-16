/** Up/down triangle drawn next to Buy/Sell text, so direction never depends on colour alone. */
export function DirectionArrow({ buy, className = "" }: { buy: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true" className={`inline-block h-[0.7em] w-[0.7em] shrink-0 fill-current ${className}`}>
      {buy ? <path d="M5 1 9.5 9h-9z" /> : <path d="M5 9 .5 1h9z" />}
    </svg>
  );
}
