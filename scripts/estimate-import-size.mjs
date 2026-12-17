import { readFile } from "node:fs/promises";

const envPath = new URL("../.env.local", import.meta.url);
const envContent = await readFile(envPath, "utf8");

const match = envContent.match(
  /^\s*API_FOOTBALL_KEY\s*=\s*(.*?)\s*$/m
);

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

async function getPagination(leagueId, season) {
  const url = new URL("https://v3.football.api-sports.io/players");

  url.searchParams.set("league", String(leagueId));
  url.searchParams.set("season", String(season));
  url.searchParams.set("page", "1");

  const response = await fetch(url, {
    headers: { "x-apisports-key": apiKey },
    signal: AbortSignal.timeout(20000),
  });

  const data = await response.json();

  if (!response.ok || Object.keys(data.errors ?? {}).length > 0) {
    throw new Error(
      `HTTP ${response.status}: ${JSON.stringify(data.errors ?? {})}`
    );
  }

  return {
    resultsOnFirstPage: data.response?.length ?? 0,
    totalPages: Number(data.paging?.total ?? 0),
    reportedResults: Number(data.results ?? 0),
  };
}

async function main() {
  const rows = [];
  let totalPages = 0;
  let totalFirstPageRecords = 0;

  console.log("Estimating player-data import size...\n");

  for (const league of leagues) {
    for (const season of seasons) {
      try {
        const result = await getPagination(league.id, season);

        rows.push({
          league: league.name,
          season,
          ...result,
          status: "OK",
        });

        totalPages += result.totalPages;
        totalFirstPageRecords += result.resultsOnFirstPage;

        console.log(
          `${league.name} ${season}: ` +
          `${result.totalPages} pages, ` +
          `${result.resultsOnFirstPage} records on page 1`
        );
      } catch (error) {
  const message =
    error instanceof Error ? error.message : String(error);

  rows.push({
    league: league.name,
    season,
    status: "FAILED",
    error: message,
  });

  console.error(`${league.name} ${season}: FAILED`);
  console.error(`  Reason: ${message}`);
}

      // Space requests out slightly.
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  const successful = rows.filter((row) => row.status === "OK").length;
  const failed = rows.length - successful;

  console.log("\n========== ESTIMATE ==========");
  console.log(`Combinations checked: ${rows.length}`);
  console.log(`Successful checks: ${successful}`);
  console.log(`Failed checks: ${failed}`);
  console.log(`Pages across successful combinations: ${totalPages}`);
  console.log(`Records on first pages combined: ${totalFirstPageRecords}`);

  console.log("\nEstimated player-data requests:");
  console.log(`  First-page requests: ${successful}`);
  console.log(`  Additional-page requests: ${Math.max(0, totalPages - successful)}`);
  console.log(`  Total: ${totalPages}`);

  console.log("\nAt 100 requests/day, the theoretical minimum is:");
  console.log(`${Math.ceil(totalPages / 100)} days`);

  console.log(
    "\nThis is a request-count estimate, not a guarantee of unique player counts or import completion time."
  );

  if (failed > 0) {
    console.log(
      "\nSome combinations failed. Do not treat this estimate as complete."
    );
  }
}

main().catch((error) => {
  console.error("Estimator failed.");

  if (error instanceof Error) {
    console.error(error.message);
  }

  process.exitCode = 1;
});