-- Defer disconnect-triggered auto-pause until the current bidding round settles.
-- Heartbeat only sets pause_requested; it never mutates active-lot timestamps.
-- Settlement's existing trigger pauses after sold/unsold. If settlement wins the
-- race before the flag is set, advance_auction_lot honours the flag before
-- activating the next player.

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
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='28000';
  end if;

  select p.id into v_participant_id
  from public.participants p
  where p.room_id = p_room_id
    and p.user_id = v_user_id
    and p.removed_at is null;

  if v_participant_id is null then
    raise exception 'You must rejoin this room with your Google account before checking in' using errcode='42501';
  end if;

  insert into public.auction_room_presence(room_id, participant_id, last_seen_at)
  values (p_room_id, v_participant_id, now())
  on conflict (room_id, participant_id) do update
    set last_seen_at = excluded.last_seen_at;

  v_readiness := public.get_auction_resume_readiness(p_room_id);
  select r.status into v_room_status
  from public.auction_rooms r where r.id = p_room_id;

  if v_room_status = 'live'
     and not coalesce((v_readiness->>'all_present')::boolean, false) then
    -- Request a deferred pause only. Never mutate the active lot or its timer
    -- from heartbeat: settlement must finish the current round first.
    -- This room-only update also avoids introducing a lot/room lock inversion.
    update public.auction_rooms
    set pause_requested = true, updated_at = now()
    where id = p_room_id and status = 'live';
  end if;

  return public.get_auction_resume_readiness(p_room_id);
end;
$function$;

create or replace function public.advance_auction_lot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_next_lot uuid;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into v_room from public.auction_rooms where id=p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if not exists(
    select 1 from public.participants p
    where p.room_id=v_room.id and p.user_id=v_user_id and p.removed_at is null
  ) then
    raise exception 'You are not an active member of this room' using errcode='42501';
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('room_id',v_room.id,'status',v_room.status,'advanced',false);
  end if;

  -- If settlement already finished before the heartbeat could set the flag,
  -- pause here instead of opening the next queued player.
  if v_room.pause_requested then
    update public.auction_rooms
    set status='paused',pause_requested=false,next_lot_at=null,updated_at=now()
    where id=v_room.id and status='live';
    return jsonb_build_object(
      'room_id',v_room.id,'status','paused','advanced',false,
      'reason','pause_requested_before_next_lot'
    );
  end if;

  if exists(select 1 from public.auction_lots l where l.room_id=v_room.id and l.status='active') then
    return jsonb_build_object('room_id',v_room.id,'status','live','advanced',false,'reason','active_lot_exists');
  end if;
  if v_room.next_lot_at is null or v_room.next_lot_at > now() then
    return jsonb_build_object('room_id',v_room.id,'status','live','advanced',false,'next_lot_at',v_room.next_lot_at);
  end if;

  select l.id into v_next_lot from public.auction_lots l
  where l.room_id=v_room.id and l.status='queued'
  order by l.lot_number limit 1 for update;

  if v_next_lot is null then
    update public.auction_rooms set status='completed',next_lot_at=null,updated_at=now() where id=v_room.id;
    return jsonb_build_object('room_id',v_room.id,'status','completed','advanced',true);
  end if;

  update public.auction_lots set status='active',opened_at=now(),
    ends_at=now()+make_interval(secs=>greatest(1,coalesce(v_room.bid_timer_seconds,15))),
    current_bid_millions=null,current_bidder_membership_id=null,updated_at=now()
  where id=v_next_lot;
  update public.auction_rooms set next_lot_at=null,updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','advanced',true,'active_lot_id',v_next_lot);
end;
$function$;

revoke all on function public.heartbeat_auction_room_presence(uuid) from public, anon;
grant execute on function public.heartbeat_auction_room_presence(uuid) to authenticated;
revoke all on function public.advance_auction_lot(uuid) from public, anon;
grant execute on function public.advance_auction_lot(uuid) to authenticated;
