// How a screen asks My records to open.
//
// The tab keeps its filters between visits, which is what you want when you
// come back to it, but it means a stale filter could hide the very record a
// worker just saved. So every navigation to the tab says what it wants:
//
// - Home's stat strip asks for one slice, e.g. the rejected records.
// - Everything else asks for the unfiltered list.
//
// `at` is a nonce. Without it, tapping the same figure twice (after clearing
// the filters by hand) would send identical params and change nothing.
import type { CompletionFilter, StatusFilter } from "../components/RecordFilterSheet";

export type RecordsFilterRequest = {
  status?: StatusFilter;
  completion?: CompletionFilter;
  at?: number;
};

export function showRecords(filter?: {
  status?: StatusFilter;
  completion?: CompletionFilter;
}): RecordsFilterRequest {
  return { ...filter, at: Date.now() };
}
