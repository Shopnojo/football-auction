# Shared room invitations and anonymous Auth

## Setup

Set these frontend environment variables locally in `.env.local` and in Vercel's project environment settings:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Use the project's publishable key, never a service-role or secret key in browser code. Anonymous sign-ins must already be enabled in Supabase Auth.

## Applying the database migration

Apply `supabase/migrations/20261218100000_draftledger_room_invites_and_membership_rpcs.sql` only after reconciling the existing migration-history mismatch documented in the project notes. Do not run it manually and also apply it through migration history.

The migration:
- creates `create_auction_room` and `join_auction_room` RPCs for the `authenticated` role (including anonymous Auth sessions);
- makes room roster visibility explicit for existing room participants;
- removes table-level room SELECT and grants only non-secret room columns, preventing members from reading `invite_token_hash`;
- does not grant direct writes to room, participant, membership, bid, lot, or sales tables.

## Invite security

The browser generates a 256-bit random invite token and stores only its SHA-256 hash in the room row. The full token is in the invite URL and is only shown to the host in the UI. The join RPC locks the room row, checks the lobby state and capacity, and creates participant/membership rows transactionally. A repeated join by the same Auth user is idempotent.

Anonymous sessions persist in that browser. Clearing browser storage or using a different device creates a different identity; the guest must join again using the invitation link.

## Current scope

The shared room creation, invite and membership roster flow is connected to Supabase. The main auction page's lots, bid timer, bid acceptance and sale settlement remain local demo state and are **not yet synchronized** between managers. Do not treat this as a completed multiplayer auction until those paths are connected to the secured database engine and tested concurrently.
