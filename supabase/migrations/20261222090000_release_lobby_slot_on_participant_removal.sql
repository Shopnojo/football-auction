-- Release a removed manager's lobby slot without allowing that same auth identity to rejoin.
-- Keep the participant tombstone (room_id + user_id + removed_at) as the access-denial record.
-- A lobby membership has no valid bids or sales yet, so it can be deleted safely.

create or replace function public.remove_auction_participant(
  p_room_id uuid,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_target public.participants%rowtype;
  v_membership_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into v_room
  from public.auction_rooms
  where id = p_room_id
  for update;

  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;
  if v_room.host_user_id <> v_user_id then
    raise exception 'Only the host can remove a participant' using errcode = '42501';
  end if;
  if v_room.status not in ('lobby','countdown','live','paused') then
    raise exception 'Participants cannot be removed from a completed or cancelled room' using errcode = '55000';
  end if;

  select * into v_target
  from public.participants
  where id = p_participant_id and room_id = p_room_id
  for update;

  if not found then raise exception 'Participant not found in this room' using errcode = 'P0002'; end if;
  if v_target.role = 'host' then raise exception 'The host cannot remove themselves' using errcode = '22023'; end if;
  if v_target.removed_at is not null then
    return jsonb_build_object('room_id', p_room_id, 'participant_id', p_participant_id, 'removed', true, 'already_removed', true, 'slot_released', true);
  end if;

  select m.id into v_membership_id
  from public.memberships m
  where m.room_id = p_room_id and m.participant_id = p_participant_id
  for update;

  if exists (
    select 1 from public.auction_lots l
    where l.room_id = p_room_id and l.status = 'active'
      and l.current_bidder_membership_id = v_membership_id
  ) then
    raise exception 'This manager currently holds the leading bid. Wait for the lot to settle before removing them.' using errcode = '55000';
  end if;

  if v_room.status = 'lobby' then
    -- A manager removed before the auction starts has no legitimate auction history.
    -- Delete their membership row to release both slot_number and team_name unique keys.
    -- Keep the participant tombstone so this same user_id remains blocked from rejoining.
    if v_membership_id is not null and (
      exists (select 1 from public.auction_bids b where b.membership_id = v_membership_id)
      or exists (select 1 from public.auction_sales s where s.buyer_membership_id = v_membership_id)
    ) then
      raise exception 'Cannot purge a lobby membership that already has auction history' using errcode = '55000';
    end if;

    delete from public.memberships
    where id = v_membership_id;

    update public.participants
    set removed_at = coalesce(removed_at, now())
    where id = p_participant_id and room_id = p_room_id;

    return jsonb_build_object(
      'room_id', p_room_id,
      'participant_id', p_participant_id,
      'removed', true,
      'slot_released', true,
      'membership_purged', true
    );
  end if;

  -- Once the auction has started, retain membership rows so bids and sales keep their
  -- foreign-key history. The participant tombstone blocks further access and bidding.
  update public.participants
  set removed_at = now()
  where id = p_participant_id and room_id = p_room_id;

  return jsonb_build_object(
    'room_id', p_room_id,
    'participant_id', p_participant_id,
    'removed', true,
    'slot_released', false,
    'membership_purged', false
  );
end;
$function$;

revoke all on function public.remove_auction_participant(uuid,uuid) from public, anon;
grant execute on function public.remove_auction_participant(uuid,uuid) to authenticated;
