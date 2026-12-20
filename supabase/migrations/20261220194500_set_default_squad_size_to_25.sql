-- New DraftLedger rooms default to 25 players per manager.
-- The two-goalkeeper reserve rule remains enforced by place_auction_bid and settlement.
alter table public.auction_rooms
  alter column squad_size set default 25;
