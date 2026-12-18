# DraftLedger Development Roadmap

This checklist is the shared project tracker. GitHub `main` is the source of truth for code; local secrets such as `.env.local` must never be committed.

## Phase 1 — Development workflow
- [x] API-Football connection test
- [x] Check coverage flags for the 10 selected leagues in seasons 2022, 2023 and 2024
- [x] Push local dependency and API-test changes to GitHub
- [x] Add error details and rate-limit-aware retry/pacing to the pagination estimator
- [x] Cache successful estimate checks and retry only failed combinations
- [x] Preserve all successful estimator checkpoints when reruns are interrupted
- [x] Ignore the local estimator cache in Git
- [ ] Verify estimator end-to-end locally after pulling
- [ ] Run `npm audit` and `npm run build` on the current checkout
- [ ] Confirm `.env.local` is ignored by Git

## Phase 2 — Player catalogue and importer
- [x] Select the 10 leagues and retain their supplied GFR strengths
- [x] Create player, season-rating and competition-stat tables
- [ ] Decide how multiple league/team records in one season become one annual player rating
- [x] Add explicit aggregation strategies and tests without choosing an unapproved default
- [x] Add a tested API-Football response normalizer (filters to selected leagues/seasons, preserves missing ratings as null, retains competition metrics and eligible records without aggregation)
- [x] Implement resumable pagination, retries, and local staging output (not yet runtime-verified)
- [ ] Run a small capped import locally and inspect output
- [ ] Import 2022–2024 player profiles and league ratings
- [ ] Deduplicate player profiles across seasons, leagues and clubs
- [ ] Record missing ratings without treating them as zero
- [x] Add a staged-data audit for IDs, rating ranges, competition metrics and league-season coverage
- [x] Harden API error-payload parsing and align audit deduplication checks with the importer
- [x] Add a database import-plan dry run (mapping/validation only; no Supabase writes)
- [x] Compare import-plan column mapping against the live Supabase schema
- [x] Centralize staged competition-record identity keys and test missing-team-ID fingerprints
- [ ] Design repeatable database upserts for competition records with missing team IDs
- [x] Fix bid RPC idempotency ordering and reject request-ID reuse with a different lot/amount
- [x] Document authenticated bid RPC integration scenarios and state assertions (`docs/AUCTION_BID_TEST_PLAN.md`)
- [ ] Implement and run authenticated integration tests for bid retries, mismatched request IDs, and concurrent bids
- [ ] Run a capped import and audit its actual output locally
- [ ] Check import counts and data quality

### Selected leagues and GFR strength
| League | API-Football ID | GFR strength |
|---|---:|---:|
| Premier League | 39 | 90.8 |
| Bundesliga | 78 | 86.4 |
| LaLiga | 140 | 86.3 |
| Serie A | 135 | 85.6 |
| Ligue 1 | 61 | 85.3 |
| Brazilian Série A | 71 | 84.0 |
| Belgian Pro League | 144 | 82.6 |
| Liga Portugal | 94 | 81.9 |
| Argentine Primera División | 128 | 81.6 |
| EFL Championship | 40 | 81.2 |

The API coverage check marked all 30 league-season combinations (10 leagues × 2022, 2023, 2024) as having player coverage. This is a planning result; actual records will be checked during import.

## Phase 3 — Valuation model
- [ ] Finalise age curve and prospect/veteran treatment
- [ ] Define rating multiplier
- [ ] Define normalised league-strength multiplier
- [ ] Set base price, minimum, maximum and rounding
- [ ] Define missing/partial-history policy
- [ ] Test representative players across leagues and ages

## Phase 4 — Auction backend
- [x] Create initial room, participant and membership tables
- [x] Create player catalogue, lots, bids and sales tables
- [x] Create initial atomic bid RPC
- [x] Fix/check bid-request idempotency (migration applied and grants verified; integration tests remain)
- [ ] Implement timer expiry and atomic sale settlement
- [ ] Enforce squad limits, goalkeeper minimum and purse constraints
- [ ] Handle unsold lots, pauses and reconnects
- [ ] Test concurrent bids and duplicate settlement (bid RPC scenarios documented; runtime tests pending)

## Phase 5 — Frontend integration
- [ ] Inspect and consolidate current UI
- [x] Implement browser-persisted anonymous Auth session flow (REST Auth endpoints; environment variables required)
- [x] Implement secure room creation and invitation joining with hashed invite tokens and room-scoped roster reads (shared lobby only; auction state is still local)
- [ ] Build lobby and manager/team views
- [ ] Connect catalogue and calculated starting prices
- [ ] Build live lot, bidding, timer and purse UI
- [ ] Add real-time updates and reconnect handling
- [ ] Add final squad and auction summary views

## Phase 6 — Launch readiness
- [ ] Test with multiple managers
- [ ] Verify RLS and room isolation
- [ ] Test bidding, timers, settlement, reconnects and constraints
- [ ] Run production build and dependency audit
- [ ] Deploy and run a full mock auction

## Working rules
1. Inspect the current repository before changing files.
2. Keep secrets in local environment files; never use a `NEXT_PUBLIC_` prefix for the API-Football key.
3. Make focused changes, commit them to GitHub, and report the commit SHA.
4. Do not claim local build/runtime verification unless it was actually run.
5. Prefer resumable imports and idempotent operations over one-shot scripts.
