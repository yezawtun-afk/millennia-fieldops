// Building blocks for the per-tab loading screens.
//
// Each route's loading.tsx draws the shape of the page it belongs to, so the
// wait reads as "this page is arriving" rather than as a generic spinner. The
// blocks use the same sheet tokens and the same container widths as the real
// pages, which keeps the switch free of layout jumps.
//
// Nothing here announces a number or a label: the pulse wrapper says "busy"
// once for assistive tech, and there is no text to translate.
import type { ReactNode } from "react";

export function LoadingPage({ children }: { children: ReactNode }) {
  return (
    <div aria-busy="true" aria-live="polite" className="animate-pulse motion-reduce:animate-none">
      <span className="sr-only">Loading</span>
      {children}
    </div>
  );
}

/** A grey block. Pass the size; the rule colour is always the same. */
export function Bar({ className = "" }: { className?: string }) {
  return <div className={`rounded bg-rule ${className}`} />;
}

/** Matches PageHeader: title, one subtitle line, and the action on the right. */
export function HeaderSkeleton({
  action = "button",
  subtitle = true,
}: {
  action?: "none" | "button" | "two";
  subtitle?: boolean;
}) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <Bar className="h-8 w-40" />
        {subtitle ? <Bar className="mt-2 h-3.5 w-[64ch] max-w-full" /> : null}
      </div>
      {action === "button" ? (
        <Bar className="h-9 w-28 rounded-control" />
      ) : action === "two" ? (
        <div className="flex items-center gap-2">
          <Bar className="h-9 w-28 rounded-control" />
          <Bar className="h-9 w-24 rounded-control" />
        </div>
      ) : null}
    </div>
  );
}

/** The four-cell figure strip used by the dashboard. */
export function KpiSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-4">
      {[0, 1, 2, 3].map((cell) => (
        <div key={cell} className="bg-sheet px-4 py-3.5 sm:px-5">
          <Bar className="h-3 w-20" />
          <Bar className="mt-3 h-7 w-14" />
          <Bar className="mt-2 h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** A bordered card with an optional header line and a few placeholder rows. */
export function CardSkeleton({
  className = "",
  header = true,
  rows = 0,
}: {
  className?: string;
  header?: boolean;
  rows?: number;
}) {
  return (
    <div className={`overflow-hidden rounded-card border border-line bg-sheet ${className}`}>
      {header ? (
        <div className="flex items-center gap-3 border-b border-rule px-4 py-3">
          <Bar className="h-3.5 w-32" />
          <Bar className="ml-auto h-3 w-16" />
        </div>
      ) : null}
      {rows > 0 ? (
        <div className="divide-y divide-rule">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <Bar className="h-3.5 w-1/2" />
                <Bar className="mt-2 h-3 w-1/3" />
              </div>
              <Bar className="h-5 w-16 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The chip row above the map and under the records filters. */
export function ChipRowSkeleton({ count = 3, className = "" }: { count?: number; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <Bar className="h-3 w-24" />
      {Array.from({ length: count }, (_, index) => (
        <Bar key={index} className="h-6 w-20 rounded-full" />
      ))}
    </div>
  );
}
