-- Rolling focus-trick rotation and fundamental (meta-skill) rotation.
-- Apply after skate-training.sql. Safe to re-run.
--
-- Data safety: this file never updates or deletes practice sessions, set results,
-- progression stages, trick/stance progress or progression history. The only
-- existing rows it touches are cycles, and only when the app first starts the
-- rotation (start_skate_rotation): draft cycles and never-logged active blocks
-- are deleted; an active block with logged sessions is marked completed so its
-- history is kept.

-- 1. Catalogue: BS Bigspin (practised in Nollie stance as "BS Nollie Bigspin").
insert into public.skate_tricks (family_id, name, sort_order)
values ('flatground', 'BS Bigspin', 8)
on conflict (family_id, name) do nothing;

insert into public.skate_trick_stance_eligibility (user_id, trick_id, stance_id)
select settings.user_id, trick.id, stance.id
from public.skate_training_settings settings
cross join public.skate_tricks trick
cross join public.skate_stances stance
where trick.family_id = 'flatground' and trick.name = 'BS Bigspin'
on conflict (user_id, trick_id, stance_id) do nothing;

insert into public.skate_trick_stance_progress (user_id, trick_id, stance_id)
select settings.user_id, trick.id, stance.id
from public.skate_training_settings settings
cross join public.skate_tricks trick
cross join public.skate_stances stance
where trick.family_id = 'flatground' and trick.name = 'BS Bigspin'
on conflict (user_id, trick_id, stance_id) do nothing;

-- 2. Cycles: a rotation is a long-lived cycle that never completes and has no meta-skill.
alter table public.skate_cycles
  add column if not exists mode text not null default 'block';
alter table public.skate_cycles
  drop constraint if exists skate_cycles_mode_check;
alter table public.skate_cycles
  add constraint skate_cycles_mode_check check (mode in ('block', 'rotation'));
alter table public.skate_cycles
  alter column meta_skill_id drop not null;

-- 3. Focus tricks: an ordered list; each focus trick has 1-3 trick/stance variants.
create table if not exists public.skate_focus_tricks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  position integer not null check (position > 0),
  times_practiced integer not null default 0 check (times_practiced >= 0),
  created_at timestamptz not null default now()
);
create index if not exists skate_focus_tricks_user_position
  on public.skate_focus_tricks (user_id, position, id);

create table if not exists public.skate_focus_trick_variants (
  focus_trick_id uuid not null references public.skate_focus_tricks(id) on delete cascade,
  trick_id uuid not null references public.skate_tricks(id) on delete restrict,
  stance_id text not null references public.skate_stances(id) on delete restrict,
  sort_order integer not null check (sort_order > 0),
  primary key (focus_trick_id, trick_id, stance_id)
);

-- 4. Rotation pointers: the last used (position, id) of each list. The next item is
-- the first one after that tuple, wrapping to the start. Positions rather than
-- indexes, so adding or removing items never resets or skips the rotation.
create table if not exists public.skate_rotation_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_focus_position integer,
  last_focus_id uuid,
  last_fundamental_sort_order integer,
  last_fundamental_id uuid,
  updated_at timestamptz not null default now()
);

-- 5. Sessions remember their fundamental and where the rotation continues afterwards.
alter table public.skate_cycle_sessions
  add column if not exists fundamental_id uuid
  references public.skate_meta_skills(id) on delete set null;
alter table public.skate_cycle_sessions
  add column if not exists fundamental_name_snapshot text;
alter table public.skate_cycle_sessions
  add column if not exists fundamental_sort_order integer;
alter table public.skate_cycle_sessions
  add column if not exists rotation_focus_position integer;
alter table public.skate_cycle_sessions
  add column if not exists rotation_focus_id uuid;

-- 6. Assignments: which focus trick they belong to and which of the 3 sets they own.
alter table public.skate_cycle_session_tricks
  add column if not exists focus_trick_id uuid
  references public.skate_focus_tricks(id) on delete set null;
alter table public.skate_cycle_session_tricks
  add column if not exists set_numbers smallint[];
alter table public.skate_cycle_session_tricks
  drop constraint if exists skate_cycle_session_tricks_set_numbers_check;
alter table public.skate_cycle_session_tricks
  add constraint skate_cycle_session_tricks_set_numbers_check check (
    set_numbers is null
    or (cardinality(set_numbers) between 1 and 3 and set_numbers <@ array[1, 2, 3]::smallint[])
  );
-- Two sides of one focus trick share a slot (e.g. BS and FS 50-50, both Regular).
alter table public.skate_cycle_session_tricks
  drop constraint if exists skate_cycle_session_tricks_session_superset_slot_stance_key;
alter table public.skate_cycle_session_tricks
  drop constraint if exists skate_cycle_session_tricks_session_slot_combination_key;
alter table public.skate_cycle_session_tricks
  add constraint skate_cycle_session_tricks_session_slot_combination_key
  unique (cycle_session_id, superset, slot_number, stance_id, trick_id);

-- 7. Row Level Security: reads only; all writes go through the functions below.
alter table public.skate_focus_tricks enable row level security;
alter table public.skate_focus_trick_variants enable row level security;
alter table public.skate_rotation_state enable row level security;

drop policy if exists "Users read their skate focus tricks" on public.skate_focus_tricks;
create policy "Users read their skate focus tricks"
  on public.skate_focus_tricks for select using (auth.uid() = user_id);

drop policy if exists "Users read their skate focus trick variants" on public.skate_focus_trick_variants;
create policy "Users read their skate focus trick variants"
  on public.skate_focus_trick_variants for select using (
    exists (
      select 1 from public.skate_focus_tricks focus
      where focus.id = focus_trick_id and focus.user_id = auth.uid()
    )
  );

drop policy if exists "Users read their skate rotation state" on public.skate_rotation_state;
create policy "Users read their skate rotation state"
  on public.skate_rotation_state for select using (auth.uid() = user_id);

grant select on public.skate_focus_tricks, public.skate_focus_trick_variants,
  public.skate_rotation_state to authenticated;

-- 8. Internal helpers.

-- Focus tricks in rotation order, starting after the stored pointer.
create or replace function public.skate_rotation_focus_queue(p_user_id uuid)
returns table (focus_trick_id uuid, focus_position integer, queue_order bigint)
language sql
stable
security definer
set search_path = public
as $$
  with state as (
    select last_focus_position, last_focus_id
    from public.skate_rotation_state
    where user_id = p_user_id
  ),
  ordered as (
    select
      focus.id,
      focus.position,
      case
        when state.last_focus_position is null
          or (focus.position, focus.id) > (state.last_focus_position, state.last_focus_id)
          then 0
        else 1
      end as lap
    from public.skate_focus_tricks focus
    left join state on true
    where focus.user_id = p_user_id
      and exists (
        select 1 from public.skate_focus_trick_variants variant
        where variant.focus_trick_id = focus.id
      )
  )
  select id, position, row_number() over (order by lap, position, id)
  from ordered
  order by lap, position, id;
$$;

create or replace function public.seed_default_skate_focus_tricks(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item record;
  new_focus_id uuid;
  inserted_variants integer;
begin
  if exists (select 1 from public.skate_focus_tricks where user_id = p_user_id) then
    return;
  end if;

  for item in
    select seed.position, seed.name, seed.variants
    from (values
      (1, 'Heelflip', '[["flatground","Heelflip","Regular"]]'::jsonb),
      (2, 'Kickflip', '[["flatground","Kickflip","Regular"]]'::jsonb),
      (3, '180', '[["flatground","BS 180","Regular"],["flatground","FS 180","Regular"]]'::jsonb),
      (4, 'Nollie Heelflip', '[["flatground","Heelflip","Nollie"]]'::jsonb),
      (5, 'BS Nollie Bigspin', '[["flatground","BS Bigspin","Nollie"]]'::jsonb),
      (6, '50-50', '[["grinds","BS 50-50","Regular"],["grinds","FS 50-50","Regular"]]'::jsonb),
      (7, 'Nosegrind', '[["grinds","BS Nosegrind","Regular"],["grinds","FS Nosegrind","Regular"]]'::jsonb),
      (8, '5-0 Grind', '[["grinds","BS 5-0","Regular"],["grinds","FS 5-0","Regular"]]'::jsonb),
      (9, 'Crook', '[["grinds","BS Crook","Regular"],["grinds","FS Crook","Regular"]]'::jsonb),
      (10, 'FS Smith', '[["grinds","FS Smith","Regular"]]'::jsonb),
      (11, 'BS Boardslide', '[["slides","BS Boardslide","Regular"]]'::jsonb),
      (12, 'BS Noseslide', '[["slides","BS Noseslide","Regular"]]'::jsonb),
      (13, 'FS Boardslide', '[["slides","FS Boardslide","Regular"]]'::jsonb),
      (14, 'FS Noseslide', '[["slides","FS Noseslide","Regular"]]'::jsonb),
      (15, 'Manual', '[["manuals","Manual","Regular"]]'::jsonb),
      (16, 'Nosemanual', '[["manuals","Nosemanual","Regular"]]'::jsonb),
      (17, 'Disaster', '[["transition","Disaster","Regular"]]'::jsonb),
      (18, '5-0 Stall', '[["transition","5-0","Regular"]]'::jsonb)
    ) as seed(position, name, variants)
    order by seed.position
  loop
    insert into public.skate_focus_tricks (user_id, name, position)
    values (p_user_id, item.name, item.position)
    returning id into new_focus_id;

    insert into public.skate_focus_trick_variants (focus_trick_id, trick_id, stance_id, sort_order)
    select new_focus_id, trick.id, variant.value ->> 2, variant.ordinality::integer
    from jsonb_array_elements(item.variants) with ordinality as variant(value, ordinality)
    join public.skate_tricks trick
      on trick.family_id = variant.value ->> 0
      and trick.name = variant.value ->> 1;
    get diagnostics inserted_variants = row_count;
    if inserted_variants <> jsonb_array_length(item.variants) then
      raise exception 'Catalogue trick missing for focus trick "%". Re-run skate-training.sql first.', item.name;
    end if;
  end loop;
end;
$$;

create or replace function public.validate_skate_rotation_results(
  p_cycle_session_id uuid,
  p_results jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  expected_tricks integer;
  supplied_tricks integer;
  distinct_tricks integer;
begin
  if jsonb_typeof(p_results) is distinct from 'array' then
    raise exception 'Session results must be an array.';
  end if;

  select count(*) into expected_tricks
  from public.skate_cycle_session_tricks assignment
  where assignment.cycle_session_id = p_cycle_session_id;

  select count(*), count(distinct result.assignment_id)
  into supplied_tricks, distinct_tricks
  from jsonb_to_recordset(p_results) as result(assignment_id uuid, sets jsonb);

  if supplied_tricks <> expected_tricks or distinct_tricks <> expected_tricks then
    raise exception 'Enter results for every scheduled trick exactly once.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_results) as result(assignment_id uuid, sets jsonb)
    left join public.skate_cycle_session_tricks assignment
      on assignment.id = result.assignment_id
      and assignment.cycle_session_id = p_cycle_session_id
    where assignment.id is null
       or assignment.set_numbers is null
       or jsonb_typeof(result.sets) is distinct from 'array'
       or jsonb_array_length(case
            when jsonb_typeof(result.sets) = 'array' then result.sets
            else '[]'::jsonb
          end) <> cardinality(assignment.set_numbers)
  ) then
    raise exception 'Each trick needs one result for each of its sets.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_results) as result(assignment_id uuid, sets jsonb)
    cross join lateral jsonb_array_elements(result.sets) as attempt(value)
    where attempt.value::text !~ '^[0-9]+$'
       or attempt.value::text::integer > 5
  ) then
    raise exception 'Landed attempts must be whole numbers from 0 to 5.';
  end if;
end;
$$;

-- 9. Public functions.

create or replace function public.start_skate_rotation()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  legacy_cycle record;
  rotation_cycle_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  if exists (
    select 1 from public.skate_cycles
    where user_id = current_user_id and status = 'active' and mode = 'rotation'
  ) then
    raise exception 'The rolling rotation is already active.';
  end if;

  -- Drafts never hold practice data.
  delete from public.skate_cycles
  where user_id = current_user_id and status = 'draft';

  for legacy_cycle in
    select cycle.id
    from public.skate_cycles cycle
    where cycle.user_id = current_user_id and cycle.status = 'active'
    for update
  loop
    if exists (
      select 1 from public.skate_practice_sessions practice
      where practice.cycle_id = legacy_cycle.id
    ) then
      -- Logged sessions reference this block; keep them by closing instead of deleting.
      update public.skate_cycles
      set status = 'completed', completed_at = now()
      where id = legacy_cycle.id;
    else
      delete from public.skate_cycles where id = legacy_cycle.id;
    end if;
  end loop;

  perform public.seed_default_skate_focus_tricks(current_user_id);

  insert into public.skate_rotation_state (user_id)
  values (current_user_id)
  on conflict (user_id) do nothing;

  insert into public.skate_cycles (
    user_id, meta_skill_id, mode, status, target_stage, sessions_per_week,
    eligible_combinations, confirmed_at
  )
  values (
    current_user_id, null, 'rotation', 'active', null, 3,
    (select count(*) from public.skate_focus_tricks where user_id = current_user_id),
    now()
  )
  returning id into rotation_cycle_id;

  return rotation_cycle_id;
end;
$$;

-- Focus tricks are managed per trick/stance from the trick list. A trick/stance can be in
-- at most one focus trick, and a focus trick links at most two of them (e.g. BS + FS).
drop function if exists public.save_skate_focus_trick(text, jsonb);
drop function if exists public.delete_skate_focus_trick(uuid);
drop function if exists public.move_skate_focus_trick(uuid, integer);

create or replace function public.refresh_skate_focus_trick_name(p_focus_trick_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  variant_names text[];
  variant_stances text[];
  base_name text;
  new_name text;
begin
  select array_agg(trick.name order by variant.sort_order), array_agg(variant.stance_id order by variant.sort_order)
  into variant_names, variant_stances
  from public.skate_focus_trick_variants variant
  join public.skate_tricks trick on trick.id = variant.trick_id
  where variant.focus_trick_id = p_focus_trick_id;
  if variant_names is null then return; end if;

  if cardinality(variant_names) = 1 then
    new_name := variant_names[1]
      || case when variant_stances[1] = 'Regular' then '' else ' (' || variant_stances[1] || ')' end;
  elsif variant_stances[1] = variant_stances[2]
    and variant_names[1] ~ '^(BS|FS) ' and variant_names[2] ~ '^(BS|FS) '
    and left(variant_names[1], 2) <> left(variant_names[2], 2)
    and substr(variant_names[1], 4) = substr(variant_names[2], 4) then
    -- "BS 50-50" + "FS 50-50" -> "50-50 (BS + FS)"
    base_name := substr(variant_names[1], 4);
    new_name := base_name || ' (BS + FS'
      || case when variant_stances[1] = 'Regular' then '' else ', ' || variant_stances[1] end || ')';
  else
    select string_agg(
      name || case when stance = 'Regular' then '' else ' (' || stance || ')' end,
      ' + ' order by ordinality
    )
    into new_name
    from unnest(variant_names, variant_stances) with ordinality as item(name, stance, ordinality);
  end if;

  update public.skate_focus_tricks set name = left(new_name, 80) where id = p_focus_trick_id;
end;
$$;

create or replace function public.set_skate_focus(
  p_trick_id uuid,
  p_stance_id text,
  p_focus boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  existing_focus_id uuid;
  new_focus_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  if p_focus is null
     or not exists (select 1 from public.skate_tricks where id = p_trick_id)
     or not exists (select 1 from public.skate_stances where id = p_stance_id) then
    raise exception 'Choose a valid trick and stance.';
  end if;
  -- Serialise focus changes per user so double taps cannot create duplicates.
  perform pg_advisory_xact_lock(hashtext('skate_focus:' || current_user_id::text));

  select variant.focus_trick_id into existing_focus_id
  from public.skate_focus_trick_variants variant
  join public.skate_focus_tricks focus on focus.id = variant.focus_trick_id
  where focus.user_id = current_user_id
    and variant.trick_id = p_trick_id
    and variant.stance_id = p_stance_id;

  if p_focus then
    if existing_focus_id is not null then return; end if;
    insert into public.skate_focus_tricks (user_id, name, position)
    values (
      current_user_id,
      'Focus trick',
      coalesce((select max(position) from public.skate_focus_tricks where user_id = current_user_id), 0) + 1
    )
    returning id into new_focus_id;
    insert into public.skate_focus_trick_variants (focus_trick_id, trick_id, stance_id, sort_order)
    values (new_focus_id, p_trick_id, p_stance_id, 1);
    perform public.refresh_skate_focus_trick_name(new_focus_id);
    return;
  end if;

  if existing_focus_id is null then return; end if;
  -- Logged sessions keep their trick/stance; only the focus link is removed.
  delete from public.skate_focus_trick_variants
  where focus_trick_id = existing_focus_id
    and trick_id = p_trick_id
    and stance_id = p_stance_id;
  if exists (select 1 from public.skate_focus_trick_variants where focus_trick_id = existing_focus_id) then
    update public.skate_focus_trick_variants set sort_order = 1 where focus_trick_id = existing_focus_id;
    perform public.refresh_skate_focus_trick_name(existing_focus_id);
  else
    delete from public.skate_focus_tricks where id = existing_focus_id;
  end if;
end;
$$;

create or replace function public.link_skate_focus_tricks(
  p_focus_trick_id uuid,
  p_partner_focus_trick_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  keeper record;
  absorbed record;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  if p_focus_trick_id is null or p_partner_focus_trick_id is null
     or p_focus_trick_id = p_partner_focus_trick_id then
    raise exception 'Choose two different focus tricks to link.';
  end if;
  perform pg_advisory_xact_lock(hashtext('skate_focus:' || current_user_id::text));

  if (
    select count(*)
    from public.skate_focus_tricks focus
    where focus.id in (p_focus_trick_id, p_partner_focus_trick_id)
      and focus.user_id = current_user_id
      and (select count(*) from public.skate_focus_trick_variants variant
           where variant.focus_trick_id = focus.id) = 1
  ) <> 2 then
    raise exception 'Only two unlinked focus tricks of yours can be linked.';
  end if;

  -- The one earlier in the rotation keeps its place; its side leads first.
  select id into keeper
  from public.skate_focus_tricks
  where id in (p_focus_trick_id, p_partner_focus_trick_id)
  order by position, id
  limit 1;
  select id into absorbed
  from public.skate_focus_tricks
  where id in (p_focus_trick_id, p_partner_focus_trick_id) and id <> keeper.id;

  update public.skate_focus_trick_variants
  set focus_trick_id = keeper.id, sort_order = 2
  where focus_trick_id = absorbed.id;
  delete from public.skate_focus_tricks where id = absorbed.id;
  perform public.refresh_skate_focus_trick_name(keeper.id);
end;
$$;

create or replace function public.unlink_skate_focus_trick(p_focus_trick_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  new_focus_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  perform pg_advisory_xact_lock(hashtext('skate_focus:' || current_user_id::text));
  if not exists (
    select 1 from public.skate_focus_tricks focus
    where focus.id = p_focus_trick_id
      and focus.user_id = current_user_id
      and (select count(*) from public.skate_focus_trick_variants variant
           where variant.focus_trick_id = focus.id) = 2
  ) then
    raise exception 'The linked focus trick was not found.';
  end if;

  -- The second side becomes its own focus trick at the end of the rotation.
  insert into public.skate_focus_tricks (user_id, name, position)
  values (
    current_user_id,
    'Focus trick',
    (select max(position) from public.skate_focus_tricks where user_id = current_user_id) + 1
  )
  returning id into new_focus_id;

  update public.skate_focus_trick_variants
  set focus_trick_id = new_focus_id, sort_order = 1
  where focus_trick_id = p_focus_trick_id
    and sort_order = (
      select max(sort_order) from public.skate_focus_trick_variants
      where focus_trick_id = p_focus_trick_id
    );
  update public.skate_focus_trick_variants set sort_order = 1 where focus_trick_id = p_focus_trick_id;

  perform public.refresh_skate_focus_trick_name(p_focus_trick_id);
  perform public.refresh_skate_focus_trick_name(new_focus_id);
end;
$$;

-- p_arrangement: [{ focus_trick_id, superset: 'A'|'B', slot_number: 1-3 }, ...]
-- The tricks must be exactly the next (up to six) in the rotation; only their
-- grouping into supersets is chosen by the client.
create or replace function public.start_skate_rotation_session(p_arrangement jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  rotation_cycle_id uuid;
  expected_count integer;
  last_focus record;
  fundamental record;
  new_session_id uuid;
  next_session_number integer;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;

  select id into rotation_cycle_id
  from public.skate_cycles
  where user_id = current_user_id and status = 'active' and mode = 'rotation'
  for update;
  if not found then raise exception 'Start the rolling rotation first.'; end if;

  if exists (
    select 1 from public.skate_cycle_sessions
    where cycle_id = rotation_cycle_id and status = 'planned'
  ) then
    raise exception 'Finish or discard the current session first.';
  end if;

  select least(6, count(*)) into expected_count
  from public.skate_rotation_focus_queue(current_user_id);
  if expected_count = 0 then
    raise exception 'Add at least one focus trick to the rotation.';
  end if;

  if jsonb_typeof(p_arrangement) is distinct from 'array' then
    raise exception 'The session arrangement must be an array.';
  end if;

  if (
    select count(*) from jsonb_to_recordset(p_arrangement)
      as item(focus_trick_id uuid, superset text, slot_number integer)
  ) <> expected_count
  or exists (
    select 1
    from jsonb_to_recordset(p_arrangement)
      as item(focus_trick_id uuid, superset text, slot_number integer)
    where item.focus_trick_id is null
       or item.superset is null or item.superset not in ('A', 'B')
       or item.slot_number is null or item.slot_number not between 1 and 3
       or item.focus_trick_id not in (
         select queue.focus_trick_id
         from public.skate_rotation_focus_queue(current_user_id) queue
         where queue.queue_order <= expected_count
       )
  )
  or (
    select count(distinct item.focus_trick_id)
    from jsonb_to_recordset(p_arrangement)
      as item(focus_trick_id uuid, superset text, slot_number integer)
  ) <> expected_count
  or (
    select count(distinct (item.superset, item.slot_number))
    from jsonb_to_recordset(p_arrangement)
      as item(focus_trick_id uuid, superset text, slot_number integer)
  ) <> expected_count then
    raise exception 'A session must hold the next focus tricks in the rotation, at most three per superset.';
  end if;

  select queue.focus_trick_id, queue.focus_position into last_focus
  from public.skate_rotation_focus_queue(current_user_id) queue
  where queue.queue_order = expected_count;

  select skill.id, skill.name, skill.sort_order into fundamental
  from public.skate_meta_skills skill
  left join public.skate_rotation_state state on state.user_id = current_user_id
  where skill.user_id = current_user_id
  order by
    case
      when state.last_fundamental_sort_order is null
        or (skill.sort_order, skill.id) > (state.last_fundamental_sort_order, state.last_fundamental_id)
        then 0
      else 1
    end,
    skill.sort_order,
    skill.id
  limit 1;

  select coalesce(max(session_number), 0) + 1 into next_session_number
  from public.skate_cycle_sessions
  where cycle_id = rotation_cycle_id;

  insert into public.skate_cycle_sessions (
    cycle_id, session_number, fundamental_id, fundamental_name_snapshot,
    fundamental_sort_order, rotation_focus_position, rotation_focus_id
  )
  values (
    rotation_cycle_id, next_session_number, fundamental.id, fundamental.name,
    fundamental.sort_order, last_focus.focus_position, last_focus.focus_trick_id
  )
  returning id into new_session_id;

  -- Sets alternate between variants: with two sides, A-B-A this time and B-A-B next time.
  insert into public.skate_cycle_session_tricks (
    cycle_session_id, superset, slot_number, practice_role, stance_id, trick_id,
    focus_trick_id, set_numbers,
    progression_stage_id, progression_label_snapshot, next_stage_id, next_label_snapshot
  )
  select
    new_session_id,
    item.superset,
    item.slot_number,
    'focus',
    variant.stance_id,
    variant.trick_id,
    item.focus_trick_id,
    variant_sets.set_numbers,
    current_stage.id,
    current_label.name,
    next_stage.id,
    next_label.name
  from jsonb_to_recordset(p_arrangement)
    as item(focus_trick_id uuid, superset text, slot_number integer)
  join public.skate_focus_tricks focus on focus.id = item.focus_trick_id
  cross join lateral (
    select
      candidate.trick_id,
      candidate.stance_id,
      (row_number() over (order by candidate.sort_order, candidate.trick_id, candidate.stance_id) - 1)::integer
        as variant_index,
      (count(*) over ())::integer as variant_count
    from public.skate_focus_trick_variants candidate
    where candidate.focus_trick_id = focus.id
  ) variant
  cross join lateral (
    select array_agg(set_number::smallint order by set_number) as set_numbers
    from generate_series(1, 3) as set_number
    where ((set_number - 1) + focus.times_practiced) % variant.variant_count = variant.variant_index
  ) variant_sets
  left join public.skate_trick_stance_progress progress
    on progress.user_id = current_user_id
    and progress.trick_id = variant.trick_id
    and progress.stance_id = variant.stance_id
  left join public.skate_progression_stages current_stage
    on current_stage.id = progress.current_stage_id
  left join public.skate_level_labels current_label
    on current_label.id = current_stage.label_id
  left join lateral (
    select stage.id, stage.label_id
    from public.skate_progression_stages stage
    where stage.user_id = current_user_id
      and stage.trick_id = variant.trick_id
      and stage.stance_id = variant.stance_id
      and (current_stage.id is null or stage.position > current_stage.position)
    order by stage.position
    limit 1
  ) next_stage on true
  left join public.skate_level_labels next_label
    on next_label.id = next_stage.label_id
  where variant_sets.set_numbers is not null;

  return new_session_id;
end;
$$;

create or replace function public.discard_skate_rotation_session(p_cycle_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  -- Only an unfinished session is removed; its unsaved draft goes with it.
  -- The rotation pointers only move on completion, so nothing is skipped.
  delete from public.skate_cycle_sessions cycle_session
  using public.skate_cycles cycle
  where cycle_session.id = p_cycle_session_id
    and cycle_session.status = 'planned'
    and cycle.id = cycle_session.cycle_id
    and cycle.user_id = auth.uid()
    and cycle.mode = 'rotation'
    and not exists (
      select 1 from public.skate_practice_sessions practice
      where practice.cycle_session_id = cycle_session.id
    );
  if not found then raise exception 'The unfinished session was not found.'; end if;
end;
$$;

create or replace function public.save_skate_rotation_draft(
  p_cycle_session_id uuid,
  p_results jsonb,
  p_duration_minutes integer,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  if p_duration_minutes is null or p_duration_minutes < 1 or p_duration_minutes > 600 then
    raise exception 'Session duration must be between 1 and 600 minutes.';
  end if;
  if not exists (
    select 1
    from public.skate_cycle_sessions cycle_session
    join public.skate_cycles cycle on cycle.id = cycle_session.cycle_id
    where cycle_session.id = p_cycle_session_id
      and cycle.user_id = current_user_id
      and cycle.status = 'active'
      and cycle.mode = 'rotation'
      and cycle_session.status = 'planned'
  ) then
    raise exception 'The active session was not found.';
  end if;

  perform public.validate_skate_rotation_results(p_cycle_session_id, p_results);

  insert into public.skate_cycle_session_drafts (
    user_id, cycle_session_id, set_results, duration_minutes, notes, updated_at
  )
  values (
    current_user_id, p_cycle_session_id, p_results, p_duration_minutes,
    coalesce(nullif(trim(p_notes), ''), ''), now()
  )
  on conflict (cycle_session_id) do update
  set set_results = excluded.set_results,
      duration_minutes = excluded.duration_minutes,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  where public.skate_cycle_session_drafts.user_id = current_user_id;
end;
$$;

create or replace function public.complete_skate_rotation_session(
  p_cycle_session_id uuid,
  p_duration_minutes integer,
  p_notes text,
  p_results jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  session_row public.skate_cycle_sessions%rowtype;
  new_practice_id uuid;
  progression record;
  advancements integer := 0;
  total_landed integer := 0;
begin
  if current_user_id is null then raise exception 'Sign in is required.'; end if;
  if p_duration_minutes is null or p_duration_minutes < 1 or p_duration_minutes > 600 then
    raise exception 'Session duration must be between 1 and 600 minutes.';
  end if;

  select cycle_session.* into session_row
  from public.skate_cycle_sessions cycle_session
  join public.skate_cycles cycle on cycle.id = cycle_session.cycle_id
  where cycle_session.id = p_cycle_session_id
    and cycle.user_id = current_user_id
    and cycle.status = 'active'
    and cycle.mode = 'rotation'
    and cycle_session.status = 'planned'
  for update of cycle_session;
  if not found then raise exception 'The active session was not found.'; end if;

  perform public.validate_skate_rotation_results(p_cycle_session_id, p_results);

  insert into public.skate_practice_sessions (
    user_id, cycle_id, cycle_session_id, duration_minutes, notes
  )
  values (
    current_user_id, session_row.cycle_id, p_cycle_session_id,
    p_duration_minutes, coalesce(nullif(trim(p_notes), ''), '')
  )
  returning id into new_practice_id;

  insert into public.skate_set_results (
    practice_session_id, cycle_session_trick_id, set_number, attempts, landed
  )
  select
    new_practice_id,
    assignment.id,
    assignment.set_numbers[attempt.ordinality::integer],
    5,
    attempt.value::text::integer
  from jsonb_to_recordset(p_results) as result(assignment_id uuid, sets jsonb)
  join public.skate_cycle_session_tricks assignment on assignment.id = result.assignment_id
  cross join lateral jsonb_array_elements(result.sets)
    with ordinality as attempt(value, ordinality);

  select coalesce(sum(attempt.value::text::integer), 0)::integer into total_landed
  from jsonb_to_recordset(p_results) as result(assignment_id uuid, sets jsonb)
  cross join lateral jsonb_array_elements(result.sets) as attempt(value);

  -- Same benchmark as focus blocks: advance one level when two sets reach 3/5.
  for progression in
    select
      assignment.id as assignment_id,
      assignment.trick_id,
      assignment.stance_id,
      current_label.name as current_label,
      next_stage.id as next_stage_id,
      next_label.name as next_label,
      count(*) filter (where set_result.landed >= 3) as passed_sets
    from public.skate_cycle_session_tricks assignment
    join public.skate_set_results set_result
      on set_result.cycle_session_trick_id = assignment.id
      and set_result.practice_session_id = new_practice_id
    left join public.skate_trick_stance_progress progress
      on progress.user_id = current_user_id
      and progress.trick_id = assignment.trick_id
      and progress.stance_id = assignment.stance_id
    left join public.skate_progression_stages current_stage
      on current_stage.id = progress.current_stage_id
    left join public.skate_level_labels current_label
      on current_label.id = current_stage.label_id
    left join lateral (
      select stage.id, stage.label_id
      from public.skate_progression_stages stage
      where stage.user_id = current_user_id
        and stage.trick_id = assignment.trick_id
        and stage.stance_id = assignment.stance_id
        and (current_stage.id is null or stage.position > current_stage.position)
      order by stage.position
      limit 1
    ) next_stage on true
    left join public.skate_level_labels next_label
      on next_label.id = next_stage.label_id
    where assignment.cycle_session_id = p_cycle_session_id
      and assignment.trick_id is not null
    group by
      assignment.id, assignment.trick_id, assignment.stance_id,
      current_label.name, next_stage.id, next_label.name
  loop
    if progression.passed_sets >= 2
       and progression.next_stage_id is not null
       and progression.next_label is not null then
      update public.skate_trick_stance_progress
      set current_stage_id = progression.next_stage_id, acquired = true, updated_at = now()
      where user_id = current_user_id
        and trick_id = progression.trick_id
        and stance_id = progression.stance_id;

      insert into public.skate_progression_history (
        user_id, trick_id, stance_id, from_label, to_label,
        practice_session_id, cycle_session_trick_id
      )
      values (
        current_user_id, progression.trick_id, progression.stance_id,
        progression.current_label, progression.next_label,
        new_practice_id, progression.assignment_id
      );
      advancements := advancements + 1;
    end if;
  end loop;

  update public.skate_cycle_sessions
  set status = 'completed', completed_at = now()
  where id = p_cycle_session_id;
  delete from public.skate_cycle_session_drafts
  where cycle_session_id = p_cycle_session_id and user_id = current_user_id;

  -- Advance both rotations; the next variant leads next time for two-sided tricks.
  update public.skate_focus_tricks
  set times_practiced = times_practiced + 1
  where user_id = current_user_id
    and id in (
      select distinct assignment.focus_trick_id
      from public.skate_cycle_session_tricks assignment
      where assignment.cycle_session_id = p_cycle_session_id
        and assignment.focus_trick_id is not null
    );

  insert into public.skate_rotation_state (user_id)
  values (current_user_id)
  on conflict (user_id) do nothing;

  update public.skate_rotation_state
  set last_focus_position = coalesce(session_row.rotation_focus_position, last_focus_position),
      last_focus_id = case
        when session_row.rotation_focus_position is null then last_focus_id
        else session_row.rotation_focus_id
      end,
      last_fundamental_sort_order = coalesce(session_row.fundamental_sort_order, last_fundamental_sort_order),
      last_fundamental_id = case
        when session_row.fundamental_sort_order is null then last_fundamental_id
        -- A fundamental deleted mid-session still moves the pointer past its position.
        else coalesce(session_row.fundamental_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
      end,
      updated_at = now()
  where user_id = current_user_id;

  return jsonb_build_object(
    'practice_session_id', new_practice_id,
    'cycle_completed', false,
    'total_landed', total_landed,
    'progression_advancements', advancements
  );
end;
$$;

-- 10. Permissions. Internal helpers take a user id, so nobody may call them directly.
revoke all on function public.skate_rotation_focus_queue(uuid) from public, anon, authenticated;
revoke all on function public.seed_default_skate_focus_tricks(uuid) from public, anon, authenticated;
revoke all on function public.validate_skate_rotation_results(uuid, jsonb) from public, anon, authenticated;

revoke all on function public.start_skate_rotation() from public, anon;
revoke all on function public.refresh_skate_focus_trick_name(uuid) from public, anon, authenticated;
revoke all on function public.set_skate_focus(uuid, text, boolean) from public, anon;
revoke all on function public.link_skate_focus_tricks(uuid, uuid) from public, anon;
revoke all on function public.unlink_skate_focus_trick(uuid) from public, anon;
revoke all on function public.start_skate_rotation_session(jsonb) from public, anon;
revoke all on function public.discard_skate_rotation_session(uuid) from public, anon;
revoke all on function public.save_skate_rotation_draft(uuid, jsonb, integer, text) from public, anon;
revoke all on function public.complete_skate_rotation_session(uuid, integer, text, jsonb) from public, anon;

grant execute on function public.start_skate_rotation() to authenticated;
grant execute on function public.set_skate_focus(uuid, text, boolean) to authenticated;
grant execute on function public.link_skate_focus_tricks(uuid, uuid) to authenticated;
grant execute on function public.unlink_skate_focus_trick(uuid) to authenticated;
grant execute on function public.start_skate_rotation_session(jsonb) to authenticated;
grant execute on function public.discard_skate_rotation_session(uuid) to authenticated;
grant execute on function public.save_skate_rotation_draft(uuid, jsonb, integer, text) to authenticated;
grant execute on function public.complete_skate_rotation_session(uuid, integer, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
