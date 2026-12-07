-- ============================================================================
-- Millennia FieldOps - 07_demo_data.sql
-- Rebuilds the demo: 70 records from 1 Nov to 8 Dec, spread across both sites,
-- both field workers, and the full review / repair loop.
--
-- >>> WARNING: this DELETES every record and notification first.
-- >>> Tasks and the activity log are left alone. Do not run on real data.
--
-- Before running:
--   1. 01..18 already run (tables, zones, jobs, tasks, work instructions).
--   2. At least one approved field worker and one approved supervisor/admin.
--      The demo accounts worker@ / supervisor@ / admin@ are preferred when
--      present, but the script adapts to whatever approved accounts exist.
--
-- Photos stay empty on purpose: a made-up storage path would only show a
-- broken image. Run this file on its own for a fresh demo. 14_inti_campus.sql
-- is already covered by the INTI records below; running it afterwards would
-- delete those ten (with their notifications and job state) and insert ten
-- fresh unreviewed ones, so treat that as a reset, not a refresh.
--
-- Expect "Success. No rows returned" at the end.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Fail early and clearly, before anything is deleted.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from public.profiles
    where role = 'field_worker' and is_active and status = 'approved'
  ) then
    raise exception 'No approved field worker. Sign up in the app, approve the account, then run this file again.';
  end if;

  if not exists (
    select 1 from public.profiles
    where role in ('supervisor', 'admin') and is_active and status = 'approved'
  ) then
    raise exception 'No approved supervisor or admin, so records cannot be reviewed. Approve one first.';
  end if;

  if not exists (select 1 from public.zones) then
    raise exception 'No zones. Run 05_seed.sql first (add 14_inti_campus.sql only if you want the campus zones and are not using this file for the campus records).';
  end if;
end $$;

-- Same random set on every run on the same data.
select setseed(0.4242);

-- The temp tables below are rebuilt on every run; hide the harmless
-- "does not exist, skipping" notices from the SQL editor output.
set client_min_messages = warning;

delete from public.notifications;
delete from public.records;

-- ---------------------------------------------------------------------------
-- 1. People. The demo worker gets 4 of every 7 records; other approved field
--    workers share the remaining 3. Reviewers alternate, so the supervisor and
--    the admin both build a history.
-- ---------------------------------------------------------------------------
drop table if exists pg_temp.demo_workers;
create temp table demo_workers as
select
  id,
  full_name,
  row_number() over (
    order by (email = 'worker@millennia.my') desc, created_at
  ) as wn,
  count(*) over () as wc
from public.profiles
where role = 'field_worker' and is_active and status = 'approved';

drop table if exists pg_temp.demo_reviewers;
create temp table demo_reviewers as
select
  id,
  full_name,
  row_number() over (
    order by (email = 'admin@millennia.my') desc,
             (email = 'supervisor@millennia.my') desc,
             created_at
  ) as rn,
  count(*) over () as rc
from public.profiles
where role in ('supervisor', 'admin') and is_active and status = 'approved';

-- ---------------------------------------------------------------------------
-- 2. Zones. The five village zones get 12 records each and the three INTI
--    zones 4 / 3 / 3, so the total is exactly 70. Slots are interleaved by
--    zone, which guarantees every zone has a report in the last week.
-- ---------------------------------------------------------------------------
drop table if exists pg_temp.demo_zones;
create temp table demo_zones as
select
  id, name, center_lat, center_lng, radius_m,
  case when name like 'INTI %' then 'campus' else 'village' end as site,
  row_number() over (order by name) as zn,
  row_number() over (partition by (name like 'INTI %') order by name) as site_rank
from public.zones;

drop table if exists pg_temp.demo_slots;
create temp table demo_slots as
with campus as (select count(*) as c from demo_zones where site = 'campus')
select
  z.id, z.name, z.center_lat, z.center_lng, z.radius_m,
  g.slot,
  (row_number() over (order by g.slot, z.zn))::int as n
from demo_zones z
cross join lateral generate_series(
  1,
  case
    when z.site = 'campus' then
      case
        when (select c from campus) <= 1 then 10
        when (select c from campus) = 2 then 5
        when z.site_rank = 1 then 4
        else 3
      end
    else
      case when (select c from campus) = 0 then 14 else 12 end
  end
) g(slot);

delete from demo_slots where n > 70;

-- ---------------------------------------------------------------------------
-- 3. One stable random value per row, then the record itself.
-- ---------------------------------------------------------------------------
drop table if exists pg_temp.demo_randoms;
create temp table demo_randoms as
select
  n,
  random() as r_time,
  random() as r_lat,
  random() as r_lng,
  random() as r_value,
  random() as r_feedback,
  random() as r_review,
  random() as r_day,
  random() as r_detail
from generate_series(1, 70) as g(n);

drop table if exists pg_temp.demo_picks;
create temp table demo_picks as
with settings as (
  select
    case
      when current_date < make_date(extract(year from current_date)::int, 11, 1)
        then extract(year from current_date)::int - 1
      else extract(year from current_date)::int
    end as wy
),
people as (
  select
    (select array_agg(id order by wn) from demo_workers) as worker_ids,
    (select count(*) from demo_workers) as worker_count,
    (select array_agg(id order by rn) from demo_reviewers) as reviewer_ids,
    (select count(*) from demo_reviewers) as reviewer_count,
    (select id from demo_workers where wn = 1) as demo_worker
),
base as (
  select
    s.n,
    s.id as zone_id,
    s.name as zone_name,
    s.center_lat,
    s.center_lng,
    s.radius_m,
    r.r_time,
    r.r_lat,
    r.r_lng,
    r.r_value,
    r.r_feedback,
    r.r_review,
    r.r_day,
    r.r_detail,
    (case (s.n - 1) % 3
       when 0 then 'flora'
       when 1 then 'soil_water'
       else 'hazard'
     end)::public.record_type as rtype,
    case
      when p.worker_count = 1 then p.worker_ids[1]
      when (s.n - 1) % 7 < 4 then p.worker_ids[1]
      else p.worker_ids[1 + 1 + (((s.n - 1) % 7 - 4) % (p.worker_count - 1))]
    end as submitted_by,
    p.worker_ids,
    p.worker_count,
    p.reviewer_ids,
    p.reviewer_count,
    p.demo_worker
  from demo_slots s
  join demo_randoms r on r.n = s.n
  cross join people p
),
dated as (
  select
    b.*,
    make_date((select wy from settings), 11, 1) as window_start,
    make_date((select wy from settings), 12, 8) as window_end,
    least(current_date, make_date((select wy from settings), 12, 8)) as anchor
  from base b
),
slotted as (
  select
    d.*,
    case
      when d.n <= 3 then 0
      when d.n <= 13 then 1 + (floor(d.r_day * 6))::int
      when d.n <= 22 then 8 + (floor(d.r_day * 7))::int
      when d.n = 23 then (d.anchor - d.window_start)
      else 16 + (floor(d.r_day * greatest((d.anchor - d.window_start) - 15, 1)))::int
    end as days_ago
  from dated d
),
observed as (
  select
    s.*,
    least(
      (
        greatest(s.anchor - s.days_ago, s.window_start)
          + time '09:00'
          + (s.r_time * interval '8 hours')
      ) at time zone 'Asia/Kuala_Lumpur',
      now() - interval '10 minutes'
    ) as observed_at
  from slotted s
),
ranked as (
  select
    o.*,
    row_number() over (order by o.observed_at desc, o.n) as age_rank
  from observed o
),
statused as (
  select
    r.*,
    (case
      when r.age_rank <= 11 or r.age_rank = 60 then 'pending'
      when r.age_rank in (15, 19, 23, 27, 31, 35, 39, 43, 47, 51) then 'rejected'
      else 'approved'
    end)::public.record_status as rstatus
  from ranked r
),
reviewed as (
  select
    s.*,
    case
      when s.rstatus = 'pending' then null
      else s.reviewer_ids[1 + ((s.n - 1) % s.reviewer_count)]
    end as reviewed_by,
    case
      when s.rstatus = 'pending' then null
      else least(
        s.observed_at + interval '4 hours' + (s.r_review * interval '40 hours'),
        now() - interval '30 minutes'
      )
    end as reviewed_at,
    case
      when s.rstatus = 'rejected' then
        case s.rtype
          when 'flora' then 'The photo does not show enough of the leaves to confirm the species - please re-capture and note the plot.'
          when 'soil_water' then 'That reading looks like a transcription slip - please re-test and add the unit.'
          else 'Please re-pin this on the map and add a photo of the full extent.'
        end
      when s.rstatus = 'approved' then
        case
          when s.r_feedback < 0.5 then 'Checked on site - looks right. Keep an eye on it.'
          else 'Approved. Thank you for the clear notes.'
        end
      else null
    end as feedback
  from statused s
),
approved_ranked as (
  select
    r.*,
    row_number() over (
      partition by (r.rstatus = 'approved')
      order by r.observed_at desc, r.n
    ) as approved_rank
  from reviewed r
),
staged as (
  select
    r.*,
    case
      when r.rstatus <> 'approved' then null
      when r.approved_rank <= 2 then 'unassigned'
      when r.approved_rank <= 8 then 'in_repair'
      when r.approved_rank <= 14 then 'verify'
      when r.approved_rank <= 22 then 'in_repair'
      when r.approved_rank <= 30 then 'closed'
      when r.approved_rank <= 38 then 'unassigned'
      when r.approved_rank <= 41 then 'reopened'
      else 'closed'
    end as job_stage
  from approved_ranked r
),
stage_ranked as (
  select
    s.*,
    (row_number() over (
      partition by s.job_stage
      order by s.observed_at desc, s.n
    ))::int as stage_rank
  from staged s
),
assigned as (
  select
    s.*,
    case
      when s.job_stage in ('in_repair', 'verify', 'closed', 'reopened')
        then least(
          s.reviewed_at + interval '2 hours' + (s.r_review * interval '18 hours'),
          now() - interval '20 minutes'
        )
      else null
    end as assigned_at,
    case
      when s.job_stage = 'reopened'
        then least(
          s.reviewed_at + interval '2 days' + (s.r_value * interval '3 days'),
          now() - interval '2 days'
        )
      else null
    end as prev_completed
  from stage_ranked s
),
final as (
  select
    a.*,
    gen_random_uuid() as record_id,
    (row_number() over (partition by a.zone_id, a.rtype order by a.n))::int as plot_no,
    case a.rtype
      when 'flora' then
        (array['Dicranopteris linearis', 'Melastoma malabathricum', 'Nephrolepis biserrata',
               'Imperata cylindrica', 'Macaranga tanarius', 'Ficus fistulosa'])[1 + (floor(a.r_detail * 6))::int]
      else null
    end as species_name,
    case a.rtype
      when 'flora' then (array['Seedling', 'Sapling', 'Mature'])[1 + (floor(a.r_detail * 3))::int]
      else null
    end as growth_stage,
    case a.rtype
      when 'flora' then (array['Healthy', 'Stressed', 'Diseased', 'Dying', 'Dead'])[1 + (floor(a.r_detail * 5))::int]
      else null
    end as health_condition,
    case a.rtype
      when 'flora' then 4 + (floor(a.r_detail * 40))::int
      else null
    end as estimated_count,
    case a.rtype
      when 'hazard' then
        (array['Fallen debris', 'Eroded ground', 'Blocked drainage', 'Silt runoff', 'Rockfall risk'])[1 + (floor(a.r_detail * 5))::int]
      else null
    end as hazard_type,
    case a.rtype
      when 'hazard' then
        (array['low', 'medium', 'critical']::public.hazard_severity[])[1 + (floor(a.r_detail * 3))::int]
      else null
    end as severity,
    case a.rtype
      when 'soil_water' then
        (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int]
      else null
    end as reading_type,
    case
      when a.rtype <> 'soil_water' then null
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'pH'
        then round((5.2 + a.r_value * 2.2)::numeric, 2)
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Moisture'
        then round((18 + a.r_value * 55)::numeric, 1)
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Water level'
        then round((0.10 + a.r_value * 1.4)::numeric, 2)
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Turbidity'
        then round((4 + a.r_value * 60)::numeric, 1)
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Temperature'
        then round((25 + a.r_value * 7)::numeric, 1)
      else round((0.2 + a.r_value * 2.5)::numeric, 2)
    end as reading_value,
    case
      when a.rtype <> 'soil_water' then null
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'pH' then 'pH'
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Moisture' then '%'
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Water level' then 'm'
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Turbidity' then 'NTU'
      when (array['pH', 'Moisture', 'Water level', 'Turbidity', 'Temperature', 'Soil depth'])[1 + (floor(a.r_detail * 6))::int] = 'Temperature' then 'C'
      else 'm'
    end as reading_unit
  from assigned a
),
looped as (
  select
    f.*,
    case
      when f.job_stage = 'verify'
        then least(f.assigned_at + interval '1 day' + (f.r_value * interval '2 days'), now() - interval '3 hours')
      when f.job_stage = 'closed'
        then least(f.assigned_at + interval '2 days' + (f.r_value * interval '4 days'), now() - interval '6 hours')
      else null
    end as completed_at,
    case
      when f.job_stage = 'closed'
        then least(
          least(f.assigned_at + interval '2 days' + (f.r_value * interval '4 days'), now() - interval '6 hours')
            + interval '4 hours',
          now() - interval '2 hours'
        )
      else null
    end as closed_at,
    case
      when f.job_stage = 'reopened'
        then least(f.prev_completed + interval '6 hours' + (f.r_review * interval '18 hours'), now() - interval '1 hour')
      else null
    end as reopened_at,
    case
      when f.job_stage = 'reopened' then
        case f.rtype
          when 'flora' then 'The regrowth was only partly cleared - please finish the plot line and send a photo.'
          when 'soil_water' then 'The reading is still outside the usual range - re-test at the same point and note the conditions.'
          else 'The obstruction is still there after the last attempt - clear the full length and photograph the outlet.'
        end
      else null
    end as reopen_reason
  from final f
)
select
  l.*,
  case l.rtype
    when 'flora' then 'Flora survey - ' || l.species_name || ' at ' || l.zone_name || ' (plot ' || l.plot_no || ')'
    when 'soil_water' then 'Water quality reading - ' || l.reading_type || ' at ' || l.zone_name || ' (sample ' || l.plot_no || ')'
    else 'Hazard check - ' || l.hazard_type || ' at ' || l.zone_name || ' (check ' || l.plot_no || ')'
  end as title,
  case l.rtype
    when 'flora' then
      'Seen while walking the regular transect. ' ||
      (array['Patch is spreading along the drainage line.',
             'New growth after the weekend rain.',
             'Some leaves browsed but the stems are healthy.',
             'Dense stand under the shade trees.',
             'The cleared line is holding well.'])[1 + (l.n % 5)]
    when 'soil_water' then
      'Sample taken at the usual point. ' ||
      (array['After two dry days.',
             'After overnight rain.',
             'Water is clear with little silt.',
             'Re-tested the same spot as last week.',
             'Reading taken below the outlet.'])[1 + (l.n % 5)]
    else
      'Observed on the routine walk. ' ||
      (array['Access track is muddy but passable.',
             'Follow-up needed with the site team.',
             'Nothing unusual beyond what is noted.',
             'Cut vegetation was piled nearby.',
             'Please check before the next rain.'])[1 + (l.n % 5)]
  end as notes,
  case
    when l.job_stage = 'in_repair' and l.stage_rank >= 11
      then least(l.assigned_at::date + 3, current_date - 1)
    when l.job_stage = 'in_repair' and l.stage_rank <= 6
      then current_date + 1 + (l.stage_rank % 4)
    when l.job_stage = 'in_repair'
      then current_date + 6 + (l.stage_rank % 3)
    when l.job_stage = 'reopened'
      then current_date + 2
    when l.job_stage = 'verify'
      then current_date + 2
    when l.job_stage = 'closed'
      then l.completed_at::date - 1
    else null
  end as due_on,
  case
    when l.job_stage is null then null
    when l.rtype = 'hazard' then
      case l.severity
        when 'critical' then 'high'
        when 'medium' then 'medium'
        else 'low'
      end
    when l.stage_rank % 3 = 0 then 'high'
    when l.stage_rank % 3 = 1 then 'medium'
    else 'low'
  end as priority,
  case
    when l.job_stage in ('in_repair', 'verify', 'closed', 'reopened') then l.submitted_by
    else null
  end as assigned_to,
  case
    when l.job_stage in ('in_repair', 'verify', 'closed', 'reopened') then l.reviewed_by
    else null
  end as assigned_by,
  case
    when l.job_stage in ('verify', 'closed') then l.submitted_by
    else null
  end as completed_by,
  case
    when l.job_stage in ('verify', 'closed') then
      case l.rtype
        when 'flora' then 'Cut the regrowth back to the plot line and cleared the access path.'
        when 'soil_water' then 'Re-tested after a dry day; the reading is back within the usual range.'
        else 'Cleared the blockage and checked that water flows freely again.'
      end
    else null
  end as completion_note,
  case
    when l.job_stage = 'closed' then l.reviewed_by
    else null
  end as closed_by,
  case
    when l.job_stage = 'closed' then 'Checked after the work - looks clear and safe.'
    else null
  end as close_note,
  case
    when l.job_stage = 'reopened' then
      jsonb_build_array(jsonb_build_object(
        'note', 'First attempt: cleared what was visible from the road.',
        'photos', '[]'::jsonb,
        'completed_at', l.prev_completed,
        'completed_by', l.submitted_by,
        'close_note', null,
        'closed_at', null,
        'reason', l.reopen_reason
      ))
    else '[]'::jsonb
  end as previous_attempts,
  case
    when l.job_stage in ('in_repair', 'verify', 'closed', 'reopened') then
      case l.rtype
        when 'flora' then 'Return to the plot, clear the regrowth from the marked line, and photograph the cleared edge.'
        when 'soil_water' then 'Re-test at the same point after a dry day, record the unit, and photograph the sample.'
        else 'Clear the obstruction, make the area safe, and send a photo of the finished work.'
      end
    else null
  end as work_instructions
from looped l;

-- ---------------------------------------------------------------------------
-- 4. Insert the records.
-- ---------------------------------------------------------------------------
insert into public.records (
  id, type, title, zone_id, observed_date, latitude, longitude, photos, notes, status,
  supervisor_feedback,
  species_name, growth_stage, health_condition, estimated_count,
  hazard_type, severity,
  reading_type, reading_value, reading_unit,
  submitted_by, reviewed_by, reviewed_at, created_at,
  assigned_to, assigned_by, assigned_at, priority, due_on,
  completed_at, completed_by, completion_note, completion_photos,
  closed_at, closed_by, close_note, reopened_at, reopen_reason, previous_attempts,
  work_instructions
)
select
  p.record_id,
  p.rtype,
  p.title,
  p.zone_id,
  p.observed_at,
  p.center_lat + (p.r_lat - 0.5) * (p.radius_m / 110574.0) * 1.5,
  p.center_lng + (p.r_lng - 0.5) * (p.radius_m / (111320.0 * cos(radians(p.center_lat)))) * 1.5,
  '[]'::jsonb,
  p.notes,
  p.rstatus,
  p.feedback,
  p.species_name,
  p.growth_stage,
  p.health_condition,
  p.estimated_count,
  p.hazard_type,
  p.severity,
  p.reading_type,
  p.reading_value,
  p.reading_unit,
  p.submitted_by,
  p.reviewed_by,
  p.reviewed_at,
  p.observed_at,
  p.assigned_to,
  p.assigned_by,
  p.assigned_at,
  p.priority,
  p.due_on,
  case
    when p.job_stage = 'verify' and p.stage_rank = 1 and p.submitted_by = p.demo_worker
      then now() - interval '2 hours'
    when p.job_stage = 'closed' and p.stage_rank = 1 and p.submitted_by = p.demo_worker
      then now() - interval '5 hours'
    else p.completed_at
  end,
  p.completed_by,
  p.completion_note,
  '[]'::jsonb,
  case
    when p.job_stage = 'closed' and p.stage_rank = 1 and p.submitted_by = p.demo_worker
      then now() - interval '2 hours'
    else p.closed_at
  end,
  p.closed_by,
  p.close_note,
  p.reopened_at,
  p.reopen_reason,
  p.previous_attempts,
  p.work_instructions
from demo_picks p;

-- Make sure the demo worker has one job awaiting verification today and one
-- closed today, so Home and the verification queue both look current.
with pick as (
  select id
  from public.records
  where status = 'approved'
    and completed_at is not null
    and closed_at is null
    and submitted_by = (select id from demo_workers where wn = 1)
  order by observed_date desc
  limit 1
)
update public.records r
set completed_at = now() - interval '2 hours',
    due_on = current_date + 2
from pick
where r.id = pick.id;

with pick as (
  select id
  from public.records
  where status = 'approved'
    and closed_at is not null
    and submitted_by = (select id from demo_workers where wn = 1)
  order by observed_date desc
  limit 1
)
update public.records r
set completed_at = now() - interval '5 hours',
    closed_at = now() - interval '2 hours'
from pick
where r.id = pick.id;

-- ---------------------------------------------------------------------------
-- 5. Notifications. Every reviewed record, assignment, close and send-back
--    gets one message. The newest six per person stay unread so the bell shows
--    a badge.
-- ---------------------------------------------------------------------------
insert into public.notifications (user_id, record_id, message, kind, created_at)
select
  r.submitted_by,
  r.id,
  'Your record "' || r.title || '" was ' || r.status::text || '.',
  'review',
  r.reviewed_at + interval '1 minute'
from public.records r
where r.status <> 'pending'
union all
select
  r.submitted_by,
  r.id,
  'You were assigned "' || r.title || '". Open To do to finish it.',
  'assignment',
  r.assigned_at
from public.records r
where r.assigned_to is not null
union all
select
  coalesce(r.completed_by, r.assigned_to),
  r.id,
  'Your work on "' || r.title || '" was verified. The task is closed.',
  'review',
  r.closed_at + interval '1 minute'
from public.records r
where r.closed_at is not null
union all
select
  r.assigned_to,
  r.id,
  'Your work on "' || r.title || '" was sent back: ' || r.reopen_reason,
  'review',
  r.reopened_at + interval '1 minute'
from public.records r
where r.reopened_at is not null;

update public.notifications n
set read_at = least(n.created_at + interval '6 hours', now() - interval '5 minutes')
where n.read_at is null
  and n.id not in (
    select id
    from (
      select id, row_number() over (partition by user_id order by created_at desc, id) as rn
      from public.notifications
    ) ranked
    where rn <= 6
  );

-- ---------------------------------------------------------------------------
-- Quick checks after running:
--
--   select status, count(*) from public.records group by status;
--   select min(observed_date), max(observed_date) from public.records;
--   select p.full_name, count(*) from public.records r
--     join public.profiles p on p.id = r.submitted_by
--     group by p.full_name order by 2 desc;
--   select p.full_name, count(*) from public.records r
--     join public.profiles p on p.id = r.reviewed_by
--     group by p.full_name order by 2 desc;
--   select count(*) filter (where assigned_to is not null and completed_at is null) as in_repair,
--          count(*) filter (where completed_at is not null and closed_at is null) as verify,
--          count(*) filter (where closed_at is not null) as closed,
--          count(*) filter (where due_on < current_date and closed_at is null) as overdue
--     from public.records where status = 'approved';
--   select user_id, count(*) filter (where read_at is null) as unread
--     from public.notifications group by user_id;
-- ---------------------------------------------------------------------------
