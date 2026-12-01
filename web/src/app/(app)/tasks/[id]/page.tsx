import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getProfile } from "@/lib/supabase/server";
import { getFieldWorkers, getProfileNames, getTask } from "@/lib/data";
import { signPhotoUrls } from "@/lib/photos";
import { Card, PageHeader } from "@/components/ui";
import { TypePill, WorkPill } from "@/components/Pills";
import { formatDate, formatDateTime, workStage } from "@/lib/format";
import { RemediationCard, TASK_WORK, type AttemptView } from "@/components/RemediationCard";
import { DeleteRecordButton } from "@/components/DeleteRecordButton";
import { getT } from "@/i18n/server";

// One standalone task. It has no observation behind it, so there are no record
// facts to show: the title, the notes, the zone and the work loop are the whole
// thing.
export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getT();
  const { id } = await params;
  const [task, profile] = await Promise.all([getTask(id), getProfile()]);
  if (!task || !profile) notFound();

  const after = Object.values(await signPhotoUrls(task.completion_photos ?? []));

  const attemptPhotos = (task.previous_attempts ?? []).flatMap((attempt) => attempt.photos ?? []);
  const signedAttempts = await signPhotoUrls(attemptPhotos);
  const attemptNames = await getProfileNames(
    (task.previous_attempts ?? [])
      .map((attempt) => attempt.completed_by)
      .filter((value): value is string => Boolean(value))
  );
  const attempts: AttemptView[] = (task.previous_attempts ?? []).map((attempt) => ({
    reason: attempt.reason ?? null,
    note: attempt.note ?? null,
    completedAt: attempt.completed_at ?? null,
    completedBy: attempt.completed_by ? attemptNames[attempt.completed_by] ?? null : null,
    photos: (attempt.photos ?? []).map((path) => signedAttempts[path]).filter(Boolean),
  }));

  const isReviewer = profile.role === "supervisor" || profile.role === "admin";
  const isAdmin = profile.role === "admin";
  const stage = workStage(task);
  const workers = isReviewer && stage !== "closed" ? await getFieldWorkers() : [];

  return (
    <div>
      <Link
        href="/tasks"
        className="mb-3 inline-flex items-center gap-1 text-[12px] font-medium text-muted transition-colors hover:text-ink"
      >
        <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.8} /> {t("Tasks")}
      </Link>

      <PageHeader
        title={task.title}
        subtitle={`${task.zone?.name ?? t("No zone")} · ${t("Created").toLowerCase()} ${formatDate(
          task.created_at
        )} · ${t("Created by").toLowerCase()} ${task.creator?.full_name ?? t("unknown")}`}
        actions={
          <>
            <TypePill type={task.type} />
            <WorkPill stage={stage} />
            {isAdmin ? (
              <DeleteRecordButton
                table="tasks"
                recordId={task.id}
                title={task.title}
                photos={task.completion_photos ?? []}
                redirectTo="/tasks"
              />
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {task.notes ? (
            <Card>
              <h2 className="border-b border-rule px-4 py-3 text-[14px] font-semibold text-ink">
                {t("Notes")}
              </h2>
              <p className="whitespace-pre-wrap px-4 py-3 text-[14px] leading-relaxed text-ink">
                {task.notes}
              </p>
            </Card>
          ) : null}

          <Card>
            <h2 className="border-b border-rule px-4 py-3 text-[14px] font-semibold text-ink">
              {t("Work")}
            </h2>
            <div className="p-4">
              <RemediationCard
                record={task}
                workers={workers}
                before={[]}
                after={after}
                attempts={attempts}
                isReviewer={isReviewer}
                api={TASK_WORK}
                emptyBeforeLabel={t("This task started without a photo.")}
              />
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <h2 className="border-b border-rule px-4 py-3 text-[14px] font-semibold text-ink">
              {t("Task")}
            </h2>
            <dl className="px-4 py-1">
              <DetailRow label={t("Zone")} value={task.zone?.name ?? t("No zone")} />
              <DetailRow label={t("Created by")} value={task.creator?.full_name ?? null} />
              <DetailRow label={t("Created")} value={formatDateTime(task.created_at)} />
              {task.assigned_at ? (
                <DetailRow label={t("Assigned on")} value={formatDateTime(task.assigned_at)} />
              ) : null}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="border-b border-rule py-2.5 last:border-b-0">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="mt-0.5 text-[14px] text-ink">
        {value || <span className="text-faint">-</span>}
      </dd>
    </div>
  );
}
