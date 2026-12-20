import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { competitionRecordKey } from "./lib/competition-record-key.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, ".cache", "player-import", "output");
const BATCH_SIZE = 100;
const APPLY = process.argv.includes("--apply");

async function readNdjson(name) {
  const raw = await readFile(path.join(OUTPUT, name), "utf8");
  return raw.split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
    try { return JSON.parse(line); }
    catch { throw new Error(name + " line " + (i + 1) + " is invalid JSON"); }
  });
}

function chunks(rows, size = BATCH_SIZE) {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error("Missing " + name + " in .env.local");
  return value;
}

async function rest(base, key, table, { method = "GET", query = "", body, prefer } = {}) {
  const response = await fetch(base + "/rest/v1/" + table + query, {
    method,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(table + " returned HTTP " + response.status + ": " + text.slice(0, 1000));
  return text ? JSON.parse(text) : null;
}

function envFileValue(raw, key) {
  const match = raw.match(new RegExp("^\\s*(?:export\\s+)?" + key + "\\s*=\\s*(.*)\\s*$", "m"));
  if (!match) return null;
  return match[1].trim().replace(/^(['"])(.*)\\1$/, "$2");
}

async function loadEnvLocal() {
  const raw = await readFile(path.join(ROOT, ".env.local"), "utf8").catch(() => "");
  for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!process.env[name]) {
      const value = envFileValue(raw, name);
      if (value) process.env[name] = value;
    }
  }
}

async function main() {
  const profiles = await readNdjson("players.ndjson");
  const records = await readNdjson("competition-records.ndjson");
  const selection = JSON.parse(await readFile(path.join(OUTPUT, "selection-report.json"), "utf8"));
  if (!selection || !Array.isArray(selection.quotas) || profiles.length !== selection.selectedPlayers) {
    throw new Error("Selection report does not match staged player file.");
  }
  if (!profiles.length) throw new Error("No staged players found.");
  const ids = new Set(profiles.map((p) => p.providerPlayerId));
  const recordKeys = new Set();
  const dedupedRecords = [];
  for (const record of records) {
    if (!ids.has(record.providerPlayerId)) throw new Error("Competition record references unstaged player " + record.providerPlayerId);
    const k = competitionRecordKey(record);
    if (!recordKeys.has(k)) { recordKeys.add(k); dedupedRecords.push(record); }
  }
  const missingTeamIds = dedupedRecords.filter((r) => r.providerTeamId === null || r.providerTeamId === undefined).length;
  if (missingTeamIds) {
    throw new Error("Safe import halted: " + missingTeamIds + " competition records have no providerTeamId. The current database unique key cannot guarantee idempotency for NULL team IDs. Resolve these records or implement a fingerprint-based database constraint before importing.");
  }

  // Populate current catalogue metadata from each player's most recent eligible
  // competition record. Records are staged for seasons 2022–2024; this is the
  // most recent league/team represented in the imported dataset, not a claim
  // that the player still plays there today.
  const latestRecordByPlayer = new Map();
  for (const record of dedupedRecords) {
    const previous = latestRecordByPlayer.get(record.providerPlayerId);
    if (!previous || Number(record.seasonYear) > Number(previous.seasonYear)
      || (Number(record.seasonYear) === Number(previous.seasonYear)
        && Number(record.leagueStrength ?? 0) > Number(previous.leagueStrength ?? 0))) {
      latestRecordByPlayer.set(record.providerPlayerId, record);
    }
  }

  const profileRows = profiles.map((p) => {
    const latest = latestRecordByPlayer.get(p.providerPlayerId);
    return ({
    api_provider: "api-football",
    provider_player_id: p.providerPlayerId,
    full_name: p.fullName,
    first_name: p.firstName ?? null,
    last_name: p.lastName ?? null,
    age: Number.isInteger(p.age) && p.age >= 14 && p.age <= 60 ? p.age : null,
    date_of_birth: p.dateOfBirth ?? null,
    nationality: p.nationality ?? null,
    height: p.height ?? null,
    weight: p.weight ?? null,
    photo_url: p.photoUrl ?? null,
    position: p.position ?? null,
    position_detail: p.positionDetail ?? null,
    current_team_provider_id: latest?.providerTeamId ?? null,
    current_team_name: latest?.teamName ?? null,
    current_league_provider_id: latest?.providerLeagueId ?? null,
    current_league_name: latest?.leagueName ?? null,
    current_league_strength: latest?.leagueStrength ?? null,
    is_active: true,
    last_synced_at: new Date().toISOString(),
  });
  });
  if (profileRows.some((p) => !p.full_name || !p.provider_player_id)) {
    throw new Error("One or more player profiles lack required identity fields.");
  }

  const summary = {
    mode: APPLY ? "APPLY" : "DRY RUN",
    profiles: profileRows.length,
    competitionRecords: dedupedRecords.length,
    duplicateStagedRecordsSkipped: records.length - dedupedRecords.length,
    missingTeamIdRecords: missingTeamIds,
    annualRatings: "not imported (aggregation policy remains unapproved)",
    databaseWritesPerformed: false,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!APPLY) {
    console.log("Dry run only. Review the counts, then rerun with --apply to write to Supabase.");
    return;
  }

  await loadEnvLocal();
  const base = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
  const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!/^https:\/\//.test(base)) throw new Error("SUPABASE_URL must be an HTTPS project URL.");
  if (key.startsWith("sb_publishable_")) {
    throw new Error("Use a server-side Supabase secret/service-role key, never a publishable key.");
  }
  if (key.startsWith("eyJ")) {
    let role = null;
    try {
      const payload = key.split(".")[1];
      role = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role ?? null;
    } catch {
      throw new Error("Could not validate the role claim in the supplied JWT key.");
    }
    if (role !== "service_role") {
      throw new Error("The supplied JWT is not a service_role key. Use a server-side service-role/secret key.");
    }
  }

  // Upsert profiles first, keyed by the provider's stable player ID.
  for (const batch of chunks(profileRows)) {
    await rest(base, key, "football_players", {
      method: "POST",
      query: "?on_conflict=provider_player_id",
      body: batch,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  }

  // Resolve internal UUIDs in bounded requests after the profile upsert.
  const idMap = new Map();
  const providerIds = profileRows.map((p) => p.provider_player_id);
  for (const batch of chunks(providerIds, 100)) {
    const filter = batch.join(",");
    const found = await rest(base, key, "football_players", {
      query: "?select=id,provider_player_id&provider_player_id=in.(" + encodeURIComponent(filter) + ")",
    });
    for (const row of found) idMap.set(Number(row.provider_player_id), row.id);
  }
  if (idMap.size !== profileRows.length) {
    throw new Error("Could not resolve all player UUIDs after profile upsert; stopping before competition records.");
  }

  const competitionRows = dedupedRecords.map((r) => ({
    player_id: idMap.get(r.providerPlayerId),
    season_year: r.seasonYear,
    provider_league_id: r.providerLeagueId,
    league_name: r.leagueName,
    provider_team_id: r.providerTeamId,
    team_name: r.teamName ?? null,
    rating: r.rating ?? null,
    appearances: r.appearances ?? null,
    minutes_played: r.minutes ?? null,
    goals: r.goals ?? null,
    assists: r.assists ?? null,
    raw_stats: {},
    updated_at: new Date().toISOString(),
  }));
  for (const batch of chunks(competitionRows)) {
    await rest(base, key, "player_competition_stats", {
      method: "POST",
      query: "?on_conflict=player_id,season_year,provider_league_id,provider_team_id",
      body: batch,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  }

  // Keep verification filters small; large IN(...) URLs can exceed gateway limits.
  let verifiedPlayersFound = 0;
  for (const batch of chunks(providerIds, 50)) {
    const found = await rest(base, key, "football_players", {
      query: "?select=id,provider_player_id&provider_player_id=in.(" + encodeURIComponent(batch.join(",")) + ")&limit=100",
    });
    verifiedPlayersFound += found.length;
  }
  let verifiedCompetitionRecordsForImportedPlayers = 0;
  const internalIds = [...idMap.values()];
  for (const batch of chunks(internalIds, 50)) {
    const found = await rest(base, key, "player_competition_stats", {
      query: "?select=id&player_id=in.(" + encodeURIComponent(batch.join(",")) + ")&limit=1000",
    });
    verifiedCompetitionRecordsForImportedPlayers += found.length;
  }
  console.log(JSON.stringify({
    mode: "APPLIED",
    expectedPlayers: profileRows.length,
    verifiedPlayersFound,
    expectedUniqueCompetitionRecords: competitionRows.length,
    verifiedCompetitionRecordsForImportedPlayers,
    annualRatingsImported: 0,
    note: "Competition count can include pre-existing records for these players; review before treating it as an exact inserted-row count.",
  }, null, 2));
  if (verifiedPlayersFound !== profileRows.length) throw new Error("Post-import player count verification failed.");
}

main().catch((error) => {
  console.error("Player catalogue database import failed: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
