alter table public.turn_queue
  add column if not exists is_paused boolean not null default false;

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

create or replace function public.pause_turn(p_group_id uuid)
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

  update public.turn_queue
  set is_paused = true
  where group_id = p_group_id and user_id = v_user_id;

  if not found then
    raise exception using message = 'turn-not-found', errcode = 'P0002';
  end if;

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

  v_haversine :=
    power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
    + cos(radians(v_group.center_latitude))
      * cos(radians(p_latitude))
      * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

  v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));

  if v_distance + p_accuracy > 20 then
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
  v_paused boolean;
  v_haversine double precision;
  v_distance double precision;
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

  select queue.is_paused into v_paused
  from public.turn_queue as queue
  where queue.group_id = p_group_id and queue.user_id = v_user_id
  for update;

  if not found then
    raise exception using message = 'turn-not-found', errcode = 'P0002';
  end if;

  if not v_paused then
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
  end if;

  return jsonb_build_object(
    'queue', public.group_turn_queue_snapshot(p_group_id),
    'removed', v_removed
  );
end;
$$;

revoke all on function public.group_turn_queue_snapshot(uuid) from public, anon;
revoke all on function public.pause_turn(uuid) from public, anon;
revoke all on function public.resume_turn(uuid, double precision, double precision, double precision) from public, anon;
revoke all on function public.update_turn_location(uuid, double precision, double precision, double precision) from public, anon;

grant execute on function public.group_turn_queue_snapshot(uuid) to authenticated;
grant execute on function public.pause_turn(uuid) to authenticated;
grant execute on function public.resume_turn(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.update_turn_location(uuid, double precision, double precision, double precision) to authenticated;
