import Link from "next/link";
import { getProfile } from "@/lib/supabase/server";
import { getFieldWorkers, getTasks, getZones } from "@/lib/data";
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
import { getT } from "@/i18n/server";
import type { FieldTask } from "@/lib/types";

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

function byUrgency(a: FieldTask, b: FieldTask): number {
  const stage = STAGE_ORDER[workStage(a)] - STAGE_ORDER[workStage(b)];
  if (stage !== 0) return stage;
  const aDue = a.due_on ?? "9999-12-31";
  const bDue = b.due_on ?? "9999-12-31";
  if (aDue !== bDue) return aDue < bDue ? -1 : 1;
  return a.created_at < b.created_at ? 1 : -1;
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
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse">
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
                {open.map((task) => (
                  <TaskRow key={task.id} task={task} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {closed.length > 0 ? (
        <details className="mt-4 rounded-card border border-line bg-sheet">
          <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium text-muted">
            {t("Closed tasks ({count})", { count: closed.length })}
          </summary>
          <div className="overflow-x-auto border-t border-rule">
            <table className="w-full min-w-[760px] border-collapse">
              <tbody>
                {closed.map((task) => (
                  <TaskRow key={task.id} task={task} />
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}

async function TaskRow({ task }: { task: FieldTask }) {
  const t = await getT();
  const stage = workStage(task);
  const overdue = isOverdue(task);
  const days = daysUntilDue(task.due_on);

  return (
    <tr className="border-b border-rule transition-colors last:border-b-0 hover:bg-panel">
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
        {task.due_on
          ? overdue
            ? t("{count}d overdue", { count: Math.abs(days ?? 0) })
            : formatDueDate(task.due_on)
          : "-"}
      </td>
      <td className={tdClass}>
        <WorkPill stage={stage} />
      </td>
    </tr>
  );
}
