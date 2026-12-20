import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePlayerItem, TARGET_LEAGUES } from "./lib/player-normalizer.mjs";
import { competitionRecordKey } from "./lib/competition-record-key.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env.local");
const CACHE_ROOT = path.join(ROOT, ".cache", "player-import");
const OUTPUT_ROOT = path.join(ROOT, ".cache", "player-import", "output");
const SEASONS = [2022, 2023, 2024];
const REQUEST_GAP_MS = 6500;
const MAX_RETRIES = 4;
const MAX_REQUESTS = readPositiveIntArg("--max-requests");
const SMALL_POOLS_FIRST = process.argv.includes("--small-pools-first");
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
  const profiles = new Map(), records = new Map();
  let cachedPages = 0;
  for (const [leagueId] of TARGET_LEAGUES) for (const season of SEASONS) {
    const first = await readPage(leagueId, season, 1);
    if (!first) continue;
    for (let page = 1; page <= Number(first.paging?.total || 1); page++) {
      const data = await readPage(leagueId, season, page);
      if (!data) break;
      cachedPages++;
      for (const item of data.response || []) {
        const n = normalizePlayerItem(item, season);
        if (!n.ok) continue;
        const id = n.player.providerPlayerId;
        if (!profiles.has(id)) profiles.set(id, n.player);
        else for (const [field, value] of Object.entries(n.player)) {
          const old = profiles.get(id)[field];
          if ((old === null || old === undefined || old === "") && value !== null && value !== undefined && value !== "") profiles.get(id)[field] = value;
        }
        for (const record of n.seasonRecords) records.set(competitionRecordKey(record), record);
      }
    }
  }
  const allProfiles = [...profiles.values()].sort((a,b)=>a.providerPlayerId-b.providerPlayerId);
  const allRecords = [...records.values()].sort((a,b)=>a.providerPlayerId-b.providerPlayerId||a.seasonYear-b.seasonYear||a.providerLeagueId-b.providerLeagueId||(a.providerTeamId??0)-(b.providerTeamId??0));
  await mkdir(OUTPUT_ROOT,{recursive:true});
  const writeRows = (name, rows) => writeFile(path.join(OUTPUT_ROOT,name),rows.map(x=>JSON.stringify(x)).join("\n")+(rows.length?"\n":""));
  await writeRows("all-players.ndjson",allProfiles);
  await writeRows("all-competition-records.ndjson",allRecords);
  const {selectCuratedCatalogue}=await import("./lib/catalogue-selection.mjs");
  const selected=selectCuratedCatalogue(allProfiles,allRecords,TARGET_LEAGUES);
  const ids=new Set(selected.players.map(p=>p.providerPlayerId));
  const selectedRecords=allRecords.filter(r=>ids.has(r.providerPlayerId));
  await writeRows("players.ndjson",selected.players);
  await writeRows("competition-records.ndjson",selectedRecords);
  const report={targetPlayers:1000,selectedPlayers:selected.players.length,candidatePlayers:allProfiles.length,selectedCompetitionRecords:selectedRecords.length,ranking:"descending simple mean of available annual rating means within the player's most-recent league; missing ratings rank last",assignment:"each unique player assigned once to most-recent league; ties use league strength then league ID",quotas:selected.quotas,complete:selected.players.length===1000&&selected.quotas.every(q=>q.selected===q.target),note:"Selection is only as comprehensive as cached candidate pages; it cannot guarantee league-wide top-rated players until enough/all relevant pages have been collected."};
  await writeFile(path.join(OUTPUT_ROOT,"selection-report.json"),JSON.stringify(report,null,2)+"\n");
  console.log("Rebuilt normalized local files from "+cachedPages+" cached pages.");
  console.log("Candidate profiles: "+allProfiles.length+"; candidate competition records: "+allRecords.length);
  console.log("Curated players: "+selected.players.length+"/1000");
  for(const q of selected.quotas) console.log(q.league+": "+q.selected+"/"+q.target+" (candidates "+q.candidates+")");
  console.log("Output: .cache/player-import/output/ (all-* files are candidates; regular files are selected catalogue)");
}
async function main() {
  const apiKey = await readApiKey();
  let requestsThisRun = 0;
  let failed = 0;
  let stoppedAtLimit = false;

  console.log("Resumable API-Football catalogue import (local staging only; no Supabase writes).");
  console.log("Selected leagues: " + TARGET_LEAGUES.size + "; seasons: " + SEASONS.join(", "));
  if (MAX_REQUESTS) console.log("Maximum new requests this run: " + MAX_REQUESTS);

  const leagueEntries = [...TARGET_LEAGUES.entries()];
  // In priority mode, process each league group completely before moving to
  // the next group. This prevents page-major interleaving from touching the
  // big five before the underfilled secondary leagues have been exhausted.
  const smallLeagueIds = [144, 94, 128, 40];
  const majorLeagueIds = [39, 78, 140, 135, 61];
  const leagueById = new Map(leagueEntries);
  const orderedIds = SMALL_POOLS_FIRST
    ? [...smallLeagueIds, ...majorLeagueIds, 71]
    : leagueEntries.map(([leagueId]) => leagueId);
  const orderedEntries = orderedIds
    .filter((leagueId) => leagueById.has(leagueId))
    .map((leagueId) => [leagueId, leagueById.get(leagueId)]);
  const groups = SMALL_POOLS_FIRST
    ? [orderedEntries.slice(0, smallLeagueIds.length), orderedEntries.slice(smallLeagueIds.length, smallLeagueIds.length + majorLeagueIds.length), orderedEntries.slice(smallLeagueIds.length + majorLeagueIds.length)]
    : [orderedEntries];
  if (SMALL_POOLS_FIRST) {
    console.log("Priority mode: exhaust Belgium, Portugal, Argentina and Championship first; then the big five; Brazil last.");
  }

  outer: for (const group of groups) {
    const combinations = group.flatMap(([leagueId, league]) =>
      SEASONS.map((season) => ({ leagueId, league, season }))
    );
    for (let page = 1; page <= 100; page++) {
      let anyPageCouldExist = false;
      for (const combo of combinations) {
        const first = await readPage(combo.leagueId, combo.season, 1);
        if (page > 1 && !first) continue;
        const total = first ? Number(first.paging?.total || 1) : null;
        if (total !== null && page > total) continue;
        anyPageCouldExist = true;
        if (await readPage(combo.leagueId, combo.season, page)) continue;
        if (MAX_REQUESTS !== null && requestsThisRun >= MAX_REQUESTS) {
          stoppedAtLimit = true;
          break outer;
        }
        try {
          const data = await fetchPage(apiKey, combo.leagueId, combo.season, page);
          await savePage(combo.leagueId, combo.season, page, data);
          requestsThisRun++;
          console.log(combo.league.name + " " + combo.season + " page " + page + "/" + Number(data.paging?.total || 1) + " cached (" + (data.response || []).length + " player entries).");
        } catch (error) {
          failed++;
          console.error(combo.league.name + " " + combo.season + " page " + page + " failed: " + (error instanceof Error ? error.message : String(error)));
        }
        await sleep(REQUEST_GAP_MS);
      }
      if (!anyPageCouldExist) break;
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
