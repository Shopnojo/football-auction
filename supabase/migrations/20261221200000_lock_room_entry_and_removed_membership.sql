-- DraftLedger: make the lobby the only room-entry window and preserve removal tombstones.
-- Membership rows remain as historical anchors for bids/sales that reference membership IDs.
-- A removed participant's user_id remains on the participant tombstone so the same Auth
-- identity cannot rejoin the room while it is still in the lobby.

create or replace function public.join_auction_room(
  p_invite_token_hash text,
  p_display_name text,
  p_team_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_participant_id uuid;
  v_membership_id uuid;
  v_slot_number integer;
  v_existing_role text;
  v_existing_removed_at timestamptz;
  v_display_name text := btrim(coalesce(p_display_name, ''));
  v_team_name text := btrim(coalesce(p_team_name, ''));
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'Sign in before joining a room' using errcode = '28000';
  end if;
  if p_invite_token_hash is null or p_invite_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation link' using errcode = '22023';
  end if;
  if v_display_name = '' or char_length(v_display_name) > 40 then
    raise exception 'Display name must be between 1 and 40 characters' using errcode = '22023';
  end if;
  if v_team_name = '' or char_length(v_team_name) > 40 then
    raise exception 'Team name must be between 1 and 40 characters' using errcode = '22023';
  end if;

  -- Lock by invite hash first, regardless of status, so we can return an accurate
  -- "closed" response. This row lock serializes joining with start_auction_room.
  select r.* into v_room
  from public.auction_rooms r
  where r.invite_token_hash = p_invite_token_hash
  for update;

  if not found then
    raise exception 'This invitation link is invalid' using errcode = '22023';
  end if;

  -- No new or returning participant can enter after the room leaves the lobby.
  if v_room.status <> 'lobby' then
    raise exception 'This auction is no longer accepting participants' using errcode = '55000';
  end if;

  select p.id, p.role, p.removed_at
    into v_participant_id, v_existing_role, v_existing_removed_at
  from public.participants p
  where p.room_id = v_room.id and p.user_id = v_user_id
  for update;

  if v_participant_id is not null then
    if v_existing_removed_at is not null then
      raise exception 'You were removed from this auction and cannot rejoin' using errcode = '42501';
    end if;

    select m.id, m.slot_number
      into v_membership_id, v_slot_number
    from public.memberships m
    where m.room_id = v_room.id and m.participant_id = v_participant_id;

    if v_membership_id is null then
      raise exception 'Your room membership is unavailable; contact the host' using errcode = '55000';
    end if;

    return jsonb_build_object(
      'room_id', v_room.id,
      'participant_id', v_participant_id,
      'membership_id', v_membership_id,
      'slot_number', v_slot_number,
      'role', v_existing_role
    );
  end if;

  select count(*) into v_count
  from public.memberships m
  join public.participants p on p.id = m.participant_id
  where m.room_id = v_room.id and p.removed_at is null;

  if v_count >= v_room.manager_count then
    raise exception 'This auction room is full' using errcode = '22023';
  end if;

  select candidate.slot_number into v_slot_number
  from generate_series(1, v_room.manager_count::integer) as candidate(slot_number)
  where not exists (
    select 1
    from public.memberships m
    join public.participants p on p.id = m.participant_id
    where m.room_id = v_room.id
      and m.slot_number = candidate.slot_number
      and p.removed_at is null
  )
  order by candidate.slot_number
  limit 1;

  if v_slot_number is null then
    raise exception 'No manager slots are available' using errcode = '22023';
  end if;

  insert into public.participants (room_id, user_id, display_name, role)
  values (v_room.id, v_user_id, v_display_name, 'manager')
  returning id into v_participant_id;

  insert into public.memberships (
    room_id, participant_id, team_name, slot_number, remaining_purse_millions, squad_count
  ) values (
    v_room.id, v_participant_id, v_team_name, v_slot_number,
    v_room.purse_millions, 0
  ) returning id into v_membership_id;

  return jsonb_build_object(
    'room_id', v_room.id,
    'participant_id', v_participant_id,
    'membership_id', v_membership_id,
    'slot_number', v_slot_number,
    'role', 'member'
  );
end;
$function$;

revoke all on function public.join_auction_room(text, text, text) from public, anon;
grant execute on function public.join_auction_room(text, text, text) to authenticated;

-- Removal and bidding both serialize through the room row. Keep this lock order
-- consistent (room first) and retain the membership row for historical foreign keys.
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
    return jsonb_build_object('room_id', p_room_id, 'participant_id', p_participant_id, 'removed', true, 'already_removed', true);
  end if;

  select m.id into v_membership_id
  from public.memberships m
  where m.room_id = p_room_id and m.participant_id = p_participant_id;

  -- Do not remove the current leading bidder. This read is safe under the room
  -- lock: bid RPCs lock the room before final authorization/update and will re-check
  -- removed_at after acquiring that same lock.
  if exists (
    select 1 from public.auction_lots l
    where l.room_id = p_room_id and l.status = 'active'
      and l.current_bidder_membership_id = v_membership_id
  ) then
    raise exception 'This manager currently holds the leading bid. Wait for the lot to settle before removing them.' using errcode = '55000';
  end if;

  update public.participants
  set removed_at = now()
  where id = p_participant_id and room_id = p_room_id;

  return jsonb_build_object('room_id', p_room_id, 'participant_id', p_participant_id, 'removed', true);
end;
$function$;

revoke all on function public.remove_auction_participant(uuid,uuid) from public, anon;
grant execute on function public.remove_auction_participant(uuid,uuid) to authenticated;
