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
