import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { getProfile } from "@/lib/supabase/server";
import { getFieldWorkers, getTasks, getZones, type TaskListRow } from "@/lib/data";
import { Card, EmptyState, PageHeader, tdClass, thClass } from "@/components/ui";
import { TypePill, WorkPill } from "@/components/Pills";
import {
  daysUntilDue,
  formatDueDate,
  isOverdue,
  workStage,
  type WorkStage,
} from "@/lib/format";
import { NewTaskForm } from "@/components/NewTaskForm";
import { getT, type ServerTranslate } from "@/i18n/server";

// Standalone tasks: work a supervisor writes down that has no source record.
// Records get their work from an observation; these do not.
//
// The board is ordered the way a supervisor works through it: nobody assigned
// yet, then out with a worker, then waiting for a decision, and the closed
// ones folded away at the bottom.

const STAGE_ORDER: Record<WorkStage, number> = {
  unassigned: 0,
  assigned: 1,
  verify: 2,
  closed: 3,
  none: 4,
};

function byUrgency(a: TaskListRow, b: TaskListRow): number {
  const stage = STAGE_ORDER[workStage(a)] - STAGE_ORDER[workStage(b)];
  if (stage !== 0) return stage;
  const aDue = a.due_on ?? "9999-12-31";
  const bDue = b.due_on ?? "9999-12-31";
  if (aDue !== bDue) return aDue < bDue ? -1 : 1;
  return a.created_at < b.created_at ? 1 : -1;
}

// The due cell says the same thing in both layouts: how late it is, or the day.
function dueLabel(task: TaskListRow, t: ServerTranslate): string {
  if (!task.due_on) return "-";
  if (isOverdue(task)) {
    return t("{count}d overdue", { count: Math.abs(daysUntilDue(task.due_on) ?? 0) });
  }
  return formatDueDate(task.due_on);
}

export default async function TasksPage() {
  const t = await getT();
  const [tasks, zones, workers, profile] = await Promise.all([
    getTasks(),
    getZones(),
    getFieldWorkers(),
    getProfile(),
  ]);

  const isReviewer = profile?.role === "supervisor" || profile?.role === "admin";

  const open = tasks.filter((task) => !task.closed_at).sort(byUrgency);
  const closed = tasks.filter((task) => task.closed_at);
  const awaiting = open.filter((task) => workStage(task) === "verify").length;

  const subtitle =
    tasks.length === 0
      ? t("Work with no source record: a job a supervisor writes down and a worker carries out.")
      : awaiting > 0
        ? t("{open} open · {count} waiting for verification", {
            open: open.length,
            count: awaiting,
          })
        : t("{count} open", { count: open.length });

  return (
    <div>
      <PageHeader
        title={t("Tasks")}
        subtitle={subtitle}
        actions={isReviewer ? <NewTaskForm zones={zones} workers={workers} /> : undefined}
      />

      {open.length === 0 && closed.length === 0 ? (
        <EmptyState
          title={t("No tasks yet")}
          hint={
            isReviewer
              ? t("Use New task for work that is not tied to a report, such as clearing a drain or re-testing a pump.")
              : t("When a supervisor creates a task for you, it shows up here and on your phone.")
          }
        />
      ) : null}

      {open.length > 0 ? (
        <Card className="overflow-hidden">
          <TaskCards tasks={open} t={t} />
          <TaskTable tasks={open} t={t} />
        </Card>
      ) : null}

      {closed.length > 0 ? (
        <details className="group mt-4 rounded-card border border-line bg-sheet">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[13px] font-medium text-muted [&::-webkit-details-marker]:hidden">
            {t("Closed tasks ({count})", { count: closed.length })}
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180"
              strokeWidth={1.8}
            />
          </summary>
          {/* The same rows as the open board, in the same order, so a closed
              task still reads the same way. */}
          <div className="border-t border-rule">
            <TaskCards tasks={closed} t={t} />
            <TaskTable tasks={closed} t={t} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

// Phone: one card per task. A six-column table at 390px would either scroll
// sideways or squeeze the title into a sliver.
function TaskCards({ tasks, t }: { tasks: TaskListRow[]; t: ServerTranslate }) {
  return (
    <ul className="divide-y divide-rule md:hidden">
      {tasks.map((task) => {
        const stage = workStage(task);
        const overdue = isOverdue(task);

        return (
          <li key={task.id}>
            <Link
              href={`/tasks/${task.id}`}
              className="block px-4 py-3 transition-colors hover:bg-panel"
            >
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium leading-5 text-ink">
                    {task.title}
                  </span>
                  {task.notes ? (
                    <span className="mt-0.5 block truncate text-[12px] leading-4 text-muted">
                      {task.notes}
                    </span>
                  ) : null}
                </span>
                <WorkPill stage={stage} />
              </span>

              <span className="mt-1 flex items-center gap-1.5 text-[11px] leading-4 text-faint">
                <span className="truncate">{task.zone?.name ?? t("No zone")}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{task.assignee?.full_name ?? t("Nobody yet")}</span>
              </span>

              <span className="mt-1.5 flex items-center justify-between gap-2">
                <TypePill type={task.type} />
                <span
                  className={`shrink-0 text-[11px] tabular-nums ${
                    overdue ? "text-negative-ink" : "text-faint"
                  }`}
                >
                  {dueLabel(task, t)}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// Tablet and desktop: the board as a table, where the eye can compare a column.
function TaskTable({ tasks, t }: { tasks: TaskListRow[]; t: ServerTranslate }) {
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-rule bg-panel/60">
            <th className={thClass}>{t("Task")}</th>
            <th className={thClass}>{t("Type")}</th>
            <th className={thClass}>{t("Zone")}</th>
            <th className={thClass}>{t("Assigned to")}</th>
            <th className={`${thClass} text-right`}>{t("Due")}</th>
            <th className={thClass}>{t("Stage")}</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const stage = workStage(task);
            const overdue = isOverdue(task);

            return (
              <tr
                key={task.id}
                className="border-b border-rule transition-colors last:border-b-0 hover:bg-panel"
              >
                <td className={tdClass}>
                  <Link href={`/tasks/${task.id}`} className="font-medium text-ink hover:text-accent">
                    {task.title}
                  </Link>
                  {task.notes ? (
                    <span className="mt-0.5 block max-w-[46ch] truncate text-[12px] text-muted">
                      {task.notes}
                    </span>
                  ) : null}
                </td>
                <td className={tdClass}>
                  <TypePill type={task.type} />
                </td>
                <td className={`${tdClass} text-muted`}>{task.zone?.name ?? t("No zone")}</td>
                <td className={`${tdClass} text-muted`}>
                  {task.assignee?.full_name ?? t("Nobody yet")}
                </td>
                <td
                  className={`${tdClass} whitespace-nowrap text-right tabular-nums ${
                    overdue ? "text-negative-ink" : "text-muted"
                  }`}
                >
                  {dueLabel(task, t)}
                </td>
                <td className={tdClass}>
                  <WorkPill stage={stage} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
