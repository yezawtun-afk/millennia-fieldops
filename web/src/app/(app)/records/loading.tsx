import { Bar, HeaderSkeleton, LoadingPage } from "@/components/Skeletons";

// The records list: header with two actions, the filter bar, then the table.
// Column rhythm matches the real table (a wide title, then narrow facts).
export default function RecordsLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="two" />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Bar className="h-9 w-full rounded-control sm:w-[240px]" />
        <Bar className="h-9 w-28 rounded-control" />
        <Bar className="h-9 w-28 rounded-control" />
        <Bar className="h-9 w-28 rounded-control" />
        <Bar className="h-9 w-24 rounded-control" />
      </div>

      <div className="overflow-hidden rounded-card border border-line bg-sheet">
        <div className="flex items-center gap-4 border-b border-rule px-4 py-3">
          <Bar className="h-3 w-24" />
          <Bar className="ml-auto h-3 w-16" />
          <Bar className="hidden h-3 w-20 sm:block" />
          <Bar className="hidden h-3 w-16 lg:block" />
        </div>
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3, 4, 5, 6].map((row) => (
            <div key={row} className="flex items-center gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <Bar className="h-3.5 w-1/2" />
                <Bar className="mt-2 h-3 w-1/3" />
              </div>
              <Bar className="hidden h-5 w-20 rounded-full sm:block" />
              <Bar className="h-3 w-16" />
              <Bar className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </LoadingPage>
  );
}
