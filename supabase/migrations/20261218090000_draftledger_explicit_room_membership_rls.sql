-- DraftLedger: make the anonymous-Auth access model explicit in RLS.
-- Anonymous Supabase Auth sessions remain allowed, but room data is only visible
-- when auth.uid() belongs to a participant or host for that room.
-- Public catalogue data remains readable to any valid Auth session, including
-- anonymous sessions, because auction clients need it before/while joining rooms.
-- This migration does not grant table writes or change Auth provider settings.

drop policy if exists "Room participants can read auction bids" on public.auction_bids;
create policy "Room participants can read auction bids"
on public.auction_bids for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(room_id)
    or private.is_room_participant(room_id)
  )
);

drop policy if exists "Room participants can read auction lots" on public.auction_lots;
create policy "Room participants can read auction lots"
on public.auction_lots for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(room_id)
    or private.is_room_participant(room_id)
  )
);

drop policy if exists "Room members can read room settings" on public.auction_rooms;
create policy "Room members can read room settings"
on public.auction_rooms for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(id)
    or private.is_room_participant(id)
  )
);

drop policy if exists "Room participants can read auction sales" on public.auction_sales;
create policy "Room participants can read auction sales"
on public.auction_sales for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    private.is_room_host(room_id)
    or private.is_room_participant(room_id)
  )
);

drop policy if exists "Participants can read memberships in their room" on public.memberships;
create policy "Participants can read memberships in their room"
on public.memberships for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    exists (
      select 1
      from public.participants p
      where p.id = memberships.participant_id
        and p.user_id = (select auth.uid())
    )
    or private.is_room_host(room_id)
  )
);

drop policy if exists "Participants can read own participant record and hosts can read" on public.participants;
create policy "Participants can read own participant record and hosts can read"
on public.participants for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    user_id = (select auth.uid())
    or private.is_room_host(room_id)
  )
);

drop policy if exists "Authenticated users can read player catalogue" on public.football_players;
create policy "Authenticated users can read player catalogue"
on public.football_players for select to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can read player competition stats" on public.player_competition_stats;
create policy "Authenticated users can read player competition stats"
on public.player_competition_stats for select to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can read player season ratings" on public.player_season_ratings;
create policy "Authenticated users can read player season ratings"
on public.player_season_ratings for select to authenticated
using ((select auth.uid()) is not null);

-- Deliberately do not add policies for INSERT/UPDATE/DELETE. Writes must go
-- through narrowly scoped RPCs or trusted server-side import/settlement paths.
