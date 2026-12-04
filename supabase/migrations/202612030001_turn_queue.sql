create table if not exists public.turn_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  joined_at timestamptz not null default now()
);

alter table public.turn_queue enable row level security;

revoke all on table public.turn_queue from anon, authenticated;
grant select on table public.turn_queue to authenticated;

drop policy if exists "Authenticated users can view the turn queue" on public.turn_queue;
create policy "Authenticated users can view the turn queue"
  on public.turn_queue
  for select
  to authenticated
  using (true);

create or replace function public.turn_queue_snapshot()
returns jsonb
language sql
security definer
set search_path = ''
as $$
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
  from public.turn_queue as queue;
$$;

create or replace function public.join_turn(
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

  v_haversine :=
    power(sin(radians(p_latitude - 10.3529113) / 2), 2)
    + cos(radians(10.3529113))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - (-67.0415930)) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance + p_accuracy > 20 then
    raise exception using message = 'outside-geofence', errcode = 'P0001';
  end if;

  insert into public.turn_queue (user_id, display_name)
  values (v_user_id, trim(p_name))
  on conflict (user_id) do update
    set display_name = excluded.display_name;

  return jsonb_build_object('queue', public.turn_queue_snapshot());
end;
$$;

create or replace function public.update_turn_location(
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

  v_haversine :=
    power(sin(radians(p_latitude - 10.3529113) / 2), 2)
    + cos(radians(10.3529113))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - (-67.0415930)) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance - p_accuracy > 20 then
    delete from public.turn_queue where user_id = v_user_id;
    v_removed := found;
  end if;

  return jsonb_build_object(
    'queue', public.turn_queue_snapshot(),
    'removed', v_removed
  );
end;
$$;

create or replace function public.leave_turn()
returns jsonb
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

  delete from public.turn_queue where user_id = v_user_id;
  return public.turn_queue_snapshot();
end;
$$;

revoke all on function public.turn_queue_snapshot() from public, anon;
revoke all on function public.join_turn(text, double precision, double precision, double precision) from public, anon;
revoke all on function public.update_turn_location(double precision, double precision, double precision) from public, anon;
revoke all on function public.leave_turn() from public, anon;

grant execute on function public.turn_queue_snapshot() to authenticated;
grant execute on function public.join_turn(text, double precision, double precision, double precision) to authenticated;
grant execute on function public.update_turn_location(double precision, double precision, double precision) to authenticated;
grant execute on function public.leave_turn() to authenticated;

do $$
begin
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
