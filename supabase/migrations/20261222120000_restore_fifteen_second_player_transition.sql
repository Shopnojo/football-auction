-- Use a real 15-second inter-lot interval. Keep the next player queued until it expires.
-- DraftLedger: removed participants must not invoke settlement RPCs.
-- Keep the existing lot -> room lock order and all settlement invariants.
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
  v_room_status text;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into v_lot from public.auction_lots where id = p_lot_id for update;
  if not found then raise exception 'Auction lot not found' using errcode = 'P0002'; end if;
  select * into v_room from public.auction_rooms where id = v_lot.room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;

  -- A historical participant row is not sufficient authorization: removal is
  -- a soft-delete, so every room action must explicitly reject removed users.
  if not exists (
    select 1 from public.participants p
    where p.room_id = v_room.id
      and p.user_id = v_user_id
      and p.removed_at is null
  ) then
    raise exception 'You are not an active member of this room' using errcode = '42501';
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

  select r.status into v_room_status from public.auction_rooms r where r.id = v_room.id;
  if v_room_status = 'paused' then
    return jsonb_build_object(
      'lot_id', v_lot.id,
      'status', (select l.status from public.auction_lots l where l.id = v_lot.id),
      'sale_id', v_sale_id,
      'room_status', 'paused',
      'paused_before_next_lot', true
    );
  end if;

  select l.id into v_next_lot from public.auction_lots l where l.room_id=v_room.id and l.status='queued'
    order by l.lot_number limit 1 for update;
  if v_next_lot is not null then
    -- Leave the next player queued during a shared 15-second inter-lot interval.
    -- advance_auction_lot activates the next player only after next_lot_at.
    update public.auction_rooms set next_lot_at=now()+interval '15 seconds',updated_at=now()
    where id=v_room.id;
  else
    select count(*) into v_remaining from public.auction_lots where room_id=v_room.id and status in ('queued','active');
    if v_remaining=0 then update public.auction_rooms set status='completed',next_lot_at=null,updated_at=now() where id=v_room.id; end if;
  end if;
  return jsonb_build_object('lot_id',v_lot.id,'status',(select status from public.auction_lots where id=v_lot.id),'next_lot_id',v_next_lot,'next_lot_at',(select next_lot_at from public.auction_rooms where id=v_room.id),'sale_id',v_sale_id);
end;
$function$;

revoke all on function public.settle_auction_lot(uuid) from public, anon;
grant execute on function public.settle_auction_lot(uuid) to authenticated;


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
  if not exists(select 1 from public.participants p where p.room_id=v_room.id and p.user_id=v_user_id and p.removed_at is null) then
    raise exception 'You are not an active member of this room' using errcode='42501';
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
    ends_at=now()+make_interval(secs=>greatest(1,coalesce(v_room.bid_timer_seconds,15))),
    current_bid_millions=null,current_bidder_membership_id=null,updated_at=now()
  where id=v_next_lot;
  update public.auction_rooms set next_lot_at=null,updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','advanced',true,'active_lot_id',v_next_lot);
end;
$function$;
revoke all on function public.advance_auction_lot(uuid) from public, anon;
grant execute on function public.advance_auction_lot(uuid) to authenticated;
