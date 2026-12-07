import { Bar, HeaderSkeleton, LoadingPage } from "@/components/Skeletons";

// Tasks: header, the open board as one card of rows, then the closed strip
// that sits collapsed underneath it.
export default function TasksLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="button" />

      <div className="overflow-hidden rounded-card border border-line bg-sheet">
        <div className="divide-y divide-rule">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="flex items-start gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <Bar className="h-3.5 w-2/3" />
                <Bar className="mt-2 h-3 w-1/3" />
                <Bar className="mt-2 h-3 w-24" />
              </div>
              <Bar className="h-5 w-20 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between rounded-card border border-line bg-sheet px-4 py-3">
        <Bar className="h-3 w-32" />
        <Bar className="h-3 w-3" />
      </div>
    </LoadingPage>
  );
}
