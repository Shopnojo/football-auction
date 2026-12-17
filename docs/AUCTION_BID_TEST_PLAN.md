# Auction bid RPC integration test plan

## Purpose

Exercise `public.place_auction_bid(p_lot_id, p_amount_millions, p_request_id)` through an authenticated Supabase session. These tests must use a dedicated test room and test users; do not run destructive or money-changing cases against a real auction room.

The RPC is a `SECURITY DEFINER` function. Test through the public RPC as the authenticated role rather than bypassing its checks with direct table writes in the scenario under test. Fixture setup/cleanup may use a privileged test-only connection and must be isolated from production data.

## Fixture requirements

Create a disposable room with:
- status `live`, squad size at least 2, a known bid increment, and enough time remaining;
- two authenticated test users who are participants and have memberships in the room;
- one active lot with a known starting price and future `ends_at`;
- membership purse and squad counts chosen per test.

Record the original fixture state so cleanup can remove only test-owned rows. Never store service-role keys in the browser or commit credentials. Run concurrent cases against the same disposable lot and restore fixtures between cases.

## Required cases

| Case | Setup / action | Expected result |
| --- | --- | --- |
| First valid bid | Manager A bids exactly the starting price with request ID R1 | One bid row; lot points to A and the amount |
| Retry after success | Repeat the identical call with R1 | Same bid UUID returned; no additional bid; lot unchanged |
| Retry after lot advances | A valid bid is recorded, then another manager advances the lot; retry the original request | Original bid UUID returned, not a new bid and not a stale-state error |
| Retry after close | A valid bid is recorded, then close/expire the room or lot; retry original request | Original bid UUID returned |
| Request ID reused with changed amount | Reuse R1 with a different amount | Rejected; no extra bid or lot mutation |
| Request ID reused for another lot | Reuse R1 against another lot in the same room | Rejected; no extra bid or lot mutation |
| Concurrent same request | Submit the identical request concurrently twice | Both callers resolve to the same bid UUID; exactly one bid row |
| Concurrent competing bids | Two managers submit bids for the same lot at the same current price | At most one succeeds at that price; the other must be rejected after seeing the new state |
| Bid after expiry | Submit a new request after `ends_at` | Rejected; no bid or lot mutation |
| Room not live | Room status is not `live` | Rejected; no bid or lot mutation |
| Not a room manager | Authenticated user has no membership in the room | Rejected; no bid or lot mutation |
| Already top bidder | Current bidder submits another bid | Rejected; no bid or lot mutation |
| Invalid increment | Amount differs from the next permitted bid | Rejected; no bid or lot mutation |
| Insufficient purse | Next valid amount exceeds remaining purse | Rejected; no bid or lot mutation |
| Full squad | Membership squad count equals room squad size | Rejected; no bid or lot mutation |
| Unauthenticated caller | Call without an authenticated user | Rejected |
| Request ID omitted | Make a valid bid with null request ID | Bid works; retry semantics are not guaranteed for that request |

## Assertions

For every rejected request, compare before/after snapshots and assert:
- no additional `auction_bids` row;
- `auction_lots.current_bid_millions` and `current_bidder_membership_id` are unchanged;
- purse and squad count are unchanged.

For successful bids, assert exactly one new bid row and correct lot state. Bid placement should not itself deduct the winning price from the purse or add a player to the squad; that belongs to atomic sale settlement.

## Execution notes

- Use a test project or disposable local Supabase stack if possible.
- Use separate authenticated clients for concurrent users.
- Add a barrier so concurrent requests are launched together, and capture both returned values/errors.
- Verify the database state after the concurrent calls; client responses alone are insufficient.
- Run the full suite after any change to the RPC, relevant constraints, or membership/lot locking.
- The RPC has been inspected and its idempotency migration/grants were verified in the hosted database, but these integration cases have **not** been executed yet.
