-- ============================================================================
-- Millennia FieldOps - 17_work_instructions.sql
-- "What to do": the instruction that travels with an assignment.
--
-- Until now an assignment said who, how urgent and by when - but never what
-- the worker should actually do. The notification told a worker they had been
-- handed a water record, not that yesterday's pH came back at 5.2 and a second
-- sample is needed at the lake inlet. The worker had to guess, or phone in.
--
-- So every assignment now carries a short instruction. It lives on the row it
-- belongs to (the record or the task), not on the notification, because it can
-- be corrected after the fact and because the phone reads it from the row.
--
-- Rules:
--   * a first assignment must say what to do - the function refuses an empty
--     instruction, so the rule holds even if the web form is bypassed;
--   * re-assigning keeps the instruction that is already there unless a new
--     one is typed, so moving a job to another worker does not wipe the brief.
--
-- Run this AFTER 15_field_work.sql and 16_tasks.sql. Safe to run more than
-- once: the columns are added conditionally and the functions are replaced.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. The column
--
-- Same name on both tables so the work card, the phone and the finish screen
-- read one field instead of branching on what kind of job it is.
-- ---------------------------------------------------------------------------
alter table public.records add column if not exists work_instructions text;
alter table public.tasks   add column if not exists work_instructions text;

comment on column public.records.work_instructions is
  'What the assigned worker should do. Written by a supervisor when assigning.';
comment on column public.tasks.work_instructions is
  'What the assigned worker should do. Written by a supervisor when assigning.';


-- ---------------------------------------------------------------------------
-- 2. Assign a record's work, now with the instruction
--
-- The old four-argument function is dropped rather than overloaded: two
-- functions with defaulted arguments would make a four-argument call
-- ambiguous. Because p_instructions defaults to null, the web build that is
-- already deployed keeps working against this version.
-- ---------------------------------------------------------------------------
drop function if exists public.assign_remediation(uuid, uuid, text, date);

create or replace function public.assign_remediation(
  p_record_id    uuid,
  p_assignee     uuid,
  p_priority     text default null,
  p_due_on       date default null,
  p_instructions text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record       public.records;
  v_role         public.user_role;
  v_active       boolean;
  v_status       public.account_status;
  v_worker       text;
  v_instructions text;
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

  -- An instruction is the point of the assignment. A blank one falls back to
  -- whatever is already stored, so re-assigning does not erase the brief.
  v_instructions := coalesce(
    nullif(btrim(coalesce(p_instructions, '')), ''),
    v_record.work_instructions
  );

  if v_instructions is null then
    raise exception 'Tell the worker what to do.';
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
     set assigned_to        = p_assignee,
         assigned_by        = auth.uid(),
         assigned_at        = now(),
         work_instructions  = v_instructions,
         priority           = coalesce(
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
         due_on             = p_due_on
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

revoke all on function public.assign_remediation(uuid, uuid, text, date, text) from public;
grant execute on function public.assign_remediation(uuid, uuid, text, date, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 3. Create a task, now with the instruction
--
-- The instruction is stored with the task even when nobody is assigned yet,
-- so the brief is written down while the supervisor still remembers it.
-- ---------------------------------------------------------------------------
drop function if exists public.create_task(text, public.record_type, uuid, text, date, text, uuid);

create or replace function public.create_task(
  p_title        text,
  p_type         public.record_type,
  p_zone_id      uuid   default null,
  p_priority     text   default 'medium',
  p_due_on       date   default null,
  p_notes        text   default null,
  p_assignee     uuid   default null,
  p_instructions text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title        text := nullif(btrim(coalesce(p_title, '')), '');
  v_instructions text := nullif(btrim(coalesce(p_instructions, '')), '');
  v_id           uuid;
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

  insert into public.tasks (
    title, notes, work_instructions, type, zone_id, priority, due_on, created_by
  )
  values (
    v_title,
    nullif(btrim(coalesce(p_notes, '')), ''),
    v_instructions,
    p_type,
    p_zone_id,
    coalesce(p_priority, 'medium'),
    p_due_on,
    auth.uid()
  )
  returning id into v_id;

  if p_assignee is not null then
    perform public.assign_task(v_id, p_assignee, p_priority, p_due_on, v_instructions);
  end if;

  return v_id;
end;
$$;

revoke all on function public.create_task(text, public.record_type, uuid, text, date, text, uuid, text) from public;
grant execute on function public.create_task(text, public.record_type, uuid, text, date, text, uuid, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 4. Assign a task, now with the instruction
--
-- Same rules as assign_remediation(): only a reviewer, only an active field
-- worker, not while the finished attempt is waiting for a decision, and never
-- without saying what to do.
-- ---------------------------------------------------------------------------
drop function if exists public.assign_task(uuid, uuid, text, date);

create or replace function public.assign_task(
  p_task_id      uuid,
  p_assignee     uuid,
  p_priority     text default null,
  p_due_on       date default null,
  p_instructions text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task         public.tasks;
  v_role         public.user_role;
  v_active       boolean;
  v_status       public.account_status;
  v_instructions text;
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

  v_instructions := coalesce(
    nullif(btrim(coalesce(p_instructions, '')), ''),
    v_task.work_instructions
  );

  if v_instructions is null then
    raise exception 'Tell the worker what to do.';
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
     set assigned_to       = p_assignee,
         assigned_by       = auth.uid(),
         assigned_at       = now(),
         work_instructions = v_instructions,
         priority          = coalesce(p_priority, v_task.priority, 'medium'),
         due_on            = p_due_on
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

revoke all on function public.assign_task(uuid, uuid, text, date, text) from public;
grant execute on function public.assign_task(uuid, uuid, text, date, text)
  to authenticated, service_role;


-- Ask PostgREST to pick up the new columns and function signatures.
notify pgrst, 'reload schema';


-- ---------------------------------------------------------------------------
-- 5. Quick check after running
--
-- select table_name, column_name from information_schema.columns
--  where table_schema = 'public'
--    and column_name = 'work_instructions'
--  order by table_name;                                  -- expect 2 rows
--
-- select proname, pg_get_function_identity_arguments(oid)
--   from pg_proc
--  where proname in ('assign_remediation', 'assign_task', 'create_task')
--  order by proname;        -- each should end with "text" (the instruction)
-- ---------------------------------------------------------------------------
