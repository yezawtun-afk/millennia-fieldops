-- ============================================================================
-- Millennia FieldOps - 16_tasks.sql
-- Standalone tasks: work that has no source record.
--
-- Phase 1 (15_field_work.sql) let a supervisor assign work on an approved
-- record, so every job traced back to an observation. Not all work does:
-- "clear the drain at Block C", "re-survey plot 4 next month", "check the
-- pump after the storm". Nothing was observed, so there is no record to
-- attach it to.
--
-- A task is that missing piece. It carries the same loop as a record's work -
-- assign, finish with evidence, verify - but it starts life already approved,
-- because a supervisor writing the task *is* the decision that it should be
-- done. There is no pending/rejected step and no health-score effect.
--
-- Run this AFTER 13_remediation.sql and 15_field_work.sql. Safe to run more
-- than once.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. The table
--
-- Column names deliberately mirror the work half of public.records, so the
-- same helpers (workStage, isOverdue, the work card) read both. There is no
-- status column: the stage is derived from the three timestamps, exactly like
-- a record's work, so the two can never disagree.
-- ---------------------------------------------------------------------------
create table if not exists public.tasks (
  id                uuid primary key default gen_random_uuid(),
  title             text not null,
  notes             text,
  -- The three record types are reused so the task list can show the same
  -- icons, colours and filter chips as the records list.
  type              public.record_type not null,
  zone_id           uuid references public.zones (id) on delete set null,
  priority          text not null default 'medium',
  due_on            date,

  created_by        uuid not null references public.profiles (id) on delete restrict,
  created_at        timestamptz not null default now(),

  assigned_to       uuid references public.profiles (id) on delete set null,
  assigned_by       uuid references public.profiles (id) on delete set null,
  assigned_at       timestamptz,

  completed_at      timestamptz,
  completed_by      uuid references public.profiles (id) on delete set null,
  completion_note   text,
  completion_photos jsonb not null default '[]'::jsonb,

  closed_at         timestamptz,
  closed_by         uuid references public.profiles (id) on delete set null,
  close_note        text,

  reopened_at       timestamptz,
  reopen_reason     text,
  -- Each send-back keeps the rejected attempt, so no photo is ever deleted.
  previous_attempts jsonb not null default '[]'::jsonb
);

do $$ begin
  alter table public.tasks
    add constraint tasks_priority_check check (priority in ('low', 'medium', 'high'));
exception when duplicate_object then null; end $$;

-- "My assigned work" and the supervisor's "awaiting verification" queue.
create index if not exists tasks_assigned_open_idx
  on public.tasks (assigned_to)
  where assigned_to is not null and closed_at is null;

create index if not exists tasks_awaiting_verification_idx
  on public.tasks (completed_at)
  where completed_at is not null and closed_at is null;

create index if not exists tasks_created_by_idx on public.tasks (created_by);
create index if not exists tasks_zone_id_idx    on public.tasks (zone_id);


-- ---------------------------------------------------------------------------
-- 2. Notifications can point at a task
--
-- The message alone is enough to read; the link is what lets a tap open the
-- right screen. A task notification has record_id = null and task_id set.
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists task_id uuid references public.tasks (id) on delete cascade;

create index if not exists notifications_task_id_idx
  on public.notifications (task_id) where task_id is not null;


-- ---------------------------------------------------------------------------
-- 3. Access
--
-- Everyone signed in can read the task list: a worker needs to see the board
-- to know what is coming, the same way the records list is site-wide.
-- Only a reviewer writes, and only through the functions below - there is no
-- update policy, so a direct PATCH from the dashboard is refused.
-- ---------------------------------------------------------------------------
alter table public.tasks enable row level security;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks
  for select to authenticated
  using (public.is_active_user());

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
  for insert to authenticated
  with check (public.is_reviewer() and created_by = auth.uid());

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
  for delete to authenticated
  using (public.is_reviewer());


-- ---------------------------------------------------------------------------
-- 4. Create a task
--
-- The optional assignee saves a second trip: a supervisor usually knows who
-- should do the work while writing it.
-- ---------------------------------------------------------------------------
create or replace function public.create_task(
  p_title    text,
  p_type     public.record_type,
  p_zone_id  uuid   default null,
  p_priority text   default 'medium',
  p_due_on   date   default null,
  p_notes    text   default null,
  p_assignee uuid   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_id    uuid;
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can create a task.';
  end if;

  if v_title is null then
    raise exception 'Give the task a title.';
  end if;

  if p_priority is not null and p_priority not in ('low', 'medium', 'high') then
    raise exception 'Unknown priority.';
  end if;

  insert into public.tasks (title, notes, type, zone_id, priority, due_on, created_by)
  values (
    v_title,
    nullif(btrim(coalesce(p_notes, '')), ''),
    p_type,
    p_zone_id,
    coalesce(p_priority, 'medium'),
    p_due_on,
    auth.uid()
  )
  returning id into v_id;

  if p_assignee is not null then
    perform public.assign_task(v_id, p_assignee, p_priority, p_due_on);
  end if;

  return v_id;
end;
$$;

revoke all on function public.create_task(text, public.record_type, uuid, text, date, text, uuid) from public;
grant execute on function public.create_task(text, public.record_type, uuid, text, date, text, uuid)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 5. Assign the task
--
-- Same rules as assign_remediation(): only a reviewer, only an active field
-- worker, and not while the finished attempt is waiting for a decision.
-- ---------------------------------------------------------------------------
create or replace function public.assign_task(
  p_task_id  uuid,
  p_assignee uuid,
  p_priority text default null,
  p_due_on   date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task   public.tasks;
  v_role   public.user_role;
  v_active boolean;
  v_status public.account_status;
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can assign a task.';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'Task not found.';
  end if;

  if v_task.closed_at is not null then
    raise exception 'This task is already closed.';
  end if;

  if v_task.completed_at is not null then
    raise exception 'This work is waiting for verification. Close it or send it back first.';
  end if;

  if p_priority is not null and p_priority not in ('low', 'medium', 'high') then
    raise exception 'Unknown priority.';
  end if;

  select role, is_active, status
    into v_role, v_active, v_status
  from public.profiles
  where id = p_assignee;

  if v_role is null then
    raise exception 'Choose a field worker.';
  end if;

  if v_role <> 'field_worker' then
    raise exception 'Only a field worker can be assigned a task.';
  end if;

  if not v_active or v_status <> 'approved' then
    raise exception 'That account cannot take work right now.';
  end if;

  update public.tasks
     set assigned_to = p_assignee,
         assigned_by = auth.uid(),
         assigned_at = now(),
         priority    = coalesce(p_priority, v_task.priority, 'medium'),
         due_on      = p_due_on
   where id = p_task_id;

  if v_task.assigned_to is distinct from p_assignee then
    insert into public.notifications (user_id, task_id, message, kind)
    values (
      p_assignee,
      p_task_id,
      'You were assigned "' || v_task.title || '". Open To do to finish it.',
      'assignment'
    );
  end if;
end;
$$;

revoke all on function public.assign_task(uuid, uuid, text, date) from public;
grant execute on function public.assign_task(uuid, uuid, text, date)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 6. Finish the task
--
-- A task always needs an assignee before it can be finished: unlike a record,
-- there is no reporter who owns it by default.
-- ---------------------------------------------------------------------------
create or replace function public.complete_task(
  p_task_id uuid,
  p_note    text  default null,
  p_photos  jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task   public.tasks;
  v_photos jsonb := coalesce(p_photos, '[]'::jsonb);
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

  select * into v_task
  from public.tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'Task not found.';
  end if;

  if v_task.assigned_to is null or v_task.assigned_to <> auth.uid() then
    raise exception 'Only the worker assigned to this task can finish it.';
  end if;

  if v_task.closed_at is not null then
    raise exception 'This task is already closed.';
  end if;

  if v_task.completed_at is not null then
    raise exception 'This task is already complete.';
  end if;

  update public.tasks
     set completed_at      = now(),
         completed_by      = auth.uid(),
         completion_note   = nullif(btrim(coalesce(p_note, '')), ''),
         completion_photos = v_photos,
         reopened_at       = null,
         reopen_reason     = null
   where id = p_task_id;
end;
$$;

revoke all on function public.complete_task(uuid, text, jsonb) from public;
grant execute on function public.complete_task(uuid, text, jsonb)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 7. Verify and close
-- ---------------------------------------------------------------------------
create or replace function public.verify_task(
  p_task_id uuid,
  p_note    text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.tasks;
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can close a task.';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'Task not found.';
  end if;

  if v_task.closed_at is not null then
    raise exception 'This task is already closed.';
  end if;

  if v_task.completed_at is null then
    raise exception 'The worker has not finished this task yet.';
  end if;

  update public.tasks
     set closed_at  = now(),
         closed_by  = auth.uid(),
         close_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_task_id;

  insert into public.notifications (user_id, task_id, message, kind)
  values (
    coalesce(v_task.completed_by, v_task.assigned_to),
    p_task_id,
    'Your work on "' || v_task.title || '" was verified. The task is closed.',
    'review'
  );
end;
$$;

revoke all on function public.verify_task(uuid, text) from public;
grant execute on function public.verify_task(uuid, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 8. Send the task back
-- ---------------------------------------------------------------------------
create or replace function public.reopen_task(
  p_task_id uuid,
  p_reason  text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task   public.tasks;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.is_reviewer() then
    raise exception 'Only a supervisor can send work back.';
  end if;

  if v_reason is null then
    raise exception 'Say what still needs doing.';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'Task not found.';
  end if;

  if v_task.completed_at is null and v_task.closed_at is null then
    raise exception 'This task has not been finished yet.';
  end if;

  update public.tasks
     set previous_attempts = coalesce(previous_attempts, '[]'::jsonb) || jsonb_build_array(
           jsonb_build_object(
             'note',         v_task.completion_note,
             'photos',       coalesce(v_task.completion_photos, '[]'::jsonb),
             'completed_at', v_task.completed_at,
             'completed_by', v_task.completed_by,
             'close_note',   v_task.close_note,
             'closed_at',    v_task.closed_at,
             'reason',       v_reason
           )
         ),
         completed_at      = null,
         completed_by      = null,
         completion_note   = null,
         completion_photos = '[]'::jsonb,
         closed_at         = null,
         closed_by         = null,
         close_note        = null,
         reopened_at       = now(),
         reopen_reason     = v_reason
   where id = p_task_id;

  insert into public.notifications (user_id, task_id, message, kind)
  values (
    v_task.assigned_to,
    p_task_id,
    'Your work on "' || v_task.title || '" was sent back: ' || v_reason,
    'review'
  );
end;
$$;

revoke all on function public.reopen_task(uuid, text) from public;
grant execute on function public.reopen_task(uuid, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 9. Activity log
-- ---------------------------------------------------------------------------
create or replace function public.audit_tasks()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_name    text;
  v_worker  text;
begin
  if v_actor is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  select full_name into v_name from public.profiles where id = v_actor;
  v_name := coalesce(v_name, 'Someone');

  if tg_op = 'INSERT' then
    perform public.write_audit(
      v_actor, 'task.created', 'task', new.id,
      v_name || ' created the task "' || new.title || '"',
      jsonb_build_object('type', new.type, 'priority', new.priority, 'zone_id', new.zone_id)
    );
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
      select full_name into v_worker from public.profiles where id = new.assigned_to;
      perform public.write_audit(
        v_actor, 'task.assigned', 'task', new.id,
        v_name || ' assigned the task "' || new.title || '" to '
          || coalesce(v_worker, 'a field worker'),
        jsonb_build_object('assignee', new.assigned_to, 'priority', new.priority, 'due_on', new.due_on)
      );
    elsif new.closed_at is not null and old.closed_at is null then
      perform public.write_audit(
        v_actor, 'task.verified', 'task', new.id,
        v_name || ' verified and closed the task "' || new.title || '"',
        jsonb_build_object('note', new.close_note, 'worker', new.completed_by)
      );
    elsif new.completed_at is not null and old.completed_at is null then
      perform public.write_audit(
        v_actor, 'task.completed', 'task', new.id,
        v_name || ' completed the task "' || new.title || '"',
        jsonb_build_object(
          'note', new.completion_note,
          'photos', jsonb_array_length(coalesce(new.completion_photos, '[]'::jsonb))
        )
      );
    elsif old.completed_at is not null and new.completed_at is null then
      perform public.write_audit(
        v_actor, 'task.reopened', 'task', new.id,
        v_name || ' sent the task "' || new.title || '" back for more work',
        jsonb_build_object('reason', new.reopen_reason)
      );
    elsif new is distinct from old then
      perform public.write_audit(
        v_actor, 'task.updated', 'task', new.id,
        v_name || ' edited the task "' || new.title || '"',
        jsonb_build_object('priority', new.priority, 'due_on', new.due_on)
      );
    end if;
    return new;
  end if;

  perform public.write_audit(
    v_actor, 'task.deleted', 'task', old.id,
    v_name || ' deleted the task "' || old.title || '"',
    jsonb_build_object('type', old.type)
  );
  return old;
end;
$$;

drop trigger if exists audit_tasks_trigger on public.tasks;
create trigger audit_tasks_trigger
  after insert or update or delete on public.tasks
  for each row execute function public.audit_tasks();


-- Ask PostgREST to pick up the new table and column immediately.
notify pgrst, 'reload schema';


-- ---------------------------------------------------------------------------
-- 10. Quick check after running
--
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'tasks'
--  order by ordinal_position;
-- -- expect the 20 columns above
--
-- select proname from pg_proc
--  where pronamespace = 'public'::regnamespace
--    and proname in ('create_task', 'assign_task', 'complete_task',
--                    'verify_task', 'reopen_task');
-- -- expect 5 rows
-- ---------------------------------------------------------------------------
