# Local player-catalogue import

The importer fetches API-Football player pages and builds **local staging files only**. It does not write to Supabase.

## Requirements

- Node.js with the repository's current dependencies
- A local `.env.local` file containing `API_FOOTBALL_KEY=...`
- Keep `.env.local` and `.cache/` out of Git

## Run a small capped import first

```bash
npm run import:players -- --max-requests 2
```

The request cap limits successful new page requests for that run. The script saves each page as soon as it arrives, so rerunning the same command resumes by skipping cached pages. A failed page is retried on a later run. It uses conservative pacing and exponential backoff for network and rate-limit errors.

After confirming the behavior, run without the cap to continue importing all selected league/season combinations:

```bash
npm run import:players
```

## Audit staged files

After an import has generated both files, run:

```bash
npm run audit:players
```

The audit checks profile IDs, references, selected leagues/seasons, rating ranges, non-negative competition metrics, and league-season coverage. It reports warnings separately from errors. Missing league-season data or structural errors cause a non-zero exit status. Review warnings before any database import.

## Local outputs

- `.cache/player-import/output/players.ndjson` — deduplicated profile records keyed by API-Football player ID
- `.cache/player-import/output/competition-records.ndjson` — eligible per-league/per-season records, retaining missing ratings as `null`

Raw API page responses and checkpoints are stored under `.cache/player-import/`. These files are local, ignored by Git, and can be large.

## Important boundaries

- The importer currently covers the selected leagues and seasons 2022, 2023, and 2024.
- It does not aggregate annual ratings; the project has not approved an aggregation policy yet.
- It does not write to Supabase. Review the staged data and decide on a secure server-side import path before database writes.
- Run a small capped import first. Actual response counts, page totals, quota consumption, and data quality must be checked locally; coverage flags alone do not prove every expected record is available.

## Database import dry run

After the staged-data audit passes, inspect the database mapping without connecting to Supabase:

```bash
npm run plan:player-import
```

This creates `.cache/player-import/output/database-import-plan.json` and reports the expected row counts and destination columns for `football_players` and `player_competition_stats`. It performs no database writes. It exits non-zero if it finds validation errors or warnings, so review the output rather than treating a generated report as approval to import.

Annual `player_season_ratings` rows are intentionally blocked until the project approves how multiple competition/team records become one annual rating. Records with missing team IDs and missing ratings are counted explicitly; missing ratings must remain null, not zero.

## Database mapping notes

The dry-run plan follows the **live Supabase schema**, not just the staging-file names:

- `football_players.api_provider` defaults to `api-football`; the staging profile key is `providerPlayerId`.
- `player_competition_stats.minutes` maps to the database column `minutes_played`.
- `provider_payload` and `raw_stats` exist in the database but are not yet populated by the normalizer/planner. They must not be treated as imported raw payloads.
- The current unique constraint on competition stats includes nullable `provider_team_id`. PostgreSQL unique constraints allow multiple rows when that value is NULL, so repeatable imports must explicitly resolve/deduplicate missing-team rows or add a deliberate database identity strategy before upserting them.
- Do not write annual rows to `player_season_ratings` until the aggregation policy is approved.


## Auction bid idempotency fix

Migration `draftledger_fix_bid_request_idempotency` is applied to the DraftLedger Supabase project and committed under `supabase/migrations/20261217080000_draftledger_fix_bid_request_idempotency.sql`.

The bid RPC now checks an existing request ID for the authenticated room membership before rejecting a retry based on the lot's current state. Reusing that request ID for a different lot or amount raises an error. Verification confirmed the live function contains the fix, the migration is recorded, anonymous-role EXECUTE is revoked, and authenticated-role EXECUTE remains granted.

This is a schema/function verification, not an authenticated end-to-end test: we still need integration coverage for retry-after-success, request-ID mismatch, and concurrent bids. Supabase security advisors continue to flag the intentional authenticated SECURITY DEFINER RPC and RLS policies accessible to anonymous Auth users; review those separately before launch.


### Competition record identity and missing team IDs

The importer, staged-data audit, and database import planner share `scripts/lib/competition-record-key.mjs` so they use the same staged identity. Records with a provider team ID use player + season + league + team ID. When the team ID is missing, the helper fingerprints all available normalized team/metric fields to reduce accidental collisions. This is explicitly best-effort: two genuinely distinct upstream records that are identical in every available field cannot be distinguished without a stable provider identifier. The helper has Node test coverage, but the suite still needs to be run locally.
