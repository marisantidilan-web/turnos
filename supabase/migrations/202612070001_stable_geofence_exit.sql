alter table public.turn_queue
  add column if not exists outside_geofence_count integer not null default 0,
  add column if not exists outside_geofence_since timestamptz,
  add column if not exists outside_geofence_last_at timestamptz;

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
  v_outside_count integer;
  v_outside_since timestamptz;
  v_outside_last_at timestamptz;
  v_haversine double precision;
  v_distance double precision;
  v_observed_at timestamptz;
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

  select
    queue.is_paused,
    queue.outside_geofence_count,
    queue.outside_geofence_since,
    queue.outside_geofence_last_at
  into
    v_paused,
    v_outside_count,
    v_outside_since,
    v_outside_last_at
  from public.turn_queue as queue
  where queue.group_id = p_group_id and queue.user_id = v_user_id
  for update;

  if not found then
    raise exception using message = 'turn-not-found', errcode = 'P0002';
  end if;

  if v_paused then
    update public.turn_queue
    set outside_geofence_count = 0,
        outside_geofence_since = null,
        outside_geofence_last_at = null
    where group_id = p_group_id and user_id = v_user_id;
  else
    v_haversine :=
      power(sin(radians(p_latitude - v_group.center_latitude) / 2), 2)
      + cos(radians(v_group.center_latitude))
        * cos(radians(p_latitude))
        * power(sin(radians(p_longitude - v_group.center_longitude) / 2), 2);

    v_distance := 2 * 6371000 * asin(sqrt(least(1::double precision, v_haversine)));
    v_observed_at := clock_timestamp();

    if v_distance - p_accuracy > 30 then
      if v_outside_since is null
        or v_outside_last_at is null
        or v_observed_at - v_outside_last_at > interval '20 seconds' then
        v_outside_count := 1;
        v_outside_since := v_observed_at;
      else
        v_outside_count := v_outside_count + 1;
      end if;
      v_outside_last_at := v_observed_at;

      update public.turn_queue
      set outside_geofence_count = v_outside_count,
          outside_geofence_since = v_outside_since,
          outside_geofence_last_at = v_outside_last_at
      where group_id = p_group_id and user_id = v_user_id;

      if v_outside_count >= 3
        and v_observed_at - v_outside_since >= interval '15 seconds' then
        delete from public.turn_queue
        where group_id = p_group_id and user_id = v_user_id;
        v_removed := found;
      end if;
    else
      update public.turn_queue
      set outside_geofence_count = 0,
          outside_geofence_since = null,
          outside_geofence_last_at = null
      where group_id = p_group_id and user_id = v_user_id;
    end if;
  end if;

  return jsonb_build_object(
    'queue', public.group_turn_queue_snapshot(p_group_id),
    'removed', v_removed
  );
end;
$$;

revoke all on function public.update_turn_location(uuid, double precision, double precision, double precision) from public, anon;
grant execute on function public.update_turn_location(uuid, double precision, double precision, double precision) to authenticated;
