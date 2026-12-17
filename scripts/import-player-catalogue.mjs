import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePlayerItem, TARGET_LEAGUES } from "./lib/player-normalizer.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env.local");
const CACHE_ROOT = path.join(ROOT, ".cache", "player-import");
const OUTPUT_ROOT = path.join(ROOT, ".cache", "player-import", "output");
const SEASONS = [2022, 2023, 2024];
const REQUEST_GAP_MS = 6500;
const MAX_RETRIES = 4;
const MAX_REQUESTS = readPositiveIntArg("--max-requests");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readPositiveIntArg(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(flag + " requires a positive integer.");
  }
  return value;
}

async function readApiKey() {
  const env = await readFile(ENV_PATH, "utf8").catch(() => "");
  const match = env.match(/^\s*API_FOOTBALL_KEY\s*=\s*(.*?)\s*$/m);
  const key = match?.[1]?.replace(/^[\"']|[\"']$/g, "");
  if (!key || key === "your_actual_api_key_here") {
    throw new Error("API_FOOTBALL_KEY is missing from .env.local.");
  }
  return key;
}

function pagePath(leagueId, season, page) {
  return path.join(CACHE_ROOT, String(leagueId), String(season), "page-" + page + ".json");
}

async function readPage(leagueId, season, page) {
  try {
    return JSON.parse(await readFile(pagePath(leagueId, season, page), "utf8"));
  } catch { return null; }
}

async function savePage(leagueId, season, page, data) {
  const target = pagePath(leagueId, season, page);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(data));
}

async function fetchPage(apiKey, leagueId, season, page) {
  const url = new URL("https://v3.football.api-sports.io/players");
  url.searchParams.set("league", String(leagueId));
  url.searchParams.set("season", String(season));
  url.searchParams.set("page", String(page));

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        headers: { "x-apisports-key": apiKey },
        signal: AbortSignal.timeout(25000),
      });
    } catch (error) {
      if (attempt === MAX_RETRIES) throw error;
      const delay = Math.min(10000 * (2 ** attempt), 60000);
      console.warn("Network error; retrying in " + Math.ceil(delay / 1000) + "s.");
      await sleep(delay);
      continue;
    }

    let data;
    try { data = JSON.parse(await response.text()); }
    catch { throw new Error("HTTP " + response.status + ": API returned non-JSON response."); }

    // API-Football error payloads can vary in shape (object, array, or string).
    // Normalize them before checking rate limits or reporting an API failure.
    const errors = data.errors ?? {};
    const errorMessages = Array.isArray(errors)
      ? errors.map((value) => String(value))
      : typeof errors === "string"
        ? [errors]
        : errors && typeof errors === "object"
          ? Object.entries(errors).map(([key, value]) => key + ": " + String(value))
          : errors ? [String(errors)] : [];
    const rateLimited = response.status === 429
      || errorMessages.some((value) => value.toLowerCase().includes("too many requests"));
    if (rateLimited) {
      if (attempt === MAX_RETRIES) throw new Error("Rate limit persisted after retries: " + errorMessages.join("; "));
      const retryAfter = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(15000 * (2 ** attempt), 120000);
      console.warn("Rate limited; waiting " + Math.ceil(delay / 1000) + "s.");
      await sleep(delay);
      continue;
    }
    if (!response.ok || errorMessages.length) {
      throw new Error("HTTP " + response.status + ": " + (errorMessages.join("; ") || "request failed"));
    }
    if (!Array.isArray(data.response) || !data.paging) {
      throw new Error("Unexpected API response shape for league " + leagueId + ", season " + season + ", page " + page + ".");
    }
    return data;
  }
  throw new Error("Request failed after retries.");
}

async function rebuildNormalizedOutputs() {
  const profiles = new Map();
  const records = new Map();
  let cachedPages = 0;

  for (const [leagueId] of TARGET_LEAGUES) {
    for (const season of SEASONS) {
      const firstPage = await readPage(leagueId, season, 1);
      if (!firstPage) continue;
      const totalPages = Number(firstPage.paging?.total || 1);
      for (let page = 1; page <= totalPages; page++) {
        const data = await readPage(leagueId, season, page);
        if (!data) break;
        cachedPages++;
        for (const item of data.response || []) {
          const normalized = normalizePlayerItem(item, season);
          if (!normalized.ok) continue;
          const id = normalized.player.providerPlayerId;
          if (!profiles.has(id)) {
            profiles.set(id, normalized.player);
          } else {
            // Prefer later non-null profile fields when an earlier competition record lacks them.
            const existing = profiles.get(id);
            for (const [field, value] of Object.entries(normalized.player)) {
              if ((existing[field] === null || existing[field] === undefined || existing[field] === "")
                && value !== null && value !== undefined && value !== "") existing[field] = value;
            }
          }
          for (const record of normalized.seasonRecords) {
            // A missing team ID is not a safe deduplication key; preserve the record
            // using its other available identifiers instead of silently overwriting it.
            const key = record.providerTeamId !== null
              ? [record.providerPlayerId, record.seasonYear, record.providerLeagueId, record.providerTeamId].join(":")
              : [record.providerPlayerId, record.seasonYear, record.providerLeagueId, "no-team", record.teamName ?? "no-name", record.rating ?? "no-rating", record.positionDetail ?? "no-position"].join(":");
            records.set(key, record);
          }
        }
      }
    }
  }

  await mkdir(OUTPUT_ROOT, { recursive: true });
  const profileRows = [...profiles.values()].sort((a, b) => a.providerPlayerId - b.providerPlayerId);
  const recordRows = [...records.values()].sort((a, b) =>
    a.providerPlayerId - b.providerPlayerId
    || a.seasonYear - b.seasonYear
    || a.providerLeagueId - b.providerLeagueId
    || (a.providerTeamId ?? 0) - (b.providerTeamId ?? 0));
  await writeFile(path.join(OUTPUT_ROOT, "players.ndjson"), profileRows.map((row) => JSON.stringify(row)).join("\n") + (profileRows.length ? "\n" : ""));
  await writeFile(path.join(OUTPUT_ROOT, "competition-records.ndjson"), recordRows.map((row) => JSON.stringify(row)).join("\n") + (recordRows.length ? "\n" : ""));
  console.log("Rebuilt normalized local files from " + cachedPages + " cached pages.");
  console.log("Unique player profiles: " + profileRows.length);
  console.log("Unique competition records: " + recordRows.length);
  console.log("Output: .cache/player-import/output/");
}

async function main() {
  const apiKey = await readApiKey();
  let requestsThisRun = 0;
  let failed = 0;
  let stoppedAtLimit = false;

  console.log("Resumable API-Football catalogue import (local staging only; no Supabase writes).");
  console.log("Selected leagues: " + TARGET_LEAGUES.size + "; seasons: " + SEASONS.join(", "));
  if (MAX_REQUESTS) console.log("Maximum new requests this run: " + MAX_REQUESTS);

  outer: for (const [leagueId, league] of TARGET_LEAGUES) {
    for (const season of SEASONS) {
      const firstCached = await readPage(leagueId, season, 1);
      const knownTotal = firstCached ? Number(firstCached.paging?.total || 1) : null;
      const lastPage = knownTotal ?? Infinity;
      for (let page = 1; page <= lastPage; page++) {
        if (await readPage(leagueId, season, page)) continue;
        if (MAX_REQUESTS !== null && requestsThisRun >= MAX_REQUESTS) {
          stoppedAtLimit = true;
          break outer;
        }
        try {
          const data = await fetchPage(apiKey, leagueId, season, page);
          await savePage(leagueId, season, page, data);
          requestsThisRun++;
          const total = Number(data.paging?.total || 1);
          console.log(league.name + " " + season + " page " + page + "/" + total + " cached (" + (data.response || []).length + " player entries).");
          if (page >= total) break;
        } catch (error) {
          failed++;
          console.error(league.name + " " + season + " page " + page + " failed: " + (error instanceof Error ? error.message : String(error)));
          break;
        }
        await sleep(REQUEST_GAP_MS);
      }
    }
  }

  await rebuildNormalizedOutputs();
  console.log("New API requests this run: " + requestsThisRun);
  if (stoppedAtLimit) console.log("Stopped at --max-requests; rerun the same command to resume.");
  if (failed) {
    console.error("Some pages failed. Rerun to retry missing pages.");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Import failed: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
