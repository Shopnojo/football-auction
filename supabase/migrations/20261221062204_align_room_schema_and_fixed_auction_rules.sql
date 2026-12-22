-- Align the live room schema with the shared-room application.
-- Additive compatibility columns plus fixed auction timing and bid-step rules.

alter table public.participants
  add column if not exists removed_at timestamptz;

alter table public.auction_rooms
  add column if not exists pause_requested boolean not null default false;

-- Existing rooms are moved to the current auction rules as well.
update public.auction_rooms set bid_timer_seconds = 15 where bid_timer_seconds <> 15;
alter table public.auction_rooms alter column bid_timer_seconds set default 15;
alter table public.auction_rooms drop constraint if exists auction_rooms_bid_timer_seconds_check;
alter table public.auction_rooms
  add constraint auction_rooms_bid_timer_seconds_check check (bid_timer_seconds = 15);

update public.auction_rooms set bid_increment_millions = 0.50 where bid_increment_millions <> 0.50;
alter table public.auction_rooms alter column bid_increment_millions set default 0.50;
alter table public.auction_rooms drop constraint if exists auction_rooms_bid_increment_millions_check;
alter table public.auction_rooms
  add constraint auction_rooms_bid_increment_millions_check check (bid_increment_millions = 0.50);

CREATE OR REPLACE FUNCTION public.create_auction_room(p_name text, p_manager_count smallint, p_purse_millions numeric, p_squad_size smallint, p_bid_timer_seconds smallint, p_bid_increment_millions numeric, p_display_name text, p_team_name text, p_invite_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if p_bid_timer_seconds is distinct from 15 then
    raise exception 'The rolling bid timer is fixed at 15 seconds' using errcode = '22023';
  end if;
  if p_bid_increment_millions is distinct from 0.50 then
    raise exception 'The bid increment is fixed at 0.50 million' using errcode = '22023';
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
$function$

