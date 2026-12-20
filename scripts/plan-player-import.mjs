import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { competitionRecordKey } from "./lib/competition-record-key.mjs";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, ".cache", "player-import", "output");
const REPORT_PATH = path.join(OUTPUT, "database-import-plan.json");

async function readNdjson(filename) {
  const content = await readFile(path.join(OUTPUT, filename), "utf8");
  return content.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(filename + " line " + (index + 1) + " is invalid JSON."); }
  });
}

function isPositiveSafeId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function main() {
  const profiles = await readNdjson("players.ndjson");
  const records = await readNdjson("competition-records.ndjson");
  let selection = null;
  try { selection = JSON.parse(await readFile(path.join(OUTPUT, "selection-report.json"), "utf8")); } catch { /* report is required before approval below */ }
  const errors = [];
  const warnings = [];
  const profileIds = new Set();
  const recordKeys = new Set();
  let missingTeamIds = 0;
  let missingRatings = 0;

  for (const [index, profile] of profiles.entries()) {
    const row = index + 1;
    if (!isPositiveSafeId(profile.providerPlayerId)) {
      errors.push("Profile row " + row + " has an invalid providerPlayerId.");
      continue;
    }
    if (profileIds.has(profile.providerPlayerId)) errors.push("Duplicate provider player ID " + profile.providerPlayerId + ".");
    profileIds.add(profile.providerPlayerId);
    if (!profile.fullName) warnings.push("Profile " + profile.providerPlayerId + " has no fullName.");
    if (!profile.position) warnings.push("Profile " + profile.providerPlayerId + " has no normalized position.");
  }

  for (const [index, record] of records.entries()) {
    const row = index + 1;
    if (!isPositiveSafeId(record.providerPlayerId)) errors.push("Competition row " + row + " has invalid providerPlayerId.");
    else if (!profileIds.has(record.providerPlayerId)) errors.push("Competition row " + row + " references missing profile " + record.providerPlayerId + ".");
    if (!Number.isInteger(record.seasonYear) || record.seasonYear < 1900) errors.push("Competition row " + row + " has invalid seasonYear.");
    if (!Number.isInteger(record.providerLeagueId) || record.providerLeagueId <= 0) errors.push("Competition row " + row + " has invalid providerLeagueId.");
    if (record.rating !== null && record.rating !== undefined
      && (typeof record.rating !== "number" || !Number.isFinite(record.rating) || record.rating < 0 || record.rating > 10)) {
      errors.push("Competition row " + row + " has invalid rating.");
    }
    if (record.rating === null || record.rating === undefined) missingRatings++;
    if (record.providerTeamId === null || record.providerTeamId === undefined) missingTeamIds++;

    // This mirrors the database's intended natural key where a team ID exists.
    // Null team IDs are reported separately because PostgreSQL UNIQUE permits
    // multiple NULL values and cannot alone prevent duplicate imports.
    const key = competitionRecordKey(record);
    if (recordKeys.has(key)) warnings.push("Repeated staged record identity at competition row " + row + ": " + key);
    recordKeys.add(key);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    source: "local API-Football staging files",
    databaseWritesPerformed: false,
    policyStatus: {
      annualRatingAggregationApproved: false,
      annualRatingsWillBeGenerated: false,
      note: "Do not populate player_season_ratings until the project approves how multiple competition records become one annual rating."
    },
    tablePlan: {
      "public.football_players": {
        source: "players.ndjson",
        rows: profiles.length,
        naturalKey: "provider_player_id",
        columns: [
          "api_provider (default: api-football)", "provider_player_id", "full_name",
          "first_name", "last_name", "age", "date_of_birth", "nationality", "height",
          "weight", "photo_url", "position", "position_detail", "is_active",
          "last_synced_at", "provider_payload (currently not populated by normalizer)"
        ]
      },
      "public.player_competition_stats": {
        source: "competition-records.ndjson",
        rows: records.length,
        naturalKey: "player_id + season_year + provider_league_id + provider_team_id (team ID missing requires special handling)",
        columns: [
          "player_id (resolve from provider_player_id)", "season_year", "provider_league_id",
          "league_name", "provider_team_id", "team_name", "rating", "appearances",
          "minutes_played (source field: minutes)", "goals", "assists",
          "raw_stats (currently not populated by normalizer)", "imported_at", "updated_at"
        ],
        rowsWithMissingTeamId: missingTeamIds,
        rowsWithMissingRating: missingRatings,
        nullTeamIdUpsertRisk: "Existing UNIQUE(player_id, season_year, provider_league_id, provider_team_id) permits multiple rows when provider_team_id is NULL; do not rely on it alone for idempotent imports."
      },
      "public.player_season_ratings": {
        rows: 0,
        status: "blocked_pending_policy",
        reason: "Annual aggregation strategy has not been approved."
      }
    },
    selection: selection ?? { complete: false, note: "No selection report found; run the staging importer first." },
    validation: {
      errors,
      warnings,
      profileCount: profiles.length,
      competitionRecordCount: records.length,
      uniqueProviderPlayerIds: profileIds.size,
      uniqueStagedRecordIdentities: recordKeys.size,
      missingTeamIdRecords: missingTeamIds,
      missingRatingRecords: missingRatings,
      readyForDatabaseWrites: errors.length === 0 && warnings.length === 0 && selection?.complete === true
    }
  };

  await mkdir(OUTPUT, { recursive: true });
  await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
  console.log("=== DraftLedger database import plan (dry run) ===");
  console.log("Player profiles mapped: " + profiles.length + " -> public.football_players");
  console.log("Competition records mapped: " + records.length + " -> public.player_competition_stats");
  console.log("Curated selection: " + (selection ? selection.selectedPlayers + "/" + selection.targetPlayers + " players; complete=" + selection.complete : "missing selection report"));
  console.log("Annual ratings: BLOCKED until aggregation policy is approved");
  console.log("Rows missing team IDs: " + missingTeamIds);
  console.log("Rows missing ratings (kept as null): " + missingRatings);
  console.log("Errors: " + errors.length + "; warnings: " + warnings.length);
  console.log("Report: .cache/player-import/output/database-import-plan.json");
  if (selection?.complete !== true) console.log("Import readiness: BLOCKED until all league quotas are filled.");
  console.log("No Supabase connection or database writes were attempted.");

  for (const warning of warnings.slice(0, 30)) console.warn("WARNING: " + warning);
  for (const error of errors.slice(0, 50)) console.error("ERROR: " + error);
  if (warnings.length > 30) console.warn("... " + (warnings.length - 30) + " more warnings.");
  if (errors.length > 50) console.error("... " + (errors.length - 50) + " more errors.");
  if (errors.length || warnings.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Import planning failed: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
