-- Field work for all three record types
--
-- 13_remediation.sql built the assign -> finish -> verify loop for hazards,
-- because a hazard is the obvious "go and fix this" record. In practice the
-- same loop runs for the other two pillars: re-test a lake whose pH came back
-- acidic, or send a worker to survey the regrowth plot. The shape of the work
-- differs, the loop does not.
--
-- So the four functions are redefined here with the `type <> 'hazard'` guards
-- removed. Nothing else changes: the work still belongs to an approved record,
-- the worker still has to attach a photo of what they did, and only a reviewer
-- can assign or close. The health score is untouched - it only reads hazards -
-- so closing a re-test cannot move it.
--
-- Signatures are identical, so the deployed web and phone keep working while
-- this file is applied.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Assign the work
--
-- The priority still follows severity on a hazard. Flora and water have no
-- severity, so they start at medium and the supervisor can raise or lower it.
-- ---------------------------------------------------------------------------
create or replace function public.assign_remediation(
  p_record_id uuid,
  p_assignee  uuid,
  p_priority  text default null,
  p_due_on    date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record   public.records;
  v_role     public.user_role;
  v_active   boolean;
  v_status   public.account_status;
  v_worker   text;
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can assign field work.';
  end if;

  select * into v_record
  from public.records
  where id = p_record_id
  for update;

  if not found then
    raise exception 'Record not found.';
  end if;

  if v_record.status <> 'approved' then
    raise exception 'Approve the report before assigning the work.';
  end if;

  if v_record.closed_at is not null then
    raise exception 'This job is already closed.';
  end if;

  -- The work is already done and waiting for a decision. Handing it to someone
  -- else would leave a finished attempt attached to a job nobody worked on.
  if v_record.completed_at is not null then
    raise exception 'This work is waiting for verification. Close it or send it back first.';
  end if;

  if p_priority is not null and p_priority not in ('low', 'medium', 'high') then
    raise exception 'Unknown priority.';
  end if;

  select role, is_active, status, full_name
    into v_role, v_active, v_status, v_worker
  from public.profiles
  where id = p_assignee;

  if v_role is null then
    raise exception 'Choose a field worker.';
  end if;

  if v_role <> 'field_worker' then
    raise exception 'Only a field worker can be assigned work.';
  end if;

  if not v_active or v_status <> 'approved' then
    raise exception 'That account cannot take work right now.';
  end if;

  update public.records
     set assigned_to = p_assignee,
         assigned_by = auth.uid(),
         assigned_at = now(),
         priority    = coalesce(
                         p_priority,
                         case
                           when v_record.type = 'hazard' then
                             case v_record.severity
                               when 'critical' then 'high'
                               when 'medium'   then 'medium'
                               else 'low'
                             end
                           else 'medium'
                         end
                       ),
         due_on      = p_due_on
   where id = p_record_id;

  if v_record.assigned_to is distinct from p_assignee then
    insert into public.notifications (user_id, record_id, message, kind)
    values (
      p_assignee,
      p_record_id,
      'You were assigned "' || v_record.title || '". Open To do to finish it.',
      'assignment'
    );
  end if;
end;
$$;

revoke all on function public.assign_remediation(uuid, uuid, text, date) from public;
grant execute on function public.assign_remediation(uuid, uuid, text, date)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 2. Finish the work
--
-- The person who holds the job is the assignee; when nobody was assigned, the
-- record stays with the reporter so the old one-tap flow keeps working.
-- At least one after photo is required: a closure decision without evidence is
-- just a second opinion, and a re-test without a photo of the reading is not a
-- re-test.
-- ---------------------------------------------------------------------------
create or replace function public.complete_record(
  p_record_id uuid,
  p_note      text  default null,
  p_photos    jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record   public.records;
  v_owner    uuid;
  v_photos   jsonb := coalesce(p_photos, '[]'::jsonb);
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'You must be signed in with an active account.';
  end if;

  if jsonb_typeof(v_photos) <> 'array' then
    raise exception 'The photo list is not valid.';
  end if;

  if jsonb_array_length(v_photos) > 3 then
    raise exception 'At most 3 after photos are allowed.';
  end if;

  if jsonb_array_length(v_photos) < 1 then
    raise exception 'Add at least one photo of the finished work.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(v_photos) as photo(path)
    where photo.path is null or photo.path not like auth.uid()::text || '/%'
  ) then
    raise exception 'Photos must be uploaded to your own folder.';
  end if;

  -- Lock the row so two taps cannot both pass the "not complete yet" check.
  select * into v_record
  from public.records
  where id = p_record_id
  for update;

  if not found then
    raise exception 'Record not found.';
  end if;

  v_owner := coalesce(v_record.assigned_to, v_record.submitted_by);

  if v_owner <> auth.uid() then
    raise exception 'Only the worker assigned to this job can finish it.';
  end if;

  if v_record.status <> 'approved' then
    raise exception 'The report must be approved before the job can be finished.';
  end if;

  if v_record.closed_at is not null then
    raise exception 'This job is already closed.';
  end if;

  if v_record.completed_at is not null then
    raise exception 'This job is already complete.';
  end if;

  update public.records
     set completed_at       = now(),
         completed_by       = auth.uid(),
         completion_note    = nullif(btrim(coalesce(p_note, '')), ''),
         completion_photos  = v_photos,
         -- A successful retry clears the send-back note, which is already kept
         -- in previous_attempts.
         reopened_at        = null,
         reopen_reason      = null
   where id = p_record_id;
end;
$$;

revoke all on function public.complete_record(uuid, text, jsonb) from public;
grant execute on function public.complete_record(uuid, text, jsonb)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 3. Verify and close
--
-- Closing is the only action that removes a hazard from the health score. For
-- the other two types it simply marks the re-test or survey as accepted.
-- A close note is optional but useful when the decision needs a caveat.
-- ---------------------------------------------------------------------------
create or replace function public.verify_close(
  p_record_id uuid,
  p_note      text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record public.records;
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can close a job.';
  end if;

  select * into v_record
  from public.records
  where id = p_record_id
  for update;

  if not found then
    raise exception 'Record not found.';
  end if;

  if v_record.closed_at is not null then
    raise exception 'This job is already closed.';
  end if;

  if v_record.completed_at is null then
    raise exception 'The worker has not finished this job yet.';
  end if;

  update public.records
     set closed_at  = now(),
         closed_by  = auth.uid(),
         close_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_record_id;

  insert into public.notifications (user_id, record_id, message, kind)
  values (
    coalesce(v_record.completed_by, v_record.assigned_to, v_record.submitted_by),
    p_record_id,
    'Your work on "' || v_record.title || '" was verified. The task is closed.',
    'review'
  );
end;
$$;

revoke all on function public.verify_close(uuid, text) from public;
grant execute on function public.verify_close(uuid, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 4. Send the work back
--
-- The attempt is archived first, then cleared, so the job returns to the same
-- worker with the reason attached. Photos stay in storage and are still shown
-- under "Previous attempt".
-- ---------------------------------------------------------------------------
create or replace function public.reopen_remediation(
  p_record_id uuid,
  p_reason    text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record public.records;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can send work back.';
  end if;

  if v_reason is null then
    raise exception 'Say what still needs fixing.';
  end if;

  select * into v_record
  from public.records
  where id = p_record_id
  for update;

  if not found then
    raise exception 'Record not found.';
  end if;

  if v_record.completed_at is null and v_record.closed_at is null then
    raise exception 'This job has not been finished yet.';
  end if;

  update public.records
     set previous_attempts = coalesce(previous_attempts, '[]'::jsonb) || jsonb_build_array(
           jsonb_build_object(
             'note',         v_record.completion_note,
             'photos',       coalesce(v_record.completion_photos, '[]'::jsonb),
             'completed_at', v_record.completed_at,
             'completed_by', v_record.completed_by,
             'close_note',   v_record.close_note,
             'closed_at',    v_record.closed_at,
             'reason',       v_reason
           )
         ),
         completed_at       = null,
         completed_by       = null,
         completion_note    = null,
         completion_photos  = '[]'::jsonb,
         closed_at          = null,
         closed_by          = null,
         close_note         = null,
         reopened_at        = now(),
         reopen_reason      = v_reason
   where id = p_record_id;

  insert into public.notifications (user_id, record_id, message, kind)
  values (
    coalesce(v_record.assigned_to, v_record.submitted_by),
    p_record_id,
    'Your work on "' || v_record.title || '" was sent back: ' || v_reason,
    'review'
  );
end;
$$;

revoke all on function public.reopen_remediation(uuid, text) from public;
grant execute on function public.reopen_remediation(uuid, text)
  to authenticated, service_role;
