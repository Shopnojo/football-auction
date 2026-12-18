-- Allow the room host to start the shared room only when every manager slot is filled.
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
begin
  if v_user_id is null then
    raise exception 'Sign in before starting an auction' using errcode = '28000';
  end if;

  select r.* into v_room
  from public.auction_rooms r
  where r.id = p_room_id
  for update;

  if not found then
    raise exception 'Auction room not found' using errcode = '22023';
  end if;
  if v_room.host_user_id <> v_user_id then
    raise exception 'Only the room host can start the auction' using errcode = '42501';
  end if;
  if v_room.status <> 'lobby' then
    raise exception 'This auction room is not waiting to start' using errcode = '55000';
  end if;

  select count(*) into v_members
  from public.memberships m
  where m.room_id = v_room.id;

  if v_members <> v_room.manager_count then
    raise exception 'All manager slots must be filled before starting' using errcode = '55000';
  end if;

  update public.auction_rooms
  set status = 'live', starts_at = now(), updated_at = now()
  where id = v_room.id;

  return jsonb_build_object('room_id', v_room.id, 'status', 'live', 'starts_at', now());
end;
$function$;

revoke all on function public.start_auction_room(uuid) from public, anon;
grant execute on function public.start_auction_room(uuid) to authenticated;
