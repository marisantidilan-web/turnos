create extension if not exists pgcrypto with schema extensions;

create table if not exists public.turn_group_secrets (
  group_id uuid primary key references public.turn_groups (id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.turn_group_members (
  group_id uuid not null references public.turn_groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

alter table public.turn_group_secrets enable row level security;
alter table public.turn_group_members enable row level security;
revoke all on table public.turn_group_secrets from anon, authenticated;
revoke all on table public.turn_group_members from anon, authenticated;

insert into public.turn_group_members (group_id, user_id)
select groups.id, groups.admin_user_id
from public.turn_groups as groups
on conflict do nothing;

insert into public.turn_group_members (group_id, user_id)
select queue.group_id, queue.user_id
from public.turn_queue as queue
on conflict do nothing;

create or replace function public.can_access_turn_group(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.turn_groups as groups
    where groups.id = p_group_id
      and (
        not exists (
          select 1
          from public.turn_group_secrets as secrets
          where secrets.group_id = groups.id
        )
        or groups.admin_user_id = auth.uid()
        or exists (
          select 1
          from public.turn_group_members as members
          where members.group_id = groups.id
            and members.user_id = auth.uid()
        )
      )
  );
$$;

revoke all on function public.can_access_turn_group(uuid) from public, anon;
grant execute on function public.can_access_turn_group(uuid) to authenticated;

drop policy if exists "Authenticated users can view grouped turn queue" on public.turn_queue;
drop policy if exists "Group members can view grouped turn queue" on public.turn_queue;
create policy "Group members can view grouped turn queue"
  on public.turn_queue
  for select
  to authenticated
  using (public.can_access_turn_group(group_id));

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
        'member_count', case
          when public.can_access_turn_group(groups.id) then (
            select count(*)::integer
            from public.turn_queue as queue
            where queue.group_id = groups.id
          )
          else 0
        end,
        'requires_password', exists (
          select 1
          from public.turn_group_secrets as secrets
          where secrets.group_id = groups.id
        )
      )
      order by lower(groups.name), groups.created_at
    ),
    '[]'::jsonb
  )
  from public.turn_groups as groups;
$$;

create or replace function public.access_turn_group(
  p_group_id uuid,
  p_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_group public.turn_groups%rowtype;
  v_password_hash text;
begin
  if v_user_id is null then
    raise exception using message = 'authentication-required', errcode = '28000';
  end if;

  select * into v_group
  from public.turn_groups
  where id = p_group_id;

  if not found then
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  select secrets.password_hash into v_password_hash
  from public.turn_group_secrets as secrets
  where secrets.group_id = p_group_id;

  if v_password_hash is not null
    and v_group.admin_user_id <> v_user_id
    and not exists (
      select 1
      from public.turn_group_members as members
      where members.group_id = p_group_id
        and members.user_id = v_user_id
    )
    and (
      p_password is null
      or extensions.crypt(p_password, v_password_hash) <> v_password_hash
    ) then
    raise exception using message = 'group-password-required', errcode = '42501';
  end if;

  insert into public.turn_group_members (group_id, user_id)
  values (p_group_id, v_user_id)
  on conflict do nothing;

  return jsonb_build_object(
    'id', v_group.id,
    'name', v_group.name,
    'admin_id', v_group.admin_user_id,
    'created_at', v_group.created_at,
    'requires_password', v_password_hash is not null
  );
end;
$$;

drop function if exists public.create_turn_group(text, double precision, double precision, double precision);

create or replace function public.create_turn_group(
  p_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision,
  p_password text default null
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

  if p_password is not null
    and p_password <> ''
    and (octet_length(p_password) not between 6 and 72 or p_password ~ '[[:cntrl:]]') then
    raise exception using message = 'invalid-group-password', errcode = '22023';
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

  if p_password is not null and p_password <> '' then
    insert into public.turn_group_secrets (group_id, password_hash)
    values (v_group.id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
  end if;

  insert into public.turn_group_members (group_id, user_id)
  values (v_group.id, v_user_id)
  on conflict do nothing;

  return jsonb_build_object(
    'id', v_group.id,
    'name', v_group.name,
    'admin_id', v_group.admin_user_id,
    'created_at', v_group.created_at,
    'member_count', 0,
    'requires_password', p_password is not null and p_password <> ''
  );
exception
  when unique_violation then
    raise exception using message = 'group-name-taken', errcode = '23505';
end;
$$;

create or replace function public.set_turn_group_password(
  p_group_id uuid,
  p_password text default null
)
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

  if not exists (
    select 1
    from public.turn_groups
    where id = p_group_id and admin_user_id = v_user_id
  ) then
    if exists (select 1 from public.turn_groups where id = p_group_id) then
      raise exception using message = 'not-group-admin', errcode = '42501';
    end if;
    raise exception using message = 'group-not-found', errcode = 'P0002';
  end if;

  if p_password is null or p_password = '' then
    delete from public.turn_group_secrets
    where group_id = p_group_id;
    return false;
  end if;

  if octet_length(p_password) not between 6 and 72 or p_password ~ '[[:cntrl:]]' then
    raise exception using message = 'invalid-group-password', errcode = '22023';
  end if;

  insert into public.turn_group_secrets (group_id, password_hash)
  values (p_group_id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
  on conflict (group_id) do update
    set password_hash = excluded.password_hash,
        created_at = now();

  return true;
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

  if not public.can_access_turn_group(p_group_id) then
    raise exception using message = 'group-password-required', errcode = '42501';
  end if;

  return (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', queue.user_id,
          'name', queue.display_name,
          'joinedAt', queue.joined_at,
          'paused', queue.is_paused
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

  if not public.can_access_turn_group(p_group_id) then
    raise exception using message = 'group-password-required', errcode = '42501';
  end if;

  v_haversine :=
    power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
    + cos(radians(v_group.center_latitude))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance > 20 then
    raise exception using message = 'outside-geofence', errcode = 'P0001';
  end if;

  insert into public.turn_queue (group_id, user_id, display_name)
  values (p_group_id, v_user_id, trim(p_name))
  on conflict (group_id, user_id) do update
    set display_name = excluded.display_name;

  return public.group_turn_queue_snapshot(p_group_id);
end;
$$;

create or replace function public.resume_turn(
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
  v_haversine double precision;
  v_distance double precision;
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

  if not public.can_access_turn_group(p_group_id) then
    raise exception using message = 'group-password-required', errcode = '42501';
  end if;

  v_haversine :=
    power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
    + cos(radians(v_group.center_latitude))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance > 20 then
    raise exception using message = 'outside-geofence', errcode = 'P0001';
  end if;

  update public.turn_queue
  set is_paused = false
  where group_id = p_group_id and user_id = v_user_id;

  if not found then
    raise exception using message = 'turn-not-found', errcode = 'P0002';
  end if;

  return public.group_turn_queue_snapshot(p_group_id);
end;
$$;

revoke all on function public.access_turn_group(uuid, text) from public, anon;
revoke all on function public.create_turn_group(text, double precision, double precision, double precision, text) from public, anon;
revoke all on function public.set_turn_group_password(uuid, text) from public, anon;
revoke all on function public.list_turn_groups() from public, anon;
revoke all on function public.group_turn_queue_snapshot(uuid) from public, anon;
revoke all on function public.join_turn(uuid, text, double precision, double precision, double precision) from public, anon;
revoke all on function public.resume_turn(uuid, double precision, double precision, double precision) from public, anon;

grant execute on function public.access_turn_group(uuid, text) to authenticated;
grant execute on function public.create_turn_group(text, double precision, double precision, double precision, text) to authenticated;
grant execute on function public.set_turn_group_password(uuid, text) to authenticated;
grant execute on function public.list_turn_groups() to authenticated;
grant execute on function public.group_turn_queue_snapshot(uuid) to authenticated;
grant execute on function public.join_turn(uuid, text, double precision, double precision, double precision) to authenticated;
grant execute on function public.resume_turn(uuid, double precision, double precision, double precision) to authenticated;
