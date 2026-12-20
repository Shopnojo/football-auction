-- Permit the host to start only after the shared countdown expires.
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
  if v_room.status <> 'countdown' then raise exception 'The room must be in its shared countdown before starting' using errcode = '55000'; end if;
  if v_room.countdown_ends_at is null or v_room.countdown_ends_at > now() then
    raise exception 'The two-minute countdown has not finished yet' using errcode = '55000';
  end if;
  select count(*) into v_members from public.memberships m where m.room_id=v_room.id;
  if v_members <> v_room.manager_count then raise exception 'All manager slots must remain filled before starting' using errcode = '55000'; end if;

  select coalesce(max(l.lot_number),0) into v_lot_offset from public.auction_lots l where l.room_id=v_room.id;
  insert into public.auction_lots(room_id,player_id,lot_number,status,starting_price_millions)
  select v_room.id,p.id,
    (v_lot_offset+row_number() over(order by p.current_league_strength desc nulls last,
      v.five_season_average_rating desc nulls last,p.full_name asc))::integer,
    'queued',1.00
  from public.football_players p
  left join public.player_catalogue_with_rating v on v.id=p.id
  where not exists(select 1 from public.auction_lots l where l.room_id=v_room.id and l.player_id=p.id)
  order by p.current_league_strength desc nulls last,v.five_season_average_rating desc nulls last,p.full_name asc
  on conflict(room_id,player_id) do nothing;

  select count(*) into v_player_count from public.auction_lots l where l.room_id=v_room.id;
  if v_player_count=0 then raise exception 'No players are available in the catalogue' using errcode='55000'; end if;
  select l.id into v_first_lot from public.auction_lots l
    where l.room_id=v_room.id and l.status='queued' order by l.lot_number limit 1 for update;
  if v_first_lot is not null then
    update public.auction_lots set status='active',opened_at=now(),
      ends_at=now()+make_interval(secs=>v_room.bid_timer_seconds),updated_at=now() where id=v_first_lot;
  end if;
  update public.auction_rooms set status='live',starts_at=now(),updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','starts_at',now(),'lot_count',v_player_count,'active_lot_id',v_first_lot);
end;
$function$;
revoke all on function public.start_auction_room(uuid) from public;
grant execute on function public.start_auction_room(uuid) to authenticated;