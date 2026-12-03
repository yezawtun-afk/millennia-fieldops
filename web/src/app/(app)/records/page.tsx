import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { getProfile } from "@/lib/supabase/server";
import { RECORD_PAGE_SIZE, getZones, queryRecordList, type RecordListRow } from "@/lib/data";
import { EmptyState, PageHeader, btnPrimary, btnSecondary, tdClass, thClass } from "@/components/ui";
import { SeverityBadge, StatusBadge, TypePill, WorkPill } from "@/components/Pills";
import {
  daysUntilDue,
  formatDate,
  formatDueDate,
  isOverdue,
  recordSubtitle,
  workStage,
} from "@/lib/format";
import { RecordsFilters } from "@/components/RecordsFilters";
import { ExportButtons } from "@/components/ExportButtons";
import { DeleteRecordButton } from "@/components/DeleteRecordButton";
import { getT, type ServerTranslate } from "@/i18n/server";
import type { HazardSeverity } from "@/lib/types";

type SearchParams = Promise<{
  q?: string;
  type?: string;
  status?: string;
  completion?: string;
  dateFrom?: string;
  dateTo?: string;
  severity?: string;
  zone?: string;
  page?: string;
}>;

// The pager's two buttons: same shape as the small toolbar controls, one live
// and one at the end of the list.
const pagerLink =
  "inline-flex h-7 w-7 items-center justify-center rounded-control border border-control text-muted transition-colors hover:border-accent hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const pagerOff =
  "inline-flex h-7 w-7 items-center justify-center rounded-control border border-control text-muted opacity-40";

export default async function RecordsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const params = await searchParams;
  const filters = {
    q: params.q,
    type: params.type,
    status: params.status,
    completion: params.completion,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    severity: params.severity,
    zoneId: params.zone,
  };

  // ?page= is a position in the list, not a filter. Anything that is not a
  // whole number above zero falls back to the first page.
  const requested = Number(params.page ?? "1");
  const page = Number.isInteger(requested) && requested > 0 ? requested : 1;

  const [{ rows, total }, zones, profile] = await Promise.all([
    queryRecordList(filters, page),
    getZones(),
    getProfile(),
  ]);

  const isReviewer = profile?.role === "supervisor" || profile?.role === "admin";
  const isAdmin = profile?.role === "admin";
  const exportQuery = new URLSearchParams(
    Object.entries({
      q: params.q ?? "",
      type: params.type ?? "",
      status: params.status ?? "",
      completion: params.completion ?? "",
      dateFrom: params.dateFrom ?? "",
      dateTo: params.dateTo ?? "",
      severity: params.severity ?? "",
      zone: params.zone ?? "",
    }).filter(([, v]) => v)
  ).toString();

  // A bookmarked page can outlive the list it pointed at (records deleted, or a
  // filter added). Send the reader to the last real page rather than an empty
  // table under a pager that says the total is fine.
  const pageCount = Math.max(1, Math.ceil(total / RECORD_PAGE_SIZE));
  if (total > 0 && page > pageCount) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value && key !== "page") next.set(key, value);
    }
    next.set("page", String(pageCount));
    redirect(`/records?${next.toString()}`);
  }

  const hasFilters = Boolean(
    params.q ||
      params.type ||
      params.status ||
      params.completion ||
      params.dateFrom ||
      params.dateTo ||
      params.severity ||
      params.zone
  );

  const subtitle =
    total === 0
      ? hasFilters
        ? t("No records match the current filters.")
        : t("No records yet")
      : t("{count} records", { count: total });

  // The pager keeps every filter and only rewrites the page.
  function pageHref(target: number) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value && key !== "page") next.set(key, value);
    }
    if (target > 1) next.set("page", String(target));
    const query = next.toString();
    return query ? `/records?${query}` : "/records";
  }

  const first = (page - 1) * RECORD_PAGE_SIZE + 1;
  const last = Math.min(page * RECORD_PAGE_SIZE, total);

  return (
    <div>
      <PageHeader
        title={t("Records")}
        subtitle={subtitle}
        actions={
          <div className="flex items-center gap-2">
            <Link href="/records/new" className={btnPrimary}>
              <Plus className="h-4 w-4" strokeWidth={2} />
              {t("Add record")}
            </Link>
            <ExportButtons query={exportQuery} />
          </div>
        }
      />

      <RecordsFilters zones={zones} />

      {total === 0 ? (
        hasFilters ? (
          <EmptyState
            title={t("No records match those filters")}
            hint={t(
              "Clear the search box, or pick another type, status, completion, date range or zone."
            )}
            action={
              <Link href="/records" className={btnSecondary}>
                {t("Clear all")}
              </Link>
            }
          />
        ) : (
          <EmptyState
            title={t("No records yet")}
            hint={t("Nothing has been filed at this site yet.")}
            action={
              <Link href="/records/new" className={btnPrimary}>
                <Plus className="h-4 w-4" strokeWidth={2} />
                {t("Add record")}
              </Link>
            }
          />
        )
      ) : (
        <div className="overflow-hidden rounded-card border border-line bg-sheet">
          <RecordCards rows={rows} t={t} isAdmin={isAdmin} />
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-rule">
                  <th className={thClass}>{t("Record")}</th>
                  <th className={thClass}>{t("Type")}</th>
                  {/* Zone folds under the title until xl: with six columns the
                      table would otherwise scroll sideways inside its own box
                      on a tablet. */}
                  <th className={`${thClass} hidden xl:table-cell`}>{t("Zone")}</th>
                  <th className={`${thClass} text-right`}>{t("Observed")}</th>
                  <th className={thClass}>{t("Status")}</th>
                  <th className={`${thClass} hidden 2xl:table-cell`}>{t("Submitted by")}</th>
                  {isAdmin ? <th className={`${thClass} text-right`}>{t("Actions")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((record) => {
                  const stage = workStage(record);
                  const overdue = isOverdue(record);
                  const days = daysUntilDue(record.due_on);

                  return (
                  <tr
                    key={record.id}
                    className="border-b border-rule transition-colors last:border-b-0 hover:bg-panel"
                  >
                    <td className={tdClass}>
                      <Link
                        href={`/records/${record.id}`}
                        className="font-medium text-ink hover:text-accent"
                      >
                        {record.title}
                      </Link>
                      <span className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                        <span className="truncate">{recordSubtitle(record)}</span>
                        {record.type === "hazard" ? (
                          <SeverityBadge severity={record.severity as HazardSeverity | null} />
                        ) : null}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-4 text-faint xl:hidden">
                        {record.zone?.name ?? "-"}
                      </span>
                      {record.type === "hazard" && (stage === "assigned" || stage === "verify") ? (
                        <span className="mt-0.5 block truncate text-[11px] leading-4 text-faint">
                          {t("Assigned to {name}", {
                            name: record.assignee?.full_name ?? t("a field worker"),
                          })}
                          {stage === "assigned" && record.due_on ? (
                            <span className={overdue ? " text-negative-ink" : ""}>
                              {" · "}
                              {overdue
                                ? t("{count}d overdue", { count: Math.abs(days ?? 0) })
                                : t("Due {date}", { date: formatDueDate(record.due_on) })}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </td>
                    <td className={tdClass}>
                      <TypePill type={record.type} />
                    </td>
                    <td className={`${tdClass} hidden text-muted xl:table-cell`}>
                      {record.zone?.name ?? "-"}
                    </td>
                    <td
                      className={`${tdClass} whitespace-nowrap text-right tabular-nums text-muted`}
                    >
                      {formatDate(record.observed_date)}
                    </td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={record.status} />
                        <WorkPill stage={stage} />
                      </div>
                    </td>
                    <td className={`${tdClass} hidden whitespace-nowrap text-muted 2xl:table-cell`}>
                      {record.submitter?.full_name ?? "-"}
                    </td>
                    {isAdmin ? (
                      <td className={`${tdClass} text-right`}>
                        <DeleteRecordButton
                          compact
                          recordId={record.id}
                          title={record.title}
                          photos={[
                            ...(record.photos ?? []),
                            ...(record.completion_photos ?? []),
                            ...(record.previous_attempts ?? []).flatMap(
                              (attempt) => attempt.photos ?? []
                            ),
                          ]}
                        />
                      </td>
                    ) : null}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pageCount > 1 ? (
            <div className="flex items-center justify-between gap-3 border-t border-rule px-4 py-2">
              <p className="num text-[12px] text-muted">
                {first}–{last}
                <span className="ml-1 font-sans text-[11px] text-faint">/ {total}</span>
              </p>
              <div className="flex items-center gap-1">
                {page > 1 ? (
                  <Link
                    href={pageHref(page - 1)}
                    aria-label={t("Previous page")}
                    className={pagerLink}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                ) : (
                  <span className={pagerOff} aria-hidden="true">
                    <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                  </span>
                )}
                {page < pageCount ? (
                  <Link
                    href={pageHref(page + 1)}
                    aria-label={t("Next page")}
                    className={pagerLink}
                  >
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                ) : (
                  <span className={pagerOff} aria-hidden="true">
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {isAdmin ? (
        <p className="mt-3 max-w-[85ch] text-[12px] leading-relaxed text-muted">
          {t(
            "Deleting a record also removes its photos and review notifications. Field workers can delete their own records only while they are still pending."
          )}
        </p>
      ) : null}

      {!isReviewer ? (
        <p className="mt-3 max-w-[85ch] text-[12px] leading-relaxed text-muted">
          {t(
            "You are signed in as a field worker. Open a record to view it; only supervisors and administrators can approve or reject."
          )}
        </p>
      ) : null}
    </div>
  );
}

// Phone: one card per record. Even with Zone and Observed folded away, the
// remaining four columns still wanted more width than a phone has, so the
// table turns into a list below md.
function RecordCards({
  rows,
  t,
  isAdmin,
}: {
  rows: RecordListRow[];
  t: ServerTranslate;
  isAdmin: boolean;
}) {
  return (
    <ul className="divide-y divide-rule md:hidden">
      {rows.map((record) => {
        const stage = workStage(record);
        const overdue = isOverdue(record);

        return (
          <li key={record.id} className="px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/records/${record.id}`}
                  className="block text-[14px] font-medium leading-5 text-ink hover:text-accent"
                >
                  {record.title}
                </Link>
                <span className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                  <span className="truncate">{recordSubtitle(record)}</span>
                  {record.type === "hazard" ? (
                    <SeverityBadge severity={record.severity as HazardSeverity | null} />
                  ) : null}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-faint">
                  <span className="truncate">{record.zone?.name ?? "-"}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 tabular-nums">
                    {formatDate(record.observed_date)}
                  </span>
                </span>
              </div>
              {isAdmin ? (
                <DeleteRecordButton
                  compact
                  recordId={record.id}
                  title={record.title}
                  photos={[
                    ...(record.photos ?? []),
                    ...(record.completion_photos ?? []),
                    ...(record.previous_attempts ?? []).flatMap((attempt) => attempt.photos ?? []),
                  ]}
                />
              ) : null}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <TypePill type={record.type} />
              <StatusBadge status={record.status} />
              <WorkPill stage={stage} />
            </div>

            {record.type === "hazard" && (stage === "assigned" || stage === "verify") ? (
              <p className="mt-1.5 text-[11px] leading-4 text-faint">
                {t("Assigned to {name}", {
                  name: record.assignee?.full_name ?? t("a field worker"),
                })}
                {stage === "assigned" && record.due_on ? (
                  <span className={overdue ? " text-negative-ink" : ""}>
                    {" · "}
                    {overdue
                      ? t("{count}d overdue", {
                          count: Math.abs(daysUntilDue(record.due_on) ?? 0),
                        })
                      : t("Due {date}", { date: formatDueDate(record.due_on) })}
                  </span>
                ) : null}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
