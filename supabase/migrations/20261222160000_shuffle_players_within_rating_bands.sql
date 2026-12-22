-- Shuffle each rating band independently for every newly started auction.
-- Bands remain in priority order: 8.00+, 7.00-7.99, 6.00-6.99, then below 6 or unrated.
-- Existing rooms/lots are not changed. Opening buffer, first bid timer, and access grants remain intact.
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
  v_active_lot uuid;
  v_open_at timestamptz;
begin
  if v_user_id is null then raise exception 'Sign in before starting an auction' using errcode = '28000'; end if;
  select r.* into v_room from public.auction_rooms r where r.id = p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode = '22023'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the room host can start the auction' using errcode = '42501'; end if;
  if v_room.status = 'live' then
    select l.id into v_active_lot from public.auction_lots l where l.room_id = v_room.id and l.status = 'active' order by l.lot_number limit 1;
    return jsonb_build_object('room_id',v_room.id,'status','live','already_started',true,'active_lot_id',v_active_lot);
  end if;
  if v_room.status not in ('lobby','countdown') then raise exception 'This auction room is not waiting to start' using errcode = '55000'; end if;
  if v_room.status = 'countdown' and (v_room.countdown_ends_at is null or v_room.countdown_ends_at > now()) then raise exception 'The shared countdown has not finished' using errcode = '55000'; end if;
  select count(*) into v_members from public.memberships m join public.participants p on p.id=m.participant_id where m.room_id=v_room.id and p.room_id=v_room.id and p.removed_at is null;
  if v_members < 2 then raise exception 'At least two active managers are required to start' using errcode = '55000'; end if;
  if v_members > v_room.manager_count then raise exception 'Active manager count exceeds the room capacity' using errcode = '55000'; end if;

  -- Randomize within each rating band, while always presenting higher bands first.
  -- The randomized order is persisted as lot_number for the lifetime of this room.
  insert into public.auction_lots(room_id,player_id,lot_number,status,starting_price_millions)
  select v_room.id,p.id,row_number() over (
    order by
      case
        when v.five_season_average_rating >= 8.00 then 1
        when v.five_season_average_rating >= 7.00 then 2
        when v.five_season_average_rating >= 6.00 then 3
        else 4
      end,
      random()
  )::integer,'queued',1.00
  from public.football_players p
  left join public.player_catalogue_with_rating v on v.id=p.id
  where not exists (select 1 from public.auction_lots l where l.room_id=v_room.id and l.player_id=p.id)
  order by
    case
      when v.five_season_average_rating >= 8.00 then 1
      when v.five_season_average_rating >= 7.00 then 2
      when v.five_season_average_rating >= 6.00 then 3
      else 4
    end,
    random()
  on conflict (room_id,player_id) do nothing;

  select count(*) into v_player_count from public.auction_lots l where l.room_id=v_room.id;
  if v_player_count=0 then raise exception 'No players are available in the catalogue' using errcode='55000'; end if;
  select l.id into v_first_lot from public.auction_lots l where l.room_id=v_room.id and l.status='queued' order by l.lot_number limit 1 for update;
  v_open_at := now()+interval '15 seconds';
  if v_first_lot is not null then
    update public.auction_lots set status='active',opened_at=now(),ends_at=v_open_at+make_interval(secs=>v_room.bid_timer_seconds),current_bid_millions=null,current_bidder_membership_id=null,updated_at=now() where id=v_first_lot;
  else
    select l.id into v_active_lot from public.auction_lots l where l.room_id=v_room.id and l.status='active' order by l.lot_number limit 1;
    if v_active_lot is null then raise exception 'No queued player is available to open' using errcode='55000'; end if;
  end if;
  update public.auction_rooms set status='live',starts_at=v_open_at,countdown_ends_at=null,updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','starts_at',v_open_at,'lot_count',v_player_count,'active_lot_id',coalesce(v_first_lot,v_active_lot));
end;
$function$;
revoke all on function public.start_auction_room(uuid) from public,anon;
grant execute on function public.start_auction_room(uuid) to authenticated;
