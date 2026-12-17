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
  { id: 39, name: "Premier League", strength: 90.8 },
  { id: 78, name: "Bundesliga", strength: 86.4 },
  { id: 140, name: "LaLiga", strength: 86.3 },
  { id: 135, name: "Serie A", strength: 85.6 },
  { id: 61, name: "Ligue 1", strength: 85.3 },
  { id: 71, name: "Brazilian Serie A", strength: 84.0 },
  { id: 144, name: "Belgian Pro League", strength: 82.6 },
  { id: 94, name: "Liga Portugal", strength: 81.9 },
  { id: 128, name: "Argentine Primera Division", strength: 81.6 },
  { id: 40, name: "EFL Championship", strength: 81.2 },
];

async function fetchLeague(id) {
  const url = new URL("https://v3.football.api-sports.io/leagues");
  url.searchParams.set("id", String(id));

  const response = await fetch(url, {
    headers: { "x-apisports-key": apiKey },
    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json();

  if (!response.ok || Object.keys(data.errors ?? {}).length > 0) {
    throw new Error(
      `League ${id}: HTTP ${response.status}; ${JSON.stringify(data.errors ?? {})}`
    );
  }

  return data.response ?? [];
}

async function main() {
  console.log("Checking league-season coverage...");
  console.log("Target seasons: 2022, 2023, 2024\n");

  const results = [];

  for (const league of leagues) {
    try {
      const records = await fetchLeague(league.id);

      const record = records.find(
        (item) => Number(item.league?.id) === league.id
      );

      if (!record) {
        results.push({
          ...league,
          apiName: "Not found",
          seasons: [],
        });

        console.log(`NOT FOUND: ${league.name} (${league.id})`);
        continue;
      }

      const seasons = [2022, 2023, 2024].map((year) => {
        const season = (record.seasons ?? []).find(
          (item) => Number(item.year) === year
        );

        return {
          year,
          listed: Boolean(season),
          players: season?.coverage?.players ?? null,
        };
      });

      results.push({
        ...league,
        apiName: record.league.name,
        seasons,
      });

      console.log(`${league.name} — GFR ${league.strength}`);

      for (const season of seasons) {
        const status = !season.listed
          ? "SEASON NOT LISTED"
          : season.players === true
            ? "PLAYER COVERAGE AVAILABLE"
            : season.players === false
              ? "PLAYER COVERAGE UNAVAILABLE"
              : "COVERAGE UNKNOWN";

        console.log(`  ${season.year}: ${status}`);
      }

      console.log("");
    } catch (error) {
      console.error(`FAILED: ${league.name}`);

      if (error instanceof Error) {
        console.error(`  ${error.message}`);
      }

      results.push({
        ...league,
        apiName: null,
        seasons: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // Avoid firing requests too rapidly.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  console.log("\n=== SUMMARY ===");

  for (const result of results) {
    const available = result.seasons.filter(
      (season) => season.listed && season.players === true
    ).length;

    console.log(
      `${result.name}: ${available}/3 seasons marked as having player coverage`
    );
  }

  console.log(
    "\nCoverage flags are preliminary. We must test actual player ratings before confirming import eligibility."
  );
}

main().catch((error) => {
  console.error("Coverage check failed.");

  if (error instanceof Error) {
    console.error(error.message);
  }

  process.exitCode = 1;
});