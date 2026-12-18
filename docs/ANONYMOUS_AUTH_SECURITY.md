# Anonymous Auth and room-membership security

## Access model

DraftLedger permits Supabase anonymous Auth sessions. An anonymous Auth user has a valid `auth.uid()` and uses the `authenticated` Postgres role. The Supabase advisor warning for policies targeting `authenticated` is expected under this product choice; review each policy predicate rather than disabling anonymous sign-ins.

The migration `20261218043144_draftledger_room_invites_and_membership_rpcs.sql` implements the room entry boundary:

- Room creation and joining are performed by SECURITY DEFINER RPCs that require `auth.uid()`.
- Joining requires possession of a high-entropy invitation token; only its SHA-256 hash is stored.
- The invitation hash is excluded from authenticated column-level SELECT grants.
- A room row is locked during joins, capacity is checked transactionally, and participant/membership creation happens in the same transaction.
- Repeated joins by the same Auth user are idempotent.
- Room, membership and participant reads require the current user to be a host or explicit member of that room.
- No direct write policies are added for room state, memberships, bids, lots or sales.

## Important boundary

The shared-room invitation and roster flow is implemented, but the main auction UI still uses browser-local demo state for lots, bidding, timer and settlement. The bid RPC exists in the database, but the UI is not yet connected to it. Do not treat the current prototype as a completed multiplayer auction until those flows are connected and tested concurrently.

Anonymous sessions persist in the browser. Clearing browser storage or switching devices creates a new identity; a guest needs the invitation link to join again. Do not expose a Supabase service-role/secret key in frontend environment variables.

## Verification

The new migration was executed inside a database transaction and rolled back after checking that:

- the SQL DDL parses against the current schema;
- authenticated users can select allowed room columns but cannot select `invite_token_hash`;
- authenticated users can execute the two room RPCs;
- the `anon` Postgres role cannot execute those RPCs directly;
- unauthenticated calls to both RPCs are rejected.

These are database-level smoke checks, not a full two-browser integration test. The migration is applied to the hosted Supabase project and the migration file has been renamed to match the recorded version (`20261218043144`). Keep this file aligned with that version in future pulls.
