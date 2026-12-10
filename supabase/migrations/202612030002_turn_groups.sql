create table if not exists public.turn_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 50),
  admin_user_id uuid not null references auth.users (id) on delete cascade,
  center_latitude double precision not null check (center_latitude between -90 and 90),
  center_longitude double precision not null check (center_longitude between -180 and 180),
  created_at timestamptz not null default now()
);

create unique index if not exists turn_groups_name_ci_unique
  on public.turn_groups (lower(trim(name)));

do $$
declare
  v_has_group_id boolean;
  v_legacy_admin uuid;
  v_legacy_group_id uuid;
begin
  if to_regclass('public.turn_queue') is null then
    create table public.turn_queue (
      group_id uuid not null references public.turn_groups (id) on delete cascade,
      user_id uuid not null references auth.users (id) on delete cascade,
      display_name text not null check (char_length(trim(display_name)) between 1 and 60),
      joined_at timestamptz not null default now(),
      primary key (group_id, user_id)
    );
  else
    select exists (
      select 1
      from pg_attribute
      where attrelid = 'public.turn_queue'::regclass
        and attname = 'group_id'
        and not attisdropped
    )
    into v_has_group_id;

    if not v_has_group_id then
      alter table public.turn_queue add column group_id uuid;

      select user_id
      into v_legacy_admin
      from public.turn_queue
      order by joined_at, user_id
      limit 1;

      if v_legacy_admin is not null then
        insert into public.turn_groups (
          name,
          admin_user_id,
          center_latitude,
          center_longitude
        )
        values (
          'Turnos anteriores',
          v_legacy_admin,
          10.3529113,
          -67.0415930
        )
        on conflict do nothing
        returning id into v_legacy_group_id;

        if v_legacy_group_id is null then
          select id
          into v_legacy_group_id
          from public.turn_groups
          where lower(trim(name)) = lower('Turnos anteriores')
          limit 1;
        end if;

        update public.turn_queue
        set group_id = v_legacy_group_id;
      end if;

      alter table public.turn_queue drop constraint if exists turn_queue_pkey;
      alter table public.turn_queue alter column group_id set not null;
      alter table public.turn_queue
        add constraint turn_queue_pkey primary key (group_id, user_id);
      alter table public.turn_queue
        add constraint turn_queue_group_id_fkey
        foreign key (group_id) references public.turn_groups (id) on delete cascade;
    end if;
  end if;
end;
$$;

create index if not exists turn_queue_group_order_idx
  on public.turn_queue (group_id, joined_at, user_id);

alter table public.turn_groups enable row level security;
alter table public.turn_queue enable row level security;

revoke all on table public.turn_groups from anon, authenticated;
revoke all on table public.turn_queue from anon, authenticated;
grant select on table public.turn_groups to authenticated;
grant select on table public.turn_queue to authenticated;

drop policy if exists "Authenticated users can view turn groups" on public.turn_groups;
create policy "Authenticated users can view turn groups"
  on public.turn_groups
  for select
  to authenticated
  using (true);

drop policy if exists "Authenticated users can view grouped turn queue" on public.turn_queue;
create policy "Authenticated users can view grouped turn queue"
  on public.turn_queue
  for select
  to authenticated
  using (true);

create or replace function public.list_turn_groups()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', groups.id,
        'name', groups.name,
        'admin_id', groups.admin_user_id,
        'created_at', groups.created_at,
        'member_count', (
          select count(*)::integer
          from public.turn_queue as queue
          where queue.group_id = groups.id
        )
      )
      order by lower(groups.name), groups.created_at
    ),
    '[]'::jsonb
  )
  from public.turn_groups as groups;
$$;

create or replace function public.create_turn_group(
  p_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_group public.turn_groups%rowtype;
begin
  if v_user_id is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  if p_name is null
    or char_length(trim(p_name)) not between 2 and 50
    or p_name ~ '[[:cntrl:]]' then
    raise exception using message = 'invalid-group-name', errcode = '22023';
  end if;

  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy not between 0 and 10000 then
    raise exception using message = 'invalid-location', errcode = '22023';
  end if;

  insert into public.turn_groups (
    name,
    admin_user_id,
    center_latitude,
    center_longitude
  )
  values (
    trim(p_name),
    v_user_id,
    p_latitude,
    p_longitude
  )
  returning * into v_group;

  return jsonb_build_object(
    'id', v_group.id,
    'name', v_group.name,
    'admin_id', v_group.admin_user_id,
    'created_at', v_group.created_at,
    'member_count', 0
  );
exception
  when unique_violation then
    raise exception using message = 'group-name-taken', errcode = '23505';
end;
$$;

create or replace function public.group_turn_queue_snapshot(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  if not exists (
    select 1 from public.turn_groups where id = p_group_id
  ) then
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  return (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', queue.user_id,
          'name', queue.display_name,
          'joinedAt', queue.joined_at
        )
        order by queue.joined_at, queue.user_id
      ),
      '[]'::jsonb
    )
    from public.turn_queue as queue
    where queue.group_id = p_group_id
  );
end;
$$;

create or replace function public.join_turn(
  p_group_id uuid,
  p_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_group public.turn_groups%rowtype;
  v_distance double precision;
  v_haversine double precision;
begin
  if v_user_id is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  if p_name is null
    or char_length(trim(p_name)) not between 1 and 60
    or p_name ~ '[[:cntrl:]]' then
    raise exception using message = 'invalid-name', errcode = '22023';
  end if;

  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy not between 0 and 10000 then
    raise exception using message = 'invalid-location', errcode = '22023';
  end if;

  select * into v_group
  from public.turn_groups
  where id = p_group_id;

  if not found then
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  v_haversine :=
    power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
    + cos(radians(v_group.center_latitude))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance + p_accuracy > 20 then
    raise exception using message = 'outside-geofence', errcode = 'P0001';
  end if;

  insert into public.turn_queue (group_id, user_id, display_name)
  values (p_group_id, v_user_id, trim(p_name))
  on conflict (group_id, user_id) do update
    set display_name = excluded.display_name;

  return public.group_turn_queue_snapshot(p_group_id);
end;
$$;

create or replace function public.update_turn_location(
  p_group_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_group public.turn_groups%rowtype;
  v_distance double precision;
  v_haversine double precision;
  v_removed boolean := false;
begin
  if v_user_id is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy not between 0 and 10000 then
    raise exception using message = 'invalid-location', errcode = '22023';
  end if;

  select * into v_group
  from public.turn_groups
  where id = p_group_id;

  if not found then
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  v_haversine :=
    power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
    + cos(radians(v_group.center_latitude))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance - p_accuracy > 20 then
    delete from public.turn_queue
    where group_id = p_group_id and user_id = v_user_id;
    v_removed := found;
  end if;

  return jsonb_build_object(
    'queue', public.group_turn_queue_snapshot(p_group_id),
    'removed', v_removed
  );
end;
$$;

create or replace function public.leave_turn(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  delete from public.turn_queue
  where group_id = p_group_id and user_id = auth.uid();

  return public.group_turn_queue_snapshot(p_group_id);
end;
$$;

create or replace function public.delete_turn_group(p_group_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  delete from public.turn_groups
  where id = p_group_id and admin_user_id = v_user_id;

  if not found then
    if exists (select 1 from public.turn_groups where id = p_group_id) then
      raise exception using message = 'not-group-admin', errcode = '42501';
    end if;
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function public.list_turn_groups() from public, anon;
revoke all on function public.create_turn_group(text, double precision, double precision, double precision) from public, anon;
revoke all on function public.group_turn_queue_snapshot(uuid) from public, anon;
revoke all on function public.join_turn(uuid, text, double precision, double precision, double precision) from public, anon;
revoke all on function public.update_turn_location(uuid, double precision, double precision, double precision) from public, anon;
revoke all on function public.leave_turn(uuid) from public, anon;
revoke all on function public.delete_turn_group(uuid) from public, anon;

grant execute on function public.list_turn_groups() to authenticated;
grant execute on function public.create_turn_group(text, double precision, double precision, double precision) to authenticated;
grant execute on function public.group_turn_queue_snapshot(uuid) to authenticated;
grant execute on function public.join_turn(uuid, text, double precision, double precision, double precision) to authenticated;
grant execute on function public.update_turn_location(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.leave_turn(uuid) to authenticated;
grant execute on function public.delete_turn_group(uuid) to authenticated;

drop function if exists public.join_turn(text, double precision, double precision, double precision);
drop function if exists public.update_turn_location(double precision, double precision, double precision);
drop function if exists public.leave_turn();
drop function if exists public.turn_queue_snapshot();

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'turn_groups'
  ) then
    alter publication supabase_realtime add table public.turn_groups;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'turn_queue'
  ) then
    alter publication supabase_realtime add table public.turn_queue;
  end if;
end;
$$;
