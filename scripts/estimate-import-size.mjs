import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const envPath = new URL("../.env.local", import.meta.url);
const cachePath = new URL("../.cache/import-estimate.json", import.meta.url);
const envContent = await readFile(envPath, "utf8").catch(() => "");
const match = envContent.match(/^\s*API_FOOTBALL_KEY\s*=\s*(.*?)\s*$/m);
const apiKey = match?.[1]?.replace(/^["\']|["\']$/g, "");
if (!apiKey || apiKey === "your_actual_api_key_here") {
  console.error("API_FOOTBALL_KEY is missing from .env.local.");
  process.exit(1);
}

const leagues = [
  { id: 39, name: "Premier League" }, { id: 78, name: "Bundesliga" },
  { id: 140, name: "LaLiga" }, { id: 135, name: "Serie A" },
  { id: 61, name: "Ligue 1" }, { id: 71, name: "Brazilian Serie A" },
  { id: 144, name: "Belgian Pro League" }, { id: 94, name: "Liga Portugal" },
  { id: 128, name: "Argentine Primera Division" }, { id: 40, name: "EFL Championship" },
];
const seasons = [2022, 2023, 2024];
const REQUEST_GAP_MS = 6500;
const MAX_RETRIES = 4;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readCache() {
  try {
    const data = JSON.parse(await readFile(cachePath, "utf8"));
    return Array.isArray(data.rows) ? data.rows : [];
  } catch { return []; }
}
async function saveCache(rows) {
  await mkdir(dirname(fileURLToPath(cachePath)), { recursive: true });
  await writeFile(fileURLToPath(cachePath), JSON.stringify({ updatedAt: new Date().toISOString(), rows }, null, 2));
}

function combinationKey(row) { return String(row.leagueId) + ":" + String(row.season); }
function orderedRows(rowsByKey) {
  return leagues.flatMap((league) => seasons
    .map((season) => rowsByKey.get(league.id + ":" + season))
    .filter(Boolean));
}

async function getPagination(leagueId, season) {
  const url = new URL("https://v3.football.api-sports.io/players");
  url.searchParams.set("league", String(leagueId));
  url.searchParams.set("season", String(season));
  url.searchParams.set("page", "1");
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response;
    try {
      response = await fetch(url, { headers: { "x-apisports-key": apiKey }, signal: AbortSignal.timeout(20000) });
    } catch (error) {
      if (attempt === MAX_RETRIES) throw error;
      const delay = Math.min(10000 * (2 ** attempt), 60000);
      console.warn("Network error; retrying in " + Math.ceil(delay / 1000) + "s.");
      await sleep(delay); continue;
    }
    let data;
    try { data = JSON.parse(await response.text()); }
    catch { throw new Error("HTTP " + response.status + ": API returned non-JSON response."); }
    const errors = data.errors || {};
    const rateLimited = response.status === 429 || Object.values(errors).some((v) => String(v).toLowerCase().includes("too many requests"));
    if (rateLimited) {
      if (attempt === MAX_RETRIES) throw new Error("Rate limit persisted after retries: " + JSON.stringify(errors));
      const retryAfter = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(15000 * (2 ** attempt), 120000);
      console.warn("Rate limited; waiting " + Math.ceil(delay / 1000) + "s before retry " + (attempt + 1) + "/" + MAX_RETRIES + ".");
      await sleep(delay); continue;
    }
    if (!response.ok || Object.keys(errors).length) throw new Error("HTTP " + response.status + ": " + JSON.stringify(errors));
    return { resultsOnFirstPage: (data.response || []).length, totalPages: Number(data.paging?.total || 0), reportedResults: Number(data.results || 0) };
  }
  throw new Error("Request failed after retries.");
}

async function main() {
  const cachedRows = await readCache();
  // Preserve successful checkpoints from every combination, even if a rerun is interrupted.
  const rowsByKey = new Map(cachedRows.map((row) => [combinationKey(row), row]));
  console.log("Estimating player-data import size. Successful combinations are cached; failed checks are retried.");
  for (const league of leagues) {
    for (const season of seasons) {
      const key = league.id + ":" + season;
      const cached = rowsByKey.get(key);
      if (cached?.status === "OK") { console.log(league.name + " " + season + ": cached (" + cached.totalPages + " pages)"); continue; }
      try {
        const result = await getPagination(league.id, season);
        const row = { leagueId: league.id, league: league.name, season, ...result, status: "OK" };
        rowsByKey.set(key, row);
        console.log(league.name + " " + season + ": " + result.totalPages + " pages; " + result.resultsOnFirstPage + " records on page 1.");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        rowsByKey.set(key, { leagueId: league.id, league: league.name, season, status: "FAILED", error: message });
        console.error(league.name + " " + season + ": FAILED — " + message);
      }
      await saveCache(orderedRows(rowsByKey));
      if (league.id !== leagues.at(-1).id || season !== seasons.at(-1)) await sleep(REQUEST_GAP_MS);
    }
  }
  const rows = orderedRows(rowsByKey);
  await saveCache(rows);
  const good = rows.filter((r) => r.status === "OK");
  const failed = rows.filter((r) => r.status !== "OK").length;
  const pages = good.reduce((sum, r) => sum + r.totalPages, 0);
  const firstPage = good.reduce((sum, r) => sum + r.resultsOnFirstPage, 0);
  console.log("\n========== ESTIMATE ==========");
  console.log("Combinations checked: " + rows.length);
  console.log("Successful checks: " + good.length);
  console.log("Failed checks: " + failed);
  console.log("Pages across successful combinations: " + pages);
  console.log("Records on first pages combined (not unique players): " + firstPage);
  console.log("Estimated requests for all pages in successful combinations: " + pages);
  console.log("Theoretical minimum at 100 requests/day: " + Math.ceil(pages / 100) + " days, excluding retries and other API use.");
  console.log("Progress saved to .cache/import-estimate.json. Successful combinations will not be requested again.");
  if (failed) { console.error("Some combinations failed; rerun later to retry only failed checks."); process.exitCode = 1; }
}
main().catch((error) => { console.error("Estimator failed: " + (error instanceof Error ? error.message : String(error))); process.exitCode = 1; });