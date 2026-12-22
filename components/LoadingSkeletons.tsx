import { Skeleton } from "./Skeleton";

// Loading placeholders shaped like the real content: text bars where labels go, wider bars where
// prices go, and the same card, table and form outlines. Each pairs with a role="status" message
// in the page, since the blocks themselves are hidden from screen readers.

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function SignalCardSkeleton() {
  return (
    <div className="flex flex-col rounded-xl border border-rule bg-panel p-4 sm:p-5">
      <Skeleton className="h-3 w-32" />
      <div className="mt-3 flex items-center gap-3">
        <Skeleton className="h-7 w-16 rounded-full" />
        <Skeleton className="h-7 w-28" />
      </div>
      <Skeleton className="mt-2 h-3.5 w-56 max-w-full" />
      <Skeleton className="mt-4 h-16 w-full rounded-lg" />
      <div className="mt-2 grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
        {range(3).map((i) => <Skeleton key={i} className="h-[72px] rounded-lg" />)}
      </div>
      <Skeleton className="mt-5 h-2 w-full rounded-full" />
      <div className="mt-5 flex flex-col gap-2">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    </div>
  );
}

function CardSkeleton({ rows }: { rows: number }) {
  return (
    <div className="rounded-xl border border-rule bg-panel p-4 sm:p-5">
      <Skeleton className="h-3.5 w-24" />
      <div className="mt-4 flex flex-col gap-2">
        {range(rows).map((i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true">
      <p role="status" className="sr-only">Loading the dashboard…</p>

      {/* Status pills */}
      <div className="flex gap-2 px-3 pb-3 sm:px-5">
        <Skeleton className="h-8 w-40 rounded-full" />
        <Skeleton className="h-8 w-36 rounded-full" />
      </div>

      {/* Pair chips */}
      <div className="flex gap-2 overflow-hidden px-3 pb-4 pt-1 sm:px-5">
        {range(5).map((i) => <Skeleton key={i} className="h-[76px] w-[180px] shrink-0 rounded-lg" />)}
      </div>

      <div className="grid grid-cols-1 gap-4 px-3 sm:px-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(340px,1fr)]">
        {/* Chart */}
        <div className="flex min-h-[340px] flex-col rounded-xl border border-rule bg-panel p-3 sm:min-h-[440px] sm:p-4">
          <div className="flex items-center gap-3 px-1 pb-3">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-4 w-20" />
          </div>
          <Skeleton className="min-h-[260px] flex-1 rounded-lg" />
        </div>
        <SignalCardSkeleton />
      </div>

      <div className="grid grid-cols-1 gap-4 px-3 pb-5 pt-4 sm:px-5 md:grid-cols-2 lg:grid-cols-3">
        <CardSkeleton rows={3} />
        <CardSkeleton rows={2} />
        <CardSkeleton rows={2} />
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
