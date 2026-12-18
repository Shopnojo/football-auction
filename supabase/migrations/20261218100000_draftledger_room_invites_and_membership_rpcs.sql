-- DraftLedger shared-room invitations and anonymous membership.
-- Anonymous Auth users have role "authenticated"; all room entry is gated by
-- a valid auth.uid() plus possession of the high-entropy invite token.

-- The invite hash must not be readable by ordinary room participants. Postgres
-- column grants are used because RLS is row-level, not column-level.
revoke select on table public.auction_rooms from authenticated;
grant select (
  id, host_user_id, name, status, manager_count, purse_millions, squad_size,
  bid_timer_seconds, bid_increment_millions, starts_at, created_at, updated_at
) on table public.auction_rooms to authenticated;

drop policy if exists "Participants can read memberships in their room" on public.memberships;
create policy "Participants can read memberships in their room"
on public.memberships for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(room_id)
    or private.is_room_participant(room_id)
  )
);

drop policy if exists "Participants can read own participant record and hosts can read" on public.participants;
create policy "Room participants can read participant roster"
on public.participants for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(room_id)
    or private.is_room_participant(room_id)
  )
);

create or replace function public.create_auction_room(
  p_name text,
  p_manager_count smallint,
  p_purse_millions numeric,
  p_squad_size smallint,
  p_bid_timer_seconds smallint,
  p_bid_increment_millions numeric,
  p_display_name text,
  p_team_name text,
  p_invite_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room_id uuid;
  v_participant_id uuid;
  v_membership_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_display_name text := btrim(coalesce(p_display_name, ''));
  v_team_name text := btrim(coalesce(p_team_name, ''));
begin
  if v_user_id is null then
    raise exception 'Sign in before creating a room' using errcode = '28000';
  end if;
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'Room name must be between 1 and 80 characters' using errcode = '22023';
  end if;
  if p_manager_count is null or p_manager_count < 2 or p_manager_count > 8 then
    raise exception 'Manager count must be between 2 and 8' using errcode = '22023';
  end if;
  if p_purse_millions is null or p_purse_millions <= 0 or p_purse_millions > 10000 then
    raise exception 'Purse must be greater than 0 and no more than 10000 million' using errcode = '22023';
  end if;
  if p_squad_size is null or p_squad_size < 2 or p_squad_size > 40 then
    raise exception 'Squad size must be between 2 and 40' using errcode = '22023';
  end if;
  if p_bid_timer_seconds is null or p_bid_timer_seconds not in (15, 20, 30, 45, 60) then
    raise exception 'Bid timer must be 15, 20, 30, 45 or 60 seconds' using errcode = '22023';
  end if;
  if p_bid_increment_millions is null or p_bid_increment_millions not in (0.25, 0.50, 1.00) then
    raise exception 'Bid increment must be 0.25, 0.50 or 1 million' using errcode = '22023';
  end if;
  if v_display_name = '' or char_length(v_display_name) > 40 then
    raise exception 'Display name must be between 1 and 40 characters' using errcode = '22023';
  end if;
  if v_team_name = '' or char_length(v_team_name) > 40 then
    raise exception 'Team name must be between 1 and 40 characters' using errcode = '22023';
  end if;
  if p_invite_token_hash is null or p_invite_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;

  insert into public.auction_rooms (
    host_user_id, name, status, invite_token_hash, manager_count, purse_millions,
    squad_size, bid_timer_seconds, bid_increment_millions
  ) values (
    v_user_id, v_name, 'lobby', p_invite_token_hash, p_manager_count,
    p_purse_millions, p_squad_size, p_bid_timer_seconds, p_bid_increment_millions
  ) returning id into v_room_id;

  insert into public.participants (room_id, user_id, display_name, role)
  values (v_room_id, v_user_id, v_display_name, 'host')
  returning id into v_participant_id;

  insert into public.memberships (
    room_id, participant_id, team_name, slot_number, remaining_purse_millions, squad_count
  ) values (
    v_room_id, v_participant_id, v_team_name, 1, p_purse_millions, 0
  ) returning id into v_membership_id;

  return jsonb_build_object(
    'room_id', v_room_id,
    'participant_id', v_participant_id,
    'membership_id', v_membership_id,
    'slot_number', 1,
    'role', 'host'
  );
end;
$function$;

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

  select r.* into v_room
  from public.auction_rooms r
  where r.invite_token_hash = p_invite_token_hash
    and r.status = 'lobby'
  for update;

  if not found then
    raise exception 'This invitation is invalid or the room is no longer accepting managers' using errcode = '22023';
  end if;

  -- A retry from an existing member is idempotent and does not consume another slot.
  select p.id, p.role into v_participant_id, v_existing_role
  from public.participants p
  where p.room_id = v_room.id and p.user_id = v_user_id;

  if v_participant_id is not null then
    select m.id, m.slot_number into v_membership_id, v_slot_number
    from public.memberships m
    where m.room_id = v_room.id and m.participant_id = v_participant_id;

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
  where m.room_id = v_room.id;

  if v_count >= v_room.manager_count then
    raise exception 'This auction room is full' using errcode = '22023';
  end if;

  select candidate.slot_number into v_slot_number
  from generate_series(1, v_room.manager_count::integer) as candidate(slot_number)
  where not exists (
    select 1 from public.memberships m
    where m.room_id = v_room.id and m.slot_number = candidate.slot_number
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

revoke all on function public.create_auction_room(text, smallint, numeric, smallint, smallint, numeric, text, text, text) from public, anon;
revoke all on function public.join_auction_room(text, text, text) from public, anon;
grant execute on function public.create_auction_room(text, smallint, numeric, smallint, smallint, numeric, text, text, text) to authenticated;
grant execute on function public.join_auction_room(text, text, text) to authenticated;
