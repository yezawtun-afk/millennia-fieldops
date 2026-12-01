-- ============================================================================
-- Millennia FieldOps - 18_profile_permissions.sql
-- Account details become reviewer-managed. Run this AFTER 17_work_instructions.
--
-- Who may change a profile row:
--   * administrators: anyone (roles, approval, activation);
--   * supervisors:    field workers only, and only name and phone;
--   * everybody else: nothing, including their own row.
--
-- The phone number is also the sign-in identity. The web Accounts page changes
-- it through a server action so the hidden Auth email is rewritten at the same
-- time; this file only decides who the database will accept an update from.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Replace the self-service and admin-only update policies.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_update_own on public.profiles;
drop policy if exists profiles_update_admin on public.profiles;
drop policy if exists profiles_update_reviewer on public.profiles;

-- A supervisor may only touch rows that are field workers, and the WITH CHECK
-- makes sure the row stays a field worker: promoting someone is an
-- administrator decision. Administrators pass either branch.
create policy profiles_update_reviewer on public.profiles
  for update to authenticated
  using (
    public.is_admin()
    or (public.is_reviewer() and role = 'field_worker')
  )
  with check (
    public.is_admin()
    or (public.is_reviewer() and role = 'field_worker')
  );

-- ---------------------------------------------------------------------------
-- 2. Tighten the column guard.
--    - administrators keep every column;
--    - supervisors keep full_name and phone on a field-worker row;
--    - anyone else has every column restored to its old value.
--
-- The function is repeated here in full because `create or replace function`
-- replaces the whole body, and this database may only be patched by running
-- the new numbered file.
-- ---------------------------------------------------------------------------
create or replace function public.protect_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Trusted contexts (SQL editor, service role, the dashboard) have no
  -- end-user identity, so column protection only applies to signed-in users.
  -- Without this, even an administrator could not fix roles from the SQL
  -- editor, because auth.uid() is null there and is_admin() is therefore false.
  if auth.uid() is null then
    return new;
  end if;

  -- profiles: block self-promotion and reviewer overreach
  if tg_table_name = 'profiles' then
    if public.is_admin() then
      return new;
    end if;

    -- Role, approval and login identity are never a supervisor decision.
    new.role := old.role;
    new.is_active := old.is_active;
    new.status := old.status;
    new.email := old.email;
    new.requested_at := old.requested_at;
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
    new.decision_note := old.decision_note;

    -- A supervisor may correct a field worker's name and number. Everyone
    -- else keeps their own name as it is.
    if not (public.is_reviewer() and old.role = 'field_worker') then
      new.full_name := old.full_name;
      new.phone := old.phone;
    end if;

    return new;
  end if;

  -- records
  if tg_table_name = 'records' then
    new.submitted_by := old.submitted_by;
    new.created_at := old.created_at;

    if not public.is_reviewer() then
      -- A field worker editing their own pending record keeps review fields fixed.
      new.status := old.status;
      new.supervisor_feedback := old.supervisor_feedback;
      new.reviewed_by := old.reviewed_by;
      new.reviewed_at := old.reviewed_at;
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profiles_columns on public.profiles;
create trigger protect_profiles_columns
  before update on public.profiles
  for each row execute function public.protect_columns();
