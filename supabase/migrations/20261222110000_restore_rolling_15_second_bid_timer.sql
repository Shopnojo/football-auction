-- Reset the active lot's deadline to a full rolling 15 seconds after every accepted bid.
-- Keep all validation, idempotency, squad constraints, and authorization checks intact.
create or replace function public.place_auction_bid(p_lot_id uuid, p_amount_millions numeric, p_request_id uuid default null::uuid)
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
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_amount_millions is null or p_amount_millions <= 0 then
    raise exception 'Bid amount must be positive' using errcode = '22023';
  end if;

  -- Lock the lot first so concurrent bidders serialize against the latest price.
  select * into v_lot from public.auction_lots where id = p_lot_id for update;
  if not found then raise exception 'Auction lot not found' using errcode = 'P0002'; end if;
  select * into v_room from public.auction_rooms where id = v_lot.room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;

  select m.* into v_membership
  from public.memberships m
  join public.participants p on p.id = m.participant_id and p.room_id = m.room_id
  where m.room_id = v_lot.room_id
    and p.user_id = v_user_id
    and p.removed_at is null
  for update of m;
  if not found then
    raise exception 'You are not a manager in this auction room' using errcode = '42501';
  end if;

  -- Repeated request IDs are safe even if the original response was lost.
  if p_request_id is not null then
    select b.id, b.lot_id, b.amount_millions into v_bid_id, v_existing_lot_id, v_existing_amount
    from public.auction_bids b
    where b.membership_id = v_membership.id and b.request_id = p_request_id;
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
  if v_membership.squad_count >= v_room.squad_size then
    raise exception 'Your squad is already full' using errcode = '23514';
  end if;

  select fp.position into v_player_position
  from public.football_players fp where fp.id = v_lot.player_id;
  if not found then raise exception 'Player record not found' using errcode = 'P0002'; end if;

  select count(*) into v_goalkeeper_count
  from public.auction_sales s
  join public.football_players fp on fp.id = s.player_id
  where s.buyer_membership_id = v_membership.id
    and upper(coalesce(fp.position,'')) = 'GK';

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
  -- Preset bids use the configured increment. Custom bids may be any amount
  -- above the next minimum, with the amount stored to two decimal places.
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

  -- Rolling auction clock: every accepted bid earns a fresh 15 seconds.
  update public.auction_lots
  set current_bid_millions = p_amount_millions,
      current_bidder_membership_id = v_membership.id,
      ends_at = now() + interval '15 seconds',
      updated_at = now()
  where id = v_lot.id;
  return v_bid_id;
end;
$function$;

revoke all on function public.place_auction_bid(uuid,numeric,uuid) from public, anon;
grant execute on function public.place_auction_bid(uuid,numeric,uuid) to authenticated;
