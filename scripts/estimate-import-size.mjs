import { readFile } from "node:fs/promises";

const envPath = new URL("../.env.local", import.meta.url);
const envContent = await readFile(envPath, "utf8");

const match = envContent.match(/^\s*API_FOOTBALL_KEY\s*=\s*(.*?)\s*$/m);
const apiKey = match?.[1]?.replace(/^["']|["']$/g, "");

if (!apiKey || apiKey === "your_actual_api_key_here") {
  console.error("API_FOOTBALL_KEY is missing from .env.local.");
  process.exit(1);
}

const leagues = [
  { id: 39, name: "Premier League" },
  { id: 78, name: "Bundesliga" },
  { id: 140, name: "LaLiga" },
  { id: 135, name: "Serie A" },
  { id: 61, name: "Ligue 1" },
  { id: 71, name: "Brazilian Serie A" },
  { id: 144, name: "Belgian Pro League" },
  { id: 94, name: "Liga Portugal" },
  { id: 128, name: "Argentine Primera Division" },
  { id: 40, name: "EFL Championship" },
];

const seasons = [2022, 2023, 2024];
const REQUEST_GAP_MS = 6500;
const MAX_RETRIES = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getPagination(leagueId, season) {
  const url = new URL("https://v3.football.api-sports.io/players");
  url.searchParams.set("league", String(leagueId));
  url.searchParams.set("season", String(season));
  url.searchParams.set("page", "1");

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    let response;

    try {
      response = await fetch(url, {
        headers: { "x-apisports-key": apiKey },
        signal: AbortSignal.timeout(20000),
      });
    } catch (error) {
      if (attempt === MAX_RETRIES) throw error;
      const delay = Math.min(10000 * 2 ** attempt, 60000);
      console.warn(`  Network error; retrying in ${Math.ceil(delay / 1000)}s...`);
      await sleep(delay);
      continue;
    }

    const rawBody = await response.text();
    let data;

    try {
      data = JSON.parse(rawBody);
    } catch {
      throw new Error(`HTTP ${response.status}: API returned non-JSON response.`);
    }

    const apiErrors = data.errors ?? {};
    const rateLimited =
      response.status === 429 ||
      Object.values(apiErrors).some((value) =>
        String(value).toLowerCase().includes("too many requests")
      );

    if (rateLimited) {
      if (attempt === MAX_RETRIES) {
        throw new Error(
          `Rate limit persisted after ${MAX_RETRIES} retries: ${JSON.stringify(apiErrors)}`
        );
      }

      const retryAfter = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(15000 * 2 ** attempt, 120000);

      console.warn(`  Rate limited; waiting ${Math.ceil(delay / 1000)}s before retry ${attempt + 1}/${MAX_RETRIES}...`);
      await sleep(delay);
      continue;
    }

    if (!response.ok || Object.keys(apiErrors).length > 0) {
      throw new Error(`HTTP ${response.status}: ${JSON.stringify(apiErrors)}`);
    }

    return {
      resultsOnFirstPage: data.response?.length ?? 0,
      totalPages: Number(data.paging?.total ?? 0),
      reportedResults: Number(data.results ?? 0),
    };
  }

  throw new Error("Request failed after retries.");
}

async function main() {
  const rows = [];
  let totalPages = 0;
  let totalFirstPageRecords = 0;
  let successful = 0;

  console.log("Estimating player-data import size...");
  console.log("Requests are paced to reduce HTTP 429 rate-limit failures.\n");

  for (const league of leagues) {
    for (const season of seasons) {
      try {
        const result = await getPagination(league.id, season);
        rows.push({ league: league.name, season, ...result, status: "OK" });
        successful += 1;
        totalPages += result.totalPages;
        totalFirstPageRecords += result.resultsOnFirstPage;

        console.log(
          `${league.name} ${season}: ${result.totalPages} pages, ${result.resultsOnFirstPage} records on page 1 (API results: ${result.reportedResults})`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        rows.push({ league: league.name, season, status: "FAILED", error: message });
        console.error(`${league.name} ${season}: FAILED\n  Reason: ${message}`);
      }

      // Wait between combinations as well as between retries.
      if (successful + rows.filter((row) => row.status === "FAILED").length < leagues.length * seasons.length) {
        await sleep(REQUEST_GAP_MS);
      }
    }
  }

  const failed = rows.length - successful;
  console.log("\n========== ESTIMATE ==========");
  console.log(`Combinations checked: ${rows.length}`);
  console.log(`Successful checks: ${successful}`);
  console.log(`Failed checks: ${failed}`);
  console.log(`Pages across successful combinations: ${totalPages}`);
  console.log(`Records on first pages combined: ${totalFirstPageRecords}`);
  console.log(`Estimated requests to fetch all pages for successful combinations: ${totalPages}`);
  console.log(`Theoretical minimum at 100 requests/day: ${Math.ceil(totalPages / 100)} days`);
  console.log("This is a request-count estimate; it does not count unique players or guarantee import completion time.");

  if (failed > 0) {
    console.log("\nSome combinations failed. Rerun later to retry the failed combinations; do not treat this estimate as complete.");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Estimator failed.");
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
