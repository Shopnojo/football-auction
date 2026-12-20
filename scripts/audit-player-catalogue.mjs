import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TARGET_LEAGUES } from "./lib/player-normalizer.mjs";
import { competitionRecordKey } from "./lib/competition-record-key.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, ".cache", "player-import", "output");

async function readNdjson(filename) {
  const content = await readFile(path.join(OUTPUT, filename), "utf8");
  return content.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(filename + " line " + (index + 1) + " is invalid JSON."); }
  });
}

function report(label, value) {
  console.log(label + ": " + value);
}

async function main() {
  const profiles = await readNdjson("players.ndjson");
  const records = await readNdjson("competition-records.ndjson");
  let selection = null;
  try { selection = JSON.parse(await readFile(path.join(OUTPUT, "selection-report.json"), "utf8")); } catch { /* importer has not produced a report yet */ }
  const errors = [];
  const warnings = [];
  const profileIds = new Set();

  for (const [index, profile] of profiles.entries()) {
    if (!Number.isSafeInteger(profile.providerPlayerId) || profile.providerPlayerId <= 0) {
      errors.push("Profile row " + (index + 1) + " has an invalid providerPlayerId.");
    }
    if (profileIds.has(profile.providerPlayerId)) {
      errors.push("Duplicate profile ID " + profile.providerPlayerId + ".");
    }
    profileIds.add(profile.providerPlayerId);
    if (!profile.fullName) warnings.push("Profile " + profile.providerPlayerId + " has no full name.");
  }

  const recordKeys = new Set();
  const coverage = new Map();
  let nullRatings = 0;
  for (const [index, record] of records.entries()) {
    const row = index + 1;
    if (!profileIds.has(record.providerPlayerId)) {
      errors.push("Competition row " + row + " references missing profile " + record.providerPlayerId + ".");
    }
    if (!TARGET_LEAGUES.has(record.providerLeagueId)) {
      errors.push("Competition row " + row + " uses unselected league " + record.providerLeagueId + ".");
    }
    if (![2022, 2023, 2024].includes(record.seasonYear)) {
      errors.push("Competition row " + row + " uses unexpected season " + record.seasonYear + ".");
    }
    if (record.rating === null || record.rating === undefined) nullRatings++;
    else if (typeof record.rating !== "number" || !Number.isFinite(record.rating) || record.rating < 0 || record.rating > 10) {
      errors.push("Competition row " + row + " has an invalid rating.");
    }
    for (const field of ["appearances", "minutes", "goals", "assists"]) {
      if (record[field] !== null && record[field] !== undefined
        && (typeof record[field] !== "number" || !Number.isFinite(record[field]) || record[field] < 0)) {
        errors.push("Competition row " + row + " has invalid " + field + ".");
      }
    }
    // Match the importer's deduplication key. Missing team IDs need other
    // available identifiers, otherwise distinct rows can be falsely flagged
    // merely because PostgreSQL/API data omitted the team ID.
    const key = competitionRecordKey(record);
    if (recordKeys.has(key)) {
      warnings.push("Potential duplicate competition key " + key + " (team ID may be missing or upstream rows may differ).");
    }
    recordKeys.add(key);
    const coverageKey = record.providerLeagueId + ":" + record.seasonYear;
    coverage.set(coverageKey, (coverage.get(coverageKey) || 0) + 1);
  }

  const missingCoverage = [];
  for (const [leagueId, league] of TARGET_LEAGUES) {
    for (const season of [2022, 2023, 2024]) {
      const count = coverage.get(leagueId + ":" + season) || 0;
      if (count === 0) missingCoverage.push(league.name + " " + season);
    }
  }

  console.log("=== DraftLedger staged-data audit ===");
  report("Unique player profiles", profiles.length);
  report("Competition records", records.length);
  report("Records with missing ratings", nullRatings);
  report("League-season combinations with records", coverage.size + "/30");
  if (selection) { report("Curated target", selection.targetPlayers); report("Curated selected", selection.selectedPlayers); report("Selection complete", selection.complete); for (const q of selection.quotas) report("Quota " + q.league, q.selected + "/" + q.target + " (candidates " + q.candidates + ")"); }
  report("Errors", errors.length);
  report("Warnings", warnings.length);
  if (missingCoverage.length) console.log("No selected records for (informational during curation): " + missingCoverage.join(", "));
  for (const warning of warnings.slice(0, 30)) console.warn("WARNING: " + warning);
  for (const error of errors.slice(0, 50)) console.error("ERROR: " + error);
  if (warnings.length > 30) console.warn("... " + (warnings.length - 30) + " more warnings.");
  if (errors.length > 50) console.error("... " + (errors.length - 50) + " more errors.");
  if (errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Audit failed: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
