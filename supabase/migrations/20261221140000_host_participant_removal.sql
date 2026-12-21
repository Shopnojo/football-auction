-- Host-controlled participant removal without deleting auction history.
alter table public.participants
  add column if not exists removed_at timestamptz;

create or replace function public.remove_auction_participant(
  p_room_id uuid,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_target public.participants%rowtype;
  v_membership_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into v_room
  from public.auction_rooms
  where id = p_room_id
  for update;

  if not found then raise exception 'Auction room not found' using errcode = 'P0002'; end if;
  if v_room.host_user_id <> v_user_id then
    raise exception 'Only the host can remove a participant' using errcode = '42501';
  end if;
  if v_room.status not in ('lobby','countdown','live','paused') then
    raise exception 'Participants cannot be removed from a completed or cancelled room' using errcode = '55000';
  end if;

  select * into v_target
  from public.participants
  where id = p_participant_id and room_id = p_room_id
  for update;

  if not found then raise exception 'Participant not found in this room' using errcode = 'P0002'; end if;
  if v_target.role = 'host' then raise exception 'The host cannot remove themselves' using errcode = '22023'; end if;
  if v_target.removed_at is not null then
    return jsonb_build_object('room_id', p_room_id, 'participant_id', p_participant_id, 'removed', true, 'already_removed', true);
  end if;

  select m.id into v_membership_id
  from public.memberships m
  where m.room_id = p_room_id and m.participant_id = p_participant_id;

  if exists (
    select 1 from public.auction_lots l
    where l.room_id = p_room_id and l.status = 'active'
      and l.current_bidder_membership_id = v_membership_id
  ) then
    raise exception 'This manager currently holds the leading bid. Wait for the lot to settle before removing them.' using errcode = '55000';
  end if;

  update public.participants
  set removed_at = now()
  where id = p_participant_id and room_id = p_room_id;

  return jsonb_build_object('room_id', p_room_id, 'participant_id', p_participant_id, 'removed', true);
end;
$function$;

create or replace function public.reject_bids_from_removed_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if exists (
    select 1
    from public.memberships m
    join public.participants p on p.id = m.participant_id
    where m.id = new.membership_id and p.removed_at is not null
  ) then
    raise exception 'This participant has been removed from the auction' using errcode = '42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists reject_removed_participant_bids on public.auction_bids;
create trigger reject_removed_participant_bids
before insert on public.auction_bids
for each row execute function public.reject_bids_from_removed_participants();

revoke all on function public.remove_auction_participant(uuid,uuid) from public, anon;
grant execute on function public.remove_auction_participant(uuid,uuid) to authenticated;
revoke all on function public.reject_bids_from_removed_participants() from public, anon, authenticated;
