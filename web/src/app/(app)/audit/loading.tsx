import { Bar, HeaderSkeleton, LoadingPage } from "@/components/Skeletons";

// Activity log: header, the single-filter form, then the four-column table.
export default function AuditLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="none" />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Bar className="h-9 w-[180px] rounded-control" />
        <Bar className="h-9 w-20 rounded-control" />
      </div>

      <div className="overflow-hidden rounded-card border border-line bg-sheet">
        <div className="flex items-center gap-6 border-b border-rule bg-panel/60 px-4 py-3">
          <Bar className="h-3 w-16" />
          <Bar className="h-3 w-20" />
          <Bar className="h-3 w-16" />
          <Bar className="ml-auto h-3 w-24" />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => (
            <div key={row} className="flex items-center gap-6 px-4 py-3.5">
              <Bar className="h-3 w-24 shrink-0" />
              <Bar className="h-3 w-28 shrink-0" />
              <Bar className="h-5 w-20 shrink-0 rounded-full" />
              <Bar className="h-3 w-full max-w-[420px]" />
            </div>
          ))}
        </div>
      </div>
    </LoadingPage>
  );
}
