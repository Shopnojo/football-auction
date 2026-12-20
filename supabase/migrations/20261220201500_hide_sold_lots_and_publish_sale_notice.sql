-- Hide settled lots from other managers while keeping the live queue visible.
drop policy if exists "Room participants can read auction lots" on public.auction_lots;
create policy "Room participants can read unsettled auction lots"
on public.auction_lots for select to authenticated
using (
  status in ('queued','active')
  and (private.is_room_host(room_id) or private.is_room_participant(room_id))
);

create or replace function public.get_latest_auction_sale(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_sale record;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if not exists (select 1 from public.participants p where p.room_id=p_room_id and p.user_id=v_user_id) then
    raise exception 'You are not a member of this room' using errcode='42501';
  end if;
  select s.id, s.player_id, fp.full_name as player_name, m.team_name,
    s.sale_price_millions, s.sold_at
  into v_sale
  from public.auction_sales s
  join public.football_players fp on fp.id=s.player_id
  join public.memberships m on m.id=s.buyer_membership_id
  where s.room_id=p_room_id
  order by s.sold_at desc, s.created_at desc
  limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id',v_sale.id,'player_id',v_sale.player_id,'player_name',v_sale.player_name,
    'team_name',v_sale.team_name,'sale_price_millions',v_sale.sale_price_millions,'sold_at',v_sale.sold_at);
end;
$function$;
revoke all on function public.get_latest_auction_sale(uuid) from public;
grant execute on function public.get_latest_auction_sale(uuid) to authenticated;