import { Bar, CardSkeleton, HeaderSkeleton, KpiSkeleton, LoadingPage } from "@/components/Skeletons";

// The overview: figure strip, the submissions chart beside the "waiting" card,
// then the two half-width cards. Heights match the real cards closely enough
// that the page does not settle when the data lands.
export default function DashboardLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="button" />

      <KpiSkeleton />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="rounded-card border border-line bg-sheet">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <Bar className="h-3.5 w-28" />
            <Bar className="h-7 w-32 rounded-control" />
          </div>
          <div className="flex h-[232px] items-end gap-2 px-4 pb-4">
            {[38, 54, 46, 68, 60, 82, 72].map((height, index) => (
              <div key={index} className="flex-1 rounded bg-rule" style={{ height: `${height}%` }} />
            ))}
          </div>
        </div>
        <CardSkeleton rows={3} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CardSkeleton className="h-[260px]" />
        <CardSkeleton className="h-[260px]" />
      </div>
    </LoadingPage>
  );
}
