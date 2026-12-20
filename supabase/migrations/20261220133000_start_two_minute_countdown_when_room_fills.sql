-- Start a shared two-minute countdown as soon as the final manager joins.
alter table public.auction_rooms
  add column if not exists countdown_ends_at timestamptz;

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
      countdown_ends_at=now()+interval '2 minutes', updated_at=now()
    where id=v_room.id and status='lobby';
  end if;

  return jsonb_build_object('room_id',v_room.id,'participant_id',v_participant_id,
    'membership_id',v_membership_id,'slot_number',v_slot_number,'role','member');
end;
$function$;

revoke all on function public.join_auction_room(text,text,text) from public;
grant execute on function public.join_auction_room(text,text,text) to authenticated;
