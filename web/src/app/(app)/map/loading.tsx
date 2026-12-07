import { Bar, ChipRowSkeleton, HeaderSkeleton, LoadingPage } from "@/components/Skeletons";

// The site map reserves the explorer's exact height (the same clamp MapView
// uses), so the tiles can drop in without the page growing underneath them.
export default function MapLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="none" />

      <div
        className="relative overflow-hidden rounded-card border border-line bg-panel"
        style={{ height: "clamp(420px, calc(100vh - 15rem), 760px)" }}
      >
        <div className="absolute left-4 top-4 flex flex-col gap-2">
          <Bar className="h-9 w-[260px] max-w-[calc(100vw-4rem)] rounded-control" />
          <div className="flex gap-2">
            <Bar className="h-7 w-20 rounded-full" />
            <Bar className="h-7 w-20 rounded-full" />
            <Bar className="hidden h-7 w-20 rounded-full sm:block" />
          </div>
        </div>
        <div className="absolute bottom-4 right-4 flex flex-col gap-1">
          <Bar className="h-9 w-9 rounded-control" />
          <Bar className="h-9 w-9 rounded-control" />
        </div>
      </div>

      <ChipRowSkeleton className="mt-4" />
    </LoadingPage>
  );
}
