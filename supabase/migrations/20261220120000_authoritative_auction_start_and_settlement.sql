-- Authoritative room start and lot settlement for DraftLedger.
-- Start creates a deterministic room queue and opens the first lot.
-- Settlement is idempotent and updates the winner's purse/squad in one transaction.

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
begin
  if v_user_id is null then raise exception 'Sign in before starting an auction' using errcode = '28000'; end if;
  select r.* into v_room from public.auction_rooms r where r.id = p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = '22023'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the room host can start the auction' using errcode = '42501'; end if;
  if v_room.status <> 'lobby' then raise exception 'This auction room is not waiting to start' using errcode = '55000'; end if;
  select count(*) into v_members from public.memberships m where m.room_id = v_room.id;
  if v_members <> v_room.manager_count then raise exception 'All manager slots must be filled before starting' using errcode = '55000'; end if;

  insert into public.auction_lots(room_id, player_id, lot_number, status, starting_price_millions)
  select v_room.id, p.id,
    row_number() over (order by p.current_league_strength desc nulls last, v.five_season_average_rating desc nulls last, p.full_name asc)::integer,
    'queued', 1.00
  from public.football_players p
  left join public.player_catalogue_with_rating v on v.id = p.id
  where not exists (select 1 from public.auction_lots l where l.room_id = v_room.id and l.player_id = p.id)
  order by p.current_league_strength desc nulls last, v.five_season_average_rating desc nulls last, p.full_name asc
  on conflict (room_id, player_id) do nothing;

  select count(*) into v_player_count from public.auction_lots l where l.room_id = v_room.id;
  if v_player_count = 0 then raise exception 'No players are available in the catalogue' using errcode = '55000'; end if;
  select l.id into v_first_lot from public.auction_lots l where l.room_id = v_room.id and l.status = 'queued' order by l.lot_number limit 1 for update;
  if v_first_lot is not null then
    update public.auction_lots set status = 'active', opened_at = now(),
      ends_at = now() + make_interval(secs => v_room.bid_timer_seconds), updated_at = now()
    where id = v_first_lot;
  end if;
  update public.auction_rooms set status = 'live', starts_at = now(), updated_at = now() where id = v_room.id;
  return jsonb_build_object('room_id', v_room.id, 'status', 'live', 'starts_at', now(), 'lot_count', v_player_count, 'active_lot_id', v_first_lot);
end;
$function$;

create or replace function public.settle_auction_lot(p_lot_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_lot public.auction_lots%rowtype;
  v_room public.auction_rooms%rowtype;
  v_winner public.memberships%rowtype;
  v_position text;
  v_gk_count integer;
  v_sale_id uuid;
  v_next_lot uuid;
  v_remaining integer;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into v_lot from public.auction_lots where id = p_lot_id for update;
  if not found then raise exception 'Auction lot not found' using errcode = 'P0002'; end if;
  select * into v_room from public.auction_rooms where id = v_lot.room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.participants p where p.room_id = v_room.id and p.user_id = v_user_id) then
    raise exception 'You are not a member of this room' using errcode = '42501';
  end if;
  if v_lot.status in ('sold','unsold','withdrawn') then
    return jsonb_build_object('lot_id',v_lot.id,'status',v_lot.status,'already_settled',true);
  end if;
  if v_room.status <> 'live' or v_lot.status <> 'active' then raise exception 'Lot is not active in a live auction' using errcode = '55000'; end if;
  if v_lot.ends_at is null or v_lot.ends_at > now() then raise exception 'Bidding deadline has not passed' using errcode = '55000'; end if;

  if v_lot.current_bidder_membership_id is not null and v_lot.current_bid_millions is not null then
    select m.* into v_winner from public.memberships m where m.id = v_lot.current_bidder_membership_id and m.room_id = v_room.id for update;
    select lower(coalesce(p.position,'')) into v_position from public.football_players p where p.id = v_lot.player_id;
    select count(*) into v_gk_count from public.auction_sales s
      join public.football_players fp on fp.id=s.player_id
      where s.buyer_membership_id=v_winner.id
        and (lower(coalesce(fp.position,'')) like '%goalkeeper%' or lower(coalesce(fp.position,''))='gk');
    if v_winner.id is not null and v_winner.squad_count < v_room.squad_size
      and v_winner.remaining_purse_millions >= v_lot.current_bid_millions
      and (v_position like '%goalkeeper%' or v_position='gk'
        or v_winner.squad_count < v_room.squad_size - greatest(0,2-v_gk_count)) then
      insert into public.auction_sales(room_id,lot_id,player_id,buyer_membership_id,sale_price_millions)
      values(v_room.id,v_lot.id,v_lot.player_id,v_winner.id,v_lot.current_bid_millions)
      on conflict (lot_id) do nothing returning id into v_sale_id;
      if v_sale_id is not null then
        update public.memberships set remaining_purse_millions=remaining_purse_millions-v_lot.current_bid_millions,
          squad_count=squad_count+1 where id=v_winner.id;
        update public.auction_lots set status='sold',closed_at=now(),updated_at=now() where id=v_lot.id;
      end if;
    else
      update public.auction_lots set status='unsold',closed_at=now(),updated_at=now() where id=v_lot.id;
    end if;
  else
    update public.auction_lots set status='unsold',closed_at=now(),updated_at=now() where id=v_lot.id;
  end if;

  select l.id into v_next_lot from public.auction_lots l where l.room_id=v_room.id and l.status='queued'
    order by l.lot_number limit 1 for update;
  if v_next_lot is not null then
    update public.auction_lots set status='active',opened_at=now(),
      ends_at=now()+make_interval(secs=>v_room.bid_timer_seconds),
      current_bid_millions=null,current_bidder_membership_id=null,updated_at=now()
    where id=v_next_lot;
  else
    select count(*) into v_remaining from public.auction_lots where room_id=v_room.id and status in ('queued','active');
    if v_remaining=0 then update public.auction_rooms set status='completed',updated_at=now() where id=v_room.id; end if;
  end if;
  return jsonb_build_object('lot_id',v_lot.id,'status',(select status from public.auction_lots where id=v_lot.id),'next_lot_id',v_next_lot,'sale_id',v_sale_id);
end;
$function$;

revoke all on function public.settle_auction_lot(uuid) from public;
grant execute on function public.settle_auction_lot(uuid) to authenticated;
grant execute on function public.start_auction_room(uuid) to authenticated;
