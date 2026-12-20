import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateSeasonRating } from "./lib/season-rating-aggregation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");
const PAGE_SIZE = 1000;
const WRITE_BATCH_SIZE = 100;
const SOURCE = "api_football_minutes_weighted_v1";

function envFileValue(raw, key) {
  for (let line of raw.split("\n")) {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    line = line.trim();
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const equals = line.indexOf("=");
    if (equals < 0 || line.slice(0, equals).trim() !== key) continue;
    let value = line.slice(equals + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    return value || null;
  }
  return null;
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

function requiredEnv(name) {
  if (!process.env[name]) throw new Error("Missing " + name + " in .env.local");
  return process.env[name];
}

async function request(base, key, table, { query = "", method = "GET", body, range } = {}) {
  const response = await fetch(base + "/rest/v1/" + table + query, {
    method,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      ...(range ? { Range: range } : {}),
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(table + " returned HTTP " + response.status + ": " + text.slice(0, 1000));
  return text ? JSON.parse(text) : null;
}

function chunks(rows, size) {
  const result = [];
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size));
  return result;
}

async function main() {
  await loadEnvLocal();
  let base = requiredEnv("SUPABASE_URL");
  while (base.endsWith("/")) base = base.slice(0, -1);
  const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!base.startsWith("https://")) throw new Error("SUPABASE_URL must be an HTTPS project URL.");
  if (key.startsWith("sb_publishable_")) throw new Error("A publishable key cannot read/write this import; use a server-side service-role/secret key.");
  if (key.startsWith("eyJ")) {
    let role = null;
    try { role = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role ?? null; }
    catch { throw new Error("Could not validate role claim in supplied JWT key."); }
    if (role !== "service_role") throw new Error("The supplied JWT is not a service_role key.");
  }

  const records = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await request(base, key, "player_competition_stats", {
      query: "?select=player_id,season_year,rating,appearances,minutes_played&order=season_year.asc,player_id.asc",
      range: offset + "-" + (offset + PAGE_SIZE - 1),
    });
    records.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  const grouped = new Map();
  for (const row of records) {
    const compoundKey = row.player_id + ":" + row.season_year;
    if (!grouped.has(compoundKey)) grouped.set(compoundKey, []);
    grouped.get(compoundKey).push(row);
  }

  const now = new Date().toISOString();
  const ratings = [];
  const coverage = new Map();
  let arithmeticFallbacks = 0;
  let skippedNoRating = 0;

  for (const [compoundKey, rows] of grouped) {
    const validRatings = rows.filter((row) => row.rating !== null && row.rating !== undefined
      && row.rating !== "" && Number.isFinite(Number(row.rating))
      && Number(row.rating) >= 0 && Number(row.rating) <= 10);
    if (!validRatings.length) {
      skippedNoRating++;
      continue;
    }
    const hasPositiveMinutes = validRatings.some((row) => Number.isFinite(Number(row.minutes_played)) && Number(row.minutes_played) > 0);
    if (!hasPositiveMinutes) arithmeticFallbacks++;

    const seasonRating = aggregateSeasonRating(validRatings.map((row) => ({
      rating: row.rating,
      minutes: row.minutes_played,
    })), "minutes_weighted");
    if (seasonRating === null) {
      skippedNoRating++;
      continue;
    }

    const [playerId, yearText] = compoundKey.split(":");
    const seasonYear = Number(yearText);
    ratings.push({
      player_id: playerId,
      season_year: seasonYear,
      season_rating: Number(seasonRating.toFixed(2)),
      appearances: rows.reduce((sum, row) => sum + (Number.isFinite(Number(row.appearances)) && Number(row.appearances) > 0 ? Number(row.appearances) : 0), 0) || null,
      source: SOURCE,
      source_updated_at: now,
      updated_at: now,
    });
    coverage.set(seasonYear, (coverage.get(seasonYear) ?? 0) + 1);
  }

  console.log(JSON.stringify({
    mode: APPLY ? "APPLY" : "DRY RUN",
    sourceRowsRead: records.length,
    playerSeasonGroups: grouped.size,
    ratingsToUpsert: ratings.length,
    skippedGroupsWithoutValidRating: skippedNoRating,
    arithmeticFallbackGroups: arithmeticFallbacks,
    ratingGroupsBySeason: Object.fromEntries([...coverage.entries()].sort(([a], [b]) => a - b)),
    sample: ratings.slice(0, 8),
    databaseWritesPerformed: false,
    policy: "Minutes-weighted mean across imported competition records; ignores missing/invalid ratings; if no rated record has positive minutes, uses the arithmetic mean. This is a derived rating, not an official API-Football season rating.",
  }, null, 2));
  if (!APPLY) {
    console.log("Dry run only. Review the sample and counts; rerun with --apply to upsert player_season_ratings.");
    return;
  }

  for (const batch of chunks(ratings, WRITE_BATCH_SIZE)) {
    await request(base, key, "player_season_ratings?on_conflict=player_id,season_year", {
      method: "POST",
      body: batch,
    });
  }

  let verifiedCount = 0;
  for (const batch of chunks(ratings.map((row) => row.player_id + ":" + row.season_year), 50)) {
    const orFilter = batch.map((compoundKey) => {
      const [playerId, year] = compoundKey.split(":");
      return "and(player_id.eq." + playerId + ",season_year.eq." + year + ")";
    }).join(",");
    const found = await request(base, key, "player_season_ratings", {
      query: "?select=player_id,season_year,season_rating&or=(" + encodeURIComponent(orFilter) + ")",
    });
    verifiedCount += found.length;
  }

  console.log(JSON.stringify({
    mode: "APPLIED",
    expectedRatingRows: ratings.length,
    verifiedRatingRows: verifiedCount,
    rowsBySeason: Object.fromEntries([...coverage.entries()].sort(([a], [b]) => a - b)),
  }, null, 2));
  if (verifiedCount !== ratings.length) throw new Error("Post-write verification count did not match expected player-season ratings.");
}

main().catch((error) => {
  console.error("Season rating aggregation failed: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
