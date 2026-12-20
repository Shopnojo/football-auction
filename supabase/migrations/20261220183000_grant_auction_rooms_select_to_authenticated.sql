-- Allow authenticated clients to issue SELECT queries against auction_rooms.
-- Row-level security remains enabled and restricts visibility to room members.
grant select on table public.auction_rooms to authenticated;
