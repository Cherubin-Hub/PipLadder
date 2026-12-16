import { Skeleton } from "./Skeleton";

// Loading placeholders shaped like the real content: text bars where labels go, wider bars where
// prices go, and the same card, table and form outlines. Each pairs with a role="status" message
// in the page, since the blocks themselves are hidden from screen readers.

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function SignalCardSkeleton() {
  return (
    <div className="rounded-md border border-rule bg-panel px-3 pb-3 pt-3">
      <div className="flex items-center gap-2">
        <Skeleton className="h-6 w-14" />
        <Skeleton className="h-5 w-20" />
        <Skeleton className="ml-auto h-3 w-12" />
      </div>
      <div className="mt-3 flex flex-col gap-2.5">
        {range(4).map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="ml-auto h-3 w-14" />
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-4">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-24" />
      </div>
      <div className="mt-3 flex flex-col gap-1.5 border-t border-rule pt-3">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true">
      <p role="status" className="sr-only">Loading the dashboard…</p>

      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-rule px-3 py-3 sm:px-4">
        <Skeleton className="h-2 w-2 rounded-full" />
        <Skeleton className="-ml-4 h-3 w-48" />
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-24" />
        <Skeleton className="ml-auto hidden h-8 w-24 sm:block" />
      </div>

      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)_380px]">
        {/* Watchlist */}
        <div className="overflow-hidden border-b border-rule lg:border-b-0 lg:border-r">
          <Skeleton className="mx-3 mb-3 mt-3.5 h-3.5 w-16" />
          <div className="flex lg:flex-col">
            {range(4).map((i) => (
              <div key={i} className="flex w-[210px] shrink-0 flex-col gap-2 px-3 py-2.5 lg:w-auto">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="ml-auto h-4 w-14" />
                </div>
                <Skeleton className="h-3 w-28" />
              </div>
            ))}
          </div>
        </div>

        {/* Chart */}
        <div className="flex min-h-[340px] flex-col px-3 pb-3 pt-3 sm:min-h-[420px] sm:px-4">
          <div className="flex items-center gap-3 pb-3">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-3.5 w-44" />
          </div>
          <div className="flex flex-1 gap-3">
            <Skeleton className="min-h-[260px] flex-1" />
            <div className="flex w-14 flex-col justify-between py-2">
              {range(6).map((i) => <Skeleton key={i} className="h-3 w-full" />)}
            </div>
          </div>
          <div className="flex justify-around pr-16 pt-3">
            {range(4).map((i) => <Skeleton key={i} className="h-3 w-8" />)}
          </div>
        </div>

        {/* Signals */}
        <div className="flex flex-col gap-2 border-t border-rule px-3 pb-3 pt-3 lg:border-l lg:border-t-0">
          <div className="flex items-center gap-2 pb-1">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3 w-12" />
            <Skeleton className="ml-auto h-8 w-32" />
          </div>
          {range(2).map((i) => <SignalCardSkeleton key={i} />)}
        </div>
      </div>
    </div>
  );
}

// Column widths for the history table rows: time, pair, side, strategy, 4 prices, confidence, outcome, result.
const HISTORY_COLS = ["w-28", "w-20", "w-12", "w-32", "w-16", "w-16", "w-16", "w-16", "w-10", "w-20", "w-10"];

export function HistorySkeleton() {
  return (
    <div aria-hidden>
      {/* Phones: signal cards */}
      <div className="mt-4 flex flex-col gap-2 md:hidden">
        {range(3).map((i) => (
          <div key={i} className="rounded-md border border-rule bg-panel p-3">
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="ml-auto h-3 w-24" />
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {range(4).map((j) => (
                <div key={j} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-8" />
                  <Skeleton className="h-4 w-14" />
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="ml-auto h-3 w-32" />
            </div>
          </div>
        ))}
      </div>

      {/* Tablet and desktop: table */}
      <div className="mt-4 hidden overflow-hidden rounded-md border border-rule md:block">
        <div className="flex gap-6 bg-panel px-3 py-2.5">
          {HISTORY_COLS.map((w, i) => <Skeleton key={i} className={`h-3 ${w} shrink-0`} />)}
        </div>
        {range(6).map((r) => (
          <div key={r} className="flex gap-6 border-t border-rule px-3 py-3">
            {HISTORY_COLS.map((w, i) => <Skeleton key={i} className={`h-3.5 ${w} shrink-0`} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function FieldSkeleton() {
  return (
    <div className="flex flex-col gap-1.5">
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">Loading settings…</p>
      <div className="mt-2 flex max-w-[70ch] flex-col gap-1.5">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-3/5" />
      </div>

      {/* Strategy: three option cards, then parameters */}
      <div className="mt-6 rounded-md border border-rule bg-panel p-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="mt-3 h-3 w-72 max-w-full" />
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {range(3).map((i) => (
            <div key={i} className="flex flex-col gap-2 rounded-md border border-rule p-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {range(3).map((i) => <FieldSkeleton key={i} />)}
        </div>
      </div>

      {/* Risk rules and sessions */}
      {range(2).map((s) => (
        <div key={s} className="mt-6 rounded-md border border-rule bg-panel p-4">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-3 h-3 w-80 max-w-full" />
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {range(s === 0 ? 6 : 3).map((i) => <FieldSkeleton key={i} />)}
          </div>
        </div>
      ))}
    </div>
  );
}
