-- DraftLedger: rolling 15-second bid window, randomized player order, host-controlled end auction.
-- Every accepted bid resets the active lot's deadline to 15 seconds from the database clock.

create or replace function public.place_auction_bid(
  p_lot_id uuid,
  p_amount_millions numeric,
  p_request_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
  v_lot public.auction_lots%rowtype;
  v_room public.auction_rooms%rowtype;
  v_membership public.memberships%rowtype;
  v_expected_amount numeric(10,2);
  v_bid_id uuid;
  v_existing_lot_id uuid;
  v_existing_amount numeric(10,2);
  v_player_position text;
  v_goalkeeper_count integer;
  v_remaining_slots integer;
begin
  v_user_id := auth.uid();
  if v_user_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_amount_millions is null or p_amount_millions <= 0 then raise exception 'Bid amount must be positive' using errcode = '22023'; end if;

  select * into v_lot from public.auction_lots where id = p_lot_id for update;
  if not found then raise exception 'Auction lot not found' using errcode = 'P0002'; end if;
  select * into v_room from public.auction_rooms where id = v_lot.room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;
  select m.* into v_membership
  from public.memberships m
  join public.participants p on p.id = m.participant_id and p.room_id = m.room_id
  where m.room_id = v_lot.room_id and p.user_id = v_user_id
  for update of m;
  if not found then raise exception 'You are not a manager in this auction room' using errcode = '42501'; end if;

  if p_request_id is not null then
    select b.id, b.lot_id, b.amount_millions into v_bid_id, v_existing_lot_id, v_existing_amount
    from public.auction_bids b where b.membership_id = v_membership.id and b.request_id = p_request_id;
    if found then
      if v_existing_lot_id <> p_lot_id or v_existing_amount <> p_amount_millions then
        raise exception 'Request ID was already used for a different bid' using errcode = '22023';
      end if;
      return v_bid_id;
    end if;
  end if;

  if v_room.status <> 'live' then raise exception 'Auction room is not live' using errcode = '55000'; end if;
  if v_lot.status <> 'active' or v_lot.ends_at is null or v_lot.ends_at <= now() then
    raise exception 'This lot is not accepting bids' using errcode = '55000';
  end if;
  if v_lot.current_bidder_membership_id = v_membership.id then
    raise exception 'Your team already holds the leading bid' using errcode = '22023';
  end if;
  if v_membership.squad_count >= v_room.squad_size then raise exception 'Your squad is already full' using errcode = '23514'; end if;

  select fp.position into v_player_position from public.football_players fp where fp.id = v_lot.player_id;
  if not found then raise exception 'Player record not found' using errcode = 'P0002'; end if;
  select count(*) into v_goalkeeper_count
  from public.auction_sales s
  join public.football_players fp on fp.id = s.player_id
  where s.buyer_membership_id = v_membership.id and upper(coalesce(fp.position,'')) = 'GK';

  v_remaining_slots := v_room.squad_size - v_membership.squad_count;
  if upper(coalesce(v_player_position,'')) <> 'GK'
    and v_goalkeeper_count < 2
    and v_remaining_slots <= (2 - v_goalkeeper_count) then
    raise exception 'Remaining squad slots are reserved for the two required goalkeepers' using errcode = '23514';
  end if;

  v_expected_amount := case
    when v_lot.current_bid_millions is null then v_lot.starting_price_millions
    else v_lot.current_bid_millions + v_room.bid_increment_millions
  end;
  if p_amount_millions < v_expected_amount then
    raise exception 'Bid is below the minimum. The next valid bid is at least % million.', v_expected_amount using errcode = '22023';
  end if;
  if p_amount_millions <> round(p_amount_millions, 2) then
    raise exception 'Bid amounts may have at most two decimal places' using errcode = '22023';
  end if;
  if p_amount_millions > v_membership.remaining_purse_millions then
    raise exception 'Insufficient remaining purse' using errcode = '23514';
  end if;

  insert into public.auction_bids (room_id, lot_id, membership_id, amount_millions, request_id)
  values (v_lot.room_id, v_lot.id, v_membership.id, p_amount_millions, p_request_id)
  returning id into v_bid_id;

  update public.auction_lots
  set current_bid_millions = p_amount_millions,
      current_bidder_membership_id = v_membership.id,
      ends_at = now() + interval '15 seconds',
      updated_at = now()
  where id = v_lot.id;

  return v_bid_id;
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
  select r.* into v_room from public.auction_rooms r where r.id = p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = '22023'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the room host can start the auction' using errcode = '42501'; end if;
  if v_room.status <> 'countdown' then raise exception 'The room must be in its shared countdown before starting' using errcode = '55000'; end if;
  if v_room.countdown_ends_at is null or v_room.countdown_ends_at > now() then
    raise exception 'The two-minute countdown has not finished yet' using errcode = '55000';
  end if;
  select count(*) into v_members from public.memberships m where m.room_id = v_room.id;
  if v_members <> v_room.manager_count then raise exception 'All manager slots must remain filled before starting' using errcode = '55000'; end if;

  select coalesce(max(l.lot_number),0) into v_lot_offset from public.auction_lots l where l.room_id = v_room.id;
  insert into public.auction_lots(room_id,player_id,lot_number,status,starting_price_millions)
  select v_room.id, p.id,
    (v_lot_offset + row_number() over(order by random(), p.id))::integer,
    'queued',1.00
  from public.football_players p
  where not exists(select 1 from public.auction_lots l where l.room_id = v_room.id and l.player_id = p.id)
  order by random(), p.id
  on conflict(room_id,player_id) do nothing;

  select count(*) into v_player_count from public.auction_lots l where l.room_id = v_room.id;
  if v_player_count = 0 then raise exception 'No players are available in the catalogue' using errcode = '55000'; end if;
  select l.id into v_first_lot from public.auction_lots l
  where l.room_id = v_room.id and l.status = 'queued'
  order by l.lot_number limit 1 for update;
  if v_first_lot is not null then
    update public.auction_lots set status='active',opened_at=now(),
      ends_at=now()+interval '15 seconds',updated_at=now()
    where id=v_first_lot;
  end if;
  update public.auction_rooms set status='live',starts_at=now(),updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','starts_at',now(),'lot_count',v_player_count,'active_lot_id',v_first_lot);
end;
$function$;

create or replace function public.advance_auction_lot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_next_lot uuid;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into v_room from public.auction_rooms where id=p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if not exists(select 1 from public.participants p where p.room_id=v_room.id and p.user_id=v_user_id) then
    raise exception 'You are not a member of this room' using errcode='42501';
  end if;
  if v_room.status <> 'live' then return jsonb_build_object('room_id',v_room.id,'status',v_room.status,'advanced',false); end if;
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
    ends_at=now()+interval '15 seconds',
    current_bid_millions=null,current_bidder_membership_id=null,updated_at=now()
  where id=v_next_lot;
  update public.auction_rooms set next_lot_at=null,updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','advanced',true,'active_lot_id',v_next_lot);
end;
$function$;

create or replace function public.end_auction_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into v_room from public.auction_rooms where id=p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the host can end this auction' using errcode='42501'; end if;
  if v_room.status = 'completed' then
    return jsonb_build_object('room_id',v_room.id,'status','completed','already_completed',true);
  end if;

  update public.auction_lots
  set status='withdrawn',closed_at=coalesce(closed_at,now()),updated_at=now()
  where room_id=v_room.id and status in ('queued','active');

  update public.auction_rooms
  set status='completed',next_lot_at=null,updated_at=now()
  where id=v_room.id;

  return jsonb_build_object('room_id',v_room.id,'status','completed','ended_by_host',true);
end;
$function$;

revoke all on function public.end_auction_room(uuid) from public;
grant execute on function public.end_auction_room(uuid) to authenticated;
revoke all on function public.place_auction_bid(uuid,numeric,uuid) from public;
grant execute on function public.place_auction_bid(uuid,numeric,uuid) to authenticated;
revoke all on function public.start_auction_room(uuid) from public;
grant execute on function public.start_auction_room(uuid) to authenticated;
revoke all on function public.advance_auction_lot(uuid) from public;
grant execute on function public.advance_auction_lot(uuid) to authenticated;
