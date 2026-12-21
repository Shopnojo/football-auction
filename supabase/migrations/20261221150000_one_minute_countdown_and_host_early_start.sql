-- DraftLedger: one-minute shared countdown and host early-start option.
-- Room membership is serialized by the room row lock in join_auction_room.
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
  if v_user_id is null then raise exception 'Sign in before joining a room' using errcode = '28000'; end if;
  if p_invite_token_hash is null or p_invite_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation link' using errcode = '22023';
  end if;
  if v_display_name = '' or char_length(v_display_name) > 40 then
    raise exception 'Display name must be between 1 and 40 characters' using errcode = '22023';
  end if;
  if v_team_name = '' or char_length(v_team_name) > 40 then
    raise exception 'Team name must be between 1 and 40 characters' using errcode = '22023';
  end if;

  select r.* into v_room from public.auction_rooms r
  where r.invite_token_hash = p_invite_token_hash and r.status = 'lobby'
  for update;
  if not found then
    raise exception 'This invitation is invalid or the room is no longer accepting managers' using errcode = '22023';
  end if;

  select p.id, p.role into v_participant_id, v_existing_role
  from public.participants p where p.room_id = v_room.id and p.user_id = v_user_id;

  if v_participant_id is not null then
    if exists(select 1 from public.participants p where p.id=v_participant_id and p.removed_at is not null) then
      raise exception 'You have been removed from this auction' using errcode = '42501';
    end if;
    select m.id, m.slot_number into v_membership_id, v_slot_number
    from public.memberships m where m.room_id = v_room.id and m.participant_id = v_participant_id;
    return jsonb_build_object('room_id',v_room.id,'participant_id',v_participant_id,
      'membership_id',v_membership_id,'slot_number',v_slot_number,'role',v_existing_role);
  end if;

  select count(*) into v_count from public.memberships m where m.room_id = v_room.id;
  if v_count >= v_room.manager_count then raise exception 'This auction room is full' using errcode = '22023'; end if;

  select candidate.slot_number into v_slot_number
  from generate_series(1, v_room.manager_count::integer) as candidate(slot_number)
  where not exists (select 1 from public.memberships m where m.room_id=v_room.id and m.slot_number=candidate.slot_number)
  order by candidate.slot_number limit 1;
  if v_slot_number is null then raise exception 'No manager slots are available' using errcode = '22023'; end if;

  insert into public.participants(room_id,user_id,display_name,role)
  values(v_room.id,v_user_id,v_display_name,'manager') returning id into v_participant_id;
  insert into public.memberships(room_id,participant_id,team_name,slot_number,remaining_purse_millions,squad_count)
  values(v_room.id,v_participant_id,v_team_name,v_slot_number,v_room.purse_millions,0)
  returning id into v_membership_id;

  select count(*) into v_count from public.memberships m where m.room_id=v_room.id;
  if v_count = v_room.manager_count then
    update public.auction_rooms set status='countdown',
      countdown_ends_at=now()+interval '1 minute', updated_at=now()
    where id=v_room.id and status='lobby';
  end if;

  return jsonb_build_object('room_id',v_room.id,'participant_id',v_participant_id,
    'membership_id',v_membership_id,'slot_number',v_slot_number,'role','member');
end;
$function$;

create or replace function public.start_auction_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_members integer;
  v_player_count integer;
  v_first_lot uuid;
  v_lot_offset integer;
begin
  if v_user_id is null then raise exception 'Sign in before starting an auction' using errcode = '28000'; end if;
  select r.* into v_room from public.auction_rooms r where r.id=p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = '22023'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the room host can start the auction' using errcode = '42501'; end if;

  if v_room.status = 'countdown' then
    if v_room.countdown_ends_at is null or v_room.countdown_ends_at > now() then
      raise exception 'The shared one-minute countdown has not finished yet' using errcode = '55000';
    end if;
  elsif v_room.status <> 'lobby' then
    raise exception 'The room must be in its lobby or an expired countdown before starting' using errcode = '55000';
  end if;

  select count(*) into v_members
  from public.memberships m
  join public.participants p on p.id=m.participant_id
  where m.room_id=v_room.id and p.removed_at is null;
  if v_members < 2 then raise exception 'At least two managers must be present to start the auction' using errcode = '55000'; end if;
  if v_room.status = 'countdown' and v_members <> v_room.manager_count then
    raise exception 'All manager slots must remain filled before the countdown can auto-start' using errcode = '55000';
  end if;

  select coalesce(max(l.lot_number),0) into v_lot_offset from public.auction_lots l where l.room_id=v_room.id;
  insert into public.auction_lots(room_id,player_id,lot_number,status,starting_price_millions)
  select v_room.id,p.id,(v_lot_offset + row_number() over(order by random(),p.id))::integer,'queued',1.00
  from public.football_players p
  where not exists(select 1 from public.auction_lots l where l.room_id=v_room.id and l.player_id=p.id)
  order by random(),p.id
  on conflict(room_id,player_id) do nothing;

  select count(*) into v_player_count from public.auction_lots l where l.room_id=v_room.id;
  if v_player_count=0 then raise exception 'No players are available in the catalogue' using errcode = '55000'; end if;
  select l.id into v_first_lot from public.auction_lots l
  where l.room_id=v_room.id and l.status='queued'
  order by l.lot_number limit 1 for update;
  if v_first_lot is not null then
    update public.auction_lots set status='active',opened_at=now(),
      ends_at=now()+make_interval(secs=>v_room.bid_timer_seconds),updated_at=now()
    where id=v_first_lot;
  end if;
  update public.auction_rooms set status='live',starts_at=now(),countdown_ends_at=null,updated_at=now()
  where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','starts_at',now(),'lot_count',v_player_count,'active_lot_id',v_first_lot,'manager_count',v_members);
end;
$function$;

revoke all on function public.join_auction_room(text,text,text) from public, anon;
grant execute on function public.join_auction_room(text,text,text) to authenticated;
revoke all on function public.start_auction_room(uuid) from public, anon;
grant execute on function public.start_auction_room(uuid) to authenticated;
