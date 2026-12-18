# Anonymous Auth and room-membership security

## Access model

DraftLedger permits Supabase anonymous Auth sessions. An anonymous Auth user still has a valid `auth.uid()` and uses the `authenticated` Postgres role; therefore the Supabase advisor warning for policies targeting `authenticated` is expected and cannot, by itself, distinguish a vulnerability from an intentional guest-access model.

The migration `20261218090000_draftledger_explicit_room_membership_rls.sql` makes the checks explicit:

- Auction rooms, lots, bids, and sales are readable only by a valid Auth session whose user is the room host or an explicit room participant.
- Membership rows are readable only by the participant associated with that user or by the room host.
- Participant rows are readable only by their owner or the room host.
- Player catalogue and rating/stat tables remain readable to valid Auth sessions, including anonymous sessions, because the auction UI needs catalogue data.
- This migration adds no write policies and does not disable anonymous sign-in.

## Important boundary

RLS protects data access; it does not by itself authorize joining a room. Room-join/invitation code must create participant and membership records only after validating a valid invitation/code and must prevent clients from assigning themselves host status or writing membership/purse/squad fields directly. Keep those writes behind trusted server code or narrowly scoped RPCs.

The bid RPC must continue checking `auth.uid()`, room membership, live room/lot state, timer, squad capacity, purse, and bid increment. Anonymous users are allowed to bid only after they have a membership row in that room.

## Verification checklist

Use a disposable Supabase project or isolated test fixtures, not a real auction room.

1. Anonymous Auth session with no room membership: cannot read room settings, lots, bids, sales, participants, or memberships for an unrelated room.
2. Anonymous Auth session explicitly added as a participant/member: can read that room's allowed auction data and can call the bid RPC while all bid validations pass.
3. Anonymous Auth session cannot read another participant's membership row or participant record.
4. Signed-in host can read their own room's room-scoped data.
5. Signed-in user from room A cannot read room B's room-scoped data.
6. Anonymous and registered clients cannot directly insert/update/delete auction state tables through PostgREST.
7. Keep the Supabase advisor warning documented as an intentional consequence of allowing anonymous Auth sessions; investigate any policy whose predicate lacks a room/owner check. Do not disable anonymous sign-in merely to silence the warning.

The migration includes an explicit `auth.uid() IS NOT NULL` guard and uses scalar subqueries for stable auth claims. Since anonymous Auth sessions have a non-null UID, this guard does not reject them; room membership is the actual room-data boundary.
