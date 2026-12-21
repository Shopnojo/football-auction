-- DraftLedger: host pause/resume with deferred pause during an active player round.
alter table public.auction_rooms
  add column if not exists pause_requested boolean not null default false;

do $$
declare c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.auction_rooms'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.auction_rooms drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.auction_rooms
  add constraint auction_rooms_status_check
  check (status in ('lobby','countdown','live','paused','completed','cancelled'));

create or replace function public.request_auction_pause(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_active_lot boolean;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into v_room from public.auction_rooms where id=p_room_id for update;
  if not found then raise exception 'Auction room not found' using errcode='P0002'; end if;
  if v_room.host_user_id <> v_user_id then raise exception 'Only the host can pause this auction' using errcode='42501'; end if;
  if v_room.status = 'paused' then
    return jsonb_build_object('room_id',v_room.id,'status','paused','already_paused',true);
  end if;
  if v_room.status <> 'live' then raise exception 'Only a live auction can be paused' using errcode='55000'; end if;

  select exists(select 1 from public.auction_lots l where l.room_id=v_room.id and l.status='active') into v_active_lot;
  if v_active_lot then
    update public.auction_rooms set pause_requested=true,updated_at=now() where id=v_room.id;
    return jsonb_build_object('room_id',v_room.id,'status','pause_pending','message','The current player round will finish before pausing.');
  end if;

  update public.auction_rooms set status='paused',pause_requested=false,next_lot_at=null,updated_at=now() where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','paused');
end;
$function$;

create or replace function public.resume_auction_room(p_room_id uuid)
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
  if v_room.host_user_id <> v_user_id then raise exception 'Only the host can resume this auction' using errcode='42501'; end if;
  if v_room.status = 'live' then
    return jsonb_build_object('room_id',v_room.id,'status','live','already_live',true);
  end if;
  if v_room.status <> 'paused' then raise exception 'Only a paused auction can be resumed' using errcode='55000'; end if;
  update public.auction_rooms
  set status='live',pause_requested=false,next_lot_at=now(),updated_at=now()
  where id=v_room.id;
  return jsonb_build_object('room_id',v_room.id,'status','live','resumed_at',now());
end;
$function$;

-- Once a player round settles, honour any pending pause before another player can be opened.
create or replace function public.honour_pending_auction_pause()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status in ('sold','unsold')
     and old.status = 'active' then
    update public.auction_rooms
    set status='paused',pause_requested=false,next_lot_at=null,updated_at=now()
    where id=new.room_id and status='live' and pause_requested=true;
  end if;
  return new;
end;
$function$;

drop trigger if exists honour_pending_auction_pause on public.auction_lots;
create trigger honour_pending_auction_pause
after update of status on public.auction_lots
for each row execute function public.honour_pending_auction_pause();

revoke all on function public.request_auction_pause(uuid) from public, anon;
revoke all on function public.resume_auction_room(uuid) from public, anon;
grant execute on function public.request_auction_pause(uuid) to authenticated;
grant execute on function public.resume_auction_room(uuid) to authenticated;
