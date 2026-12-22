// Shared Tailwind class strings for the "Focus" look, so every page builds cards, headings,
// fields and buttons the same way as the dashboard. Tokens live in app/globals.css.

export const ui = {
  /** Page wrapper; add a max-w-* per page. */
  page: "mx-auto w-full px-3 pb-10 pt-2 sm:px-5",
  title: "text-2xl font-extrabold tracking-tight sm:text-[28px]",
  intro: "mt-2 max-w-[72ch] text-sm leading-relaxed text-muted",

  card: "rounded-xl border border-rule bg-panel p-4 sm:p-5",
  /** Heading of a content card (a form section, a setup). */
  cardTitle: "text-base font-bold tracking-tight text-text",
  /** Small heading of a utility card (lists, stats), as on the dashboard. */
  cardLabel: "text-sm font-semibold text-muted",
  cardNote: "mt-1 max-w-[75ch] text-xs leading-relaxed text-muted",

  tile: "rounded-lg bg-raised px-3 py-3",
  tileLabel: "text-xs font-semibold text-muted",
  tileValue: "price mt-1 text-2xl font-medium tracking-tight",

  /** Text inputs and selects. The `control` border keeps 3:1 contrast (WCAG 1.4.11). */
  field: "min-h-10 w-full rounded-md border border-control bg-raised px-3 text-sm text-text hover:border-muted focus:border-entry",
  fieldLabel: "text-xs font-semibold text-muted",

  btnPrimary: "min-h-10 rounded-full bg-entry px-5 text-sm font-bold text-ink hover:bg-entry/90 disabled:cursor-not-allowed disabled:opacity-50",
  btnSecondary:
    "min-h-10 rounded-full border border-rule-strong bg-panel px-4 text-sm font-semibold text-body hover:border-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-40",

  /** Segmented pill toggles: wrap in `pills`, give each button `pill` plus `pillOn` or `pillOff`. */
  pills: "flex max-w-full gap-1 overflow-x-auto rounded-full border border-rule bg-panel p-1",
  pill: "min-h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-semibold",
  pillOn: "bg-text text-ink",
  pillOff: "text-muted hover:text-text",

  empty: "rounded-xl border border-dashed border-rule p-5 text-sm text-muted",
  alert: "rounded-xl border border-short/60 bg-panel p-4 sm:p-5",
  /** Floating action bar at the bottom of long forms. */
  actionBar: "sticky bottom-3 z-10 mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-rule bg-panel/95 px-3 py-2.5 shadow-lg backdrop-blur sm:gap-3 sm:px-4 sm:py-3",
  link: "font-semibold text-text underline underline-offset-2 hover:text-entry",
} as const;
