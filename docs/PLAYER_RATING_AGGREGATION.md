# Player Rating Aggregation Decision

## Goal

Produce one annual rating for each player from the league-performance records available through API-Football. The auction valuation uses the annual rating history, age, and the fixed GFR strength of the player's league.

## Agreed constraints

- Target seasons: 2022, 2023, 2024.
- Target leagues: the ten leagues listed in `DRAFTLEDGER_ROADMAP.md`.
- Do not include cup/continental competition ratings in the valuation inputs.
- Do not display appearances or minutes in the auction UI.
- Missing ratings must remain missing; never replace them with zero.
- Preserve source competition/team records where useful for traceability, but calculate one annual rating consistently.

## Edge case: multiple records in one season

A player may have more than one record in the same season because they transferred clubs or the provider returns separate records. The database's `player_season_ratings` table permits only one row per player-season, so the importer must consolidate the records before upserting that row.

### Recommended rule (pending approval)

1. Keep only league records belonging to the ten selected leagues.
2. If the player has one eligible record for a season, use that record's rating.
3. If multiple eligible records exist, combine them using appearances as temporary weights:
   `annual_rating = sum(rating × appearances) / sum(appearances)`.
4. Do not persist or expose appearances as a valuation feature. Use them only as a temporary aggregation weight.
5. If appearances are absent or all weights are zero, use the arithmetic mean of the available eligible ratings and mark the aggregation method as fallback in import diagnostics.
6. If no usable ratings exist, leave the annual rating null.

This is preferable to a plain mean when a player has split a season between clubs, because a short spell should not automatically count as much as a full season. It does not make appearances part of the auction's valuation formula.

## GFR league strength

GFR strength is a separate league-level input. Do not average the league-strength values into the player's annual performance rating. Keep the player performance rating and league strength as distinct inputs to the valuation formula.

If a player has eligible records in more than one selected league during the same season, consolidate only those eligible records using the rule above. The valuation model's league-strength input will need a separate deterministic rule (for example, the league of the most appearances); this is not yet finalised.

## Decisions still required

- [ ] Approve or change the recommended multiple-record aggregation rule.
- [ ] Decide which league-strength value to use when a player has eligible records in multiple selected leagues in one season.
- [ ] Confirm how many seasons are required before a player receives a normal valuation rather than an incomplete-history flag.

Do not start the full import until these rules are implemented and covered by tests.
