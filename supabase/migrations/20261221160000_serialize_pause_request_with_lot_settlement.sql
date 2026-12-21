-- DraftLedger: use the same lot -> room lock order as settle_auction_lot.
-- This avoids a room/lot lock-order deadlock when a host pauses during settlement.
create or replace function public.request_auction_pause(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_active_lot_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  -- Read for authorization without locking the room first. Settlement locks
  -- the lot before the room, so pause requests must follow that same order.
  select * into v_room
  from public.auction_rooms
  where id = p_room_id;

  if not found then
    raise exception 'Auction room not found' using errcode = 'P0002';
  end if;
  if v_room.host_user_id <> v_user_id then
    raise exception 'Only the host can pause this auction' using errcode = '42501';
  end if;
  if v_room.status = 'paused' then
    return jsonb_build_object('room_id', v_room.id, 'status', 'paused', 'already_paused', true);
  end if;
  if v_room.status <> 'live' then
    raise exception 'Only a live auction can be paused' using errcode = '55000';
  end if;

  -- Lock an active lot first when one exists, matching settle_auction_lot.
  select l.id into v_active_lot_id
  from public.auction_lots l
  where l.room_id = p_room_id and l.status = 'active'
  order by l.lot_number
  limit 1
  for update;

  select * into v_room
  from public.auction_rooms
  where id = p_room_id
  for update;

  if not found then
    raise exception 'Auction room not found' using errcode = 'P0002';
  end if;
  if v_room.host_user_id <> v_user_id then
    raise exception 'Only the host can pause this auction' using errcode = '42501';
  end if;
  if v_room.status = 'paused' then
    return jsonb_build_object('room_id', v_room.id, 'status', 'paused', 'already_paused', true);
  end if;
  if v_room.status <> 'live' then
    raise exception 'Only a live auction can be paused' using errcode = '55000';
  end if;

  -- Recheck after obtaining the room lock: a lot may have been activated
  -- while this transaction was waiting for the room row.
  select l.id into v_active_lot_id
  from public.auction_lots l
  where l.room_id = p_room_id and l.status = 'active'
  order by l.lot_number
  limit 1;

  if v_active_lot_id is not null then
    update public.auction_rooms
    set pause_requested = true, updated_at = now()
    where id = p_room_id;
    return jsonb_build_object(
      'room_id', p_room_id,
      'status', 'pause_pending',
      'message', 'The current player round will finish before pausing.'
    );
  end if;

  update public.auction_rooms
  set status = 'paused', pause_requested = false, next_lot_at = null, updated_at = now()
  where id = p_room_id;

  return jsonb_build_object('room_id', p_room_id, 'status', 'paused');
end;
$function$;

revoke all on function public.request_auction_pause(uuid) from public, anon;
grant execute on function public.request_auction_pause(uuid) to authenticated;
