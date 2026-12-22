-- Automatically pause a live auction when an active manager has no heartbeat
-- for 30 seconds. Paused-room attendance freshness remains unchanged.
-- If an active player is on the floor, freeze its deadline; resuming grants
-- that same player a fresh 15-second bid window.

create or replace function public.heartbeat_auction_room_presence(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_participant_id uuid;
  v_readiness jsonb;
  v_room_status text;
  v_active_lot_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='28000';
  end if;

  select p.id into v_participant_id
  from public.participants p
  where p.room_id = p_room_id and p.user_id = v_user_id and p.removed_at is null;

  if v_participant_id is null then
    raise exception 'You must rejoin this room with your Google account before checking in' using errcode='42501';
  end if;

  insert into public.auction_room_presence(room_id, participant_id, last_seen_at)
  values (p_room_id, v_participant_id, now())
  on conflict (room_id, participant_id) do update set last_seen_at = excluded.last_seen_at;

  v_readiness := public.get_auction_resume_readiness(p_room_id);
  select r.status into v_room_status from public.auction_rooms r where r.id = p_room_id;

  if v_room_status = 'live'
     and not coalesce((v_readiness->>'all_present')::boolean, false) then
    -- Match settlement's lot-before-room lock order.
    select l.id into v_active_lot_id
    from public.auction_lots l
    where l.room_id = p_room_id and l.status = 'active'
    order by l.lot_number
    limit 1
    for update;

    select r.status into v_room_status
    from public.auction_rooms r where r.id = p_room_id for update;

    v_readiness := public.get_auction_resume_readiness(p_room_id);
    if v_room_status = 'live'
       and not coalesce((v_readiness->>'all_present')::boolean, false) then
      if v_active_lot_id is not null then
        update public.auction_lots
        set ends_at = null, updated_at = now()
        where id = v_active_lot_id and status = 'active';
      end if;

      update public.auction_rooms
      set status = 'paused', pause_requested = false, next_lot_at = null, updated_at = now()
      where id = p_room_id and status = 'live';
    end if;
  end if;

  return public.get_auction_resume_readiness(p_room_id);
end;
$function$;

create or replace function public.resume_auction_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_readiness jsonb;
  v_active_lot_id uuid;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;

  select * into v_room from public.auction_rooms where id = p_room_id;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the host can resume this auction' using errcode='42501'; end if;
  if v_room.status = 'live' then
    return jsonb_build_object('room_id',v_room.id,'status','live','already_live',true);
  end if;
  if v_room.status <> 'paused' then raise exception 'Only a paused auction can be resumed' using errcode='55000'; end if;

  -- Match settlement's lot-before-room lock order.
  select l.id into v_active_lot_id
  from public.auction_lots l
  where l.room_id = p_room_id and l.status = 'active' and l.ends_at is null
  order by l.lot_number
  limit 1
  for update;

  select * into v_room from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the host can resume this auction' using errcode='42501'; end if;
  if v_room.status = 'live' then
    return jsonb_build_object('room_id',v_room.id,'status','live','already_live',true);
  end if;
  if v_room.status <> 'paused' then raise exception 'Only a paused auction can be resumed' using errcode='55000'; end if;

  v_readiness := public.get_auction_resume_readiness(p_room_id);
  if not coalesce((v_readiness->>'all_present')::boolean,false) then
    raise exception 'Not all managers are present. % of % have checked in within the last 30 seconds.',
      v_readiness->>'present', v_readiness->>'expected' using errcode='55000';
  end if;

  -- Only auto-paused lots have a null deadline; manual pause behavior is unchanged.
  if v_active_lot_id is not null then
    update public.auction_lots
    set ends_at = now() + interval '15 seconds', updated_at = now()
    where id = v_active_lot_id and status = 'active' and ends_at is null;
  end if;

  update public.auction_rooms
  set status='live', pause_requested=false, next_lot_at=now(), updated_at=now()
  where id=v_room.id;

  return jsonb_build_object('room_id',v_room.id,'status','live','resumed_at',now());
end;
$function$;
