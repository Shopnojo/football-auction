-- The player catalogue is read-only to clients. Auction writes remain RPC-only.
grant select on public.player_catalogue_with_rating to anon, authenticated;
comment on function public.settle_auction_lot(uuid) is 'Settles an expired active lot exactly once, updates the winning membership atomically, and advances the room queue.';
comment on function public.start_auction_room(uuid) is 'Host-only auction start: creates room lots from the current catalogue and opens the first lot using the persisted room timer.';
