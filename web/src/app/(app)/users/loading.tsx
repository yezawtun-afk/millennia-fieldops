import { Bar, CardSkeleton, HeaderSkeleton, LoadingPage } from "@/components/Skeletons";

// Accounts: the header, the request queue that sits above the list for an
// administrator, then the wide accounts card beside the create form.
export default function UsersLoading() {
  return (
    <LoadingPage>
      <HeaderSkeleton action="none" />

      <CardSkeleton rows={2} />

      <div className="mt-4 grid grid-cols-1 gap-4 2xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="order-2 h-fit rounded-card border border-line bg-sheet p-4 2xl:order-1">
          <Bar className="h-4 w-36" />
          <Bar className="mt-2 h-3 w-full" />
          <Bar className="mt-1.5 h-3 w-3/4" />
          <div className="mt-4 space-y-3">
            <Bar className="h-9 w-full rounded-control" />
            <Bar className="h-9 w-full rounded-control" />
            <Bar className="h-9 w-full rounded-control" />
            <Bar className="h-9 w-full rounded-control" />
          </div>
        </div>
        <div className="order-1 2xl:order-2">
          <CardSkeleton rows={6} />
        </div>
      </div>
    </LoadingPage>
  );
}
