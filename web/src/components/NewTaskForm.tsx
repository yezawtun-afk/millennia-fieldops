"use client";

// Write a standalone task: work with no source record.
//
// The form opens in place rather than in a modal, the same way the assignment
// form on a record does. Only a supervisor or admin sees the button, but the
// database function create_task() is what actually enforces that.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { btnGhost, btnPrimary, inputClass, selectClass, textareaClass } from "@/components/ui";
import { useI18n } from "@/i18n";
import type { Profile, RecordType, RemediationPriority, Zone } from "@/lib/types";

export function NewTaskForm({
  zones,
  workers,
}: {
  zones: Pick<Zone, "id" | "name">[];
  workers: Pick<Profile, "id" | "full_name">[];
}) {
  const { t } = useI18n();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [type, setType] = useState<RecordType>("hazard");
  const [zoneId, setZoneId] = useState("");
  const [priority, setPriority] = useState<RemediationPriority>("medium");
  const [dueOn, setDueOn] = useState("");
  const [instructions, setInstructions] = useState("");
  const [notes, setNotes] = useState("");
  const [assignee, setAssignee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setTitle("");
    setType("hazard");
    setZoneId("");
    setPriority("medium");
    setDueOn("");
    setInstructions("");
    setNotes("");
    setAssignee("");
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError(t("Give the task a title."));
      return;
    }
    if (priority === "high" && !dueOn) {
      setError(t("High priority work needs a due date."));
      return;
    }
    // Assigning without a brief is the thing this form exists to prevent.
    if (assignee && !instructions.trim()) {
      setError(t("Tell the worker what to do."));
      return;
    }

    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("create_task", {
      p_title: title.trim(),
      p_type: type,
      p_zone_id: zoneId || null,
      p_priority: priority,
      p_due_on: dueOn || null,
      p_notes: notes.trim() || null,
      p_assignee: assignee || null,
      p_instructions: instructions.trim() || null,
    });
    setBusy(false);

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    reset();
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={btnPrimary}>
        <Plus className="h-4 w-4" strokeWidth={2} />
        {t("New task")}
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="w-full rounded-card border border-line bg-sheet p-4 shadow-sm"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[11px] font-medium text-muted">{t("Task")}</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t("For example: clear the drain at Block C.")}
            className={inputClass}
            maxLength={120}
            autoFocus
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">{t("Type")}</span>
          <select
            value={type}
            onChange={(event) => setType(event.target.value as RecordType)}
            className={selectClass}
          >
            <option value="hazard">{t("Hazard")}</option>
            <option value="flora">{t("Flora")}</option>
            <option value="soil_water">{t("Soil & water")}</option>
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">{t("Zone")}</span>
          <select
            value={zoneId}
            onChange={(event) => setZoneId(event.target.value)}
            className={selectClass}
          >
            <option value="">{t("No zone")}</option>
            {zones.map((zone) => (
              <option key={zone.id} value={zone.id}>
                {zone.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            {t("Assign to (optional)")}
          </span>
          <select
            value={assignee}
            onChange={(event) => setAssignee(event.target.value)}
            className={selectClass}
            disabled={workers.length === 0}
          >
            <option value="">{t("Nobody yet")}</option>
            {workers.map((worker) => (
              <option key={worker.id} value={worker.id}>
                {worker.full_name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">{t("Priority")}</span>
          <select
            value={priority}
            onChange={(event) => setPriority(event.target.value as RemediationPriority)}
            className={selectClass}
          >
            <option value="low">{t("Low priority")}</option>
            <option value="medium">{t("Medium priority")}</option>
            <option value="high">{t("High priority")}</option>
          </select>
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            {t("Instructions for the worker")}
          </span>
          <textarea
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            rows={3}
            maxLength={600}
            className={textareaClass}
            placeholder={t(
              "What should the worker do? For example: re-test the pH at the lake inlet and photograph the reading."
            )}
          />
          {assignee ? (
            <span className="mt-1 block text-[11px] text-muted">
              {t("Needed when you assign the task to someone.")}
            </span>
          ) : null}
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            {t("Due date")}
          </span>
          <input
            type="date"
            value={dueOn}
            onChange={(event) => setDueOn(event.target.value)}
            className="h-9 w-full rounded-control border border-control bg-sheet px-2.5 text-[13px] text-ink focus:border-accent focus:outline-none"
          />
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[11px] font-medium text-muted">
            {t("Notes (optional)")}
          </span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            className={textareaClass}
            placeholder={t("Background for the board - what prompted this task.")}
          />
        </label>
      </div>

      {error ? (
        <p className="mt-3 rounded-control border border-negative/25 bg-negative-soft px-3 py-2 text-[12px] text-negative-ink">
          {error}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={btnPrimary}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" strokeWidth={2} />}
          {busy ? t("Saving...") : t("Create task")}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          disabled={busy}
          className={btnGhost}
        >
          {t("Cancel")}
        </button>
      </div>
    </form>
  );
}
