// Shown the moment a tab is clicked, while the server sends the next page.
// The frame, the sidebar and the header stay put; only the sheet's contents are
// replaced by this skeleton, so a slow round trip reads as loading rather than
// as a dead click.
//
// Deliberately silent: a screen reader hears "busy" once and nothing else,
// which needs no translation.
export default function AppLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="animate-pulse motion-reduce:animate-none">
      <span className="sr-only">Loading</span>

      {/* Page header: title, one line of subtitle, and the action on the right. */}
      <div className="mb-6 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="h-6 w-36 rounded bg-rule" />
          <div className="mt-2.5 h-3.5 w-64 max-w-full rounded bg-rule" />
        </div>
        <div className="h-8 w-28 shrink-0 rounded-md bg-rule" />
      </div>

      {/* The figure strip most pages start with. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="rounded-[12px] border border-line bg-panel p-4">
            <div className="h-3 w-20 rounded bg-rule" />
            <div className="mt-3 h-7 w-14 rounded bg-rule" />
            <div className="mt-2 h-3 w-24 rounded bg-rule" />
          </div>
        ))}
      </div>

      {/* A card holding a few rows, the shape of records / tasks / accounts. */}
      <div className="mt-4 overflow-hidden rounded-[12px] border border-line">
        <div className="flex items-center gap-4 border-b border-line bg-panel px-4 py-3">
          <div className="h-3 w-24 rounded bg-rule" />
          <div className="h-3 w-16 rounded bg-rule" />
          <div className="ml-auto h-3 w-14 rounded bg-rule" />
        </div>
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-center gap-4 border-b border-rule px-4 py-3.5 last:border-b-0">
            <div className="h-3.5 w-1/3 min-w-24 rounded bg-rule" />
            <div className="h-3.5 w-20 rounded bg-rule" />
            <div className="ml-auto h-5 w-16 rounded-full bg-rule" />
          </div>
        ))}
      </div>
    </div>
  );
}
