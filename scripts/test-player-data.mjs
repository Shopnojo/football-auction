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

async function testPlayerData() {
  const url = new URL("https://v3.football.api-sports.io/players");

  // Premier League, 2024–25 season, first page only.
  url.searchParams.set("league", "39");
  url.searchParams.set("season", "2024");
  url.searchParams.set("page", "1");

  console.log("Requesting Premier League player data...");
  console.log("Season: 2024–25");
  console.log("Page: 1");

  const response = await fetch(url, {
    headers: {
      "x-apisports-key": apiKey,
    },
    signal: AbortSignal.timeout(20000),
  });

  const data = await response.json();

  if (!response.ok || Object.keys(data.errors ?? {}).length > 0) {
    console.error("API-Football returned an error.");
    console.error("HTTP status:", response.status);
    console.error("API errors:", data.errors ?? {});
    process.exitCode = 1;
    return;
  }

  const players = data.response ?? [];

  console.log("\nAPI request successful!");
  console.log("HTTP status:", response.status);
  console.log("Results on this page:", players.length);
  console.log("Total available pages:", data.paging?.total ?? "Unknown");
  console.log("API quota information:", data.paging ? "Available" : "Unavailable");

  if (players.length === 0) {
    console.log(
      "\nNo player records returned. We need to inspect the API response and account access."
    );
    return;
  }

  console.log("\nSample players:\n");

  for (const item of players.slice(0, 5)) {
    const player = item.player;
    const statistics = item.statistics ?? [];
    console.log("Player profile keys:", Object.keys(player ?? {}));
    console.log("Game statistics keys:", Object.keys(statistics[0]?.games ?? {}));
    console.log({
      id: player?.id,
      name: player?.name,
      age: player?.age,
      position: statistics[0]?.games?.position,
      photo: player?.photo,
      competitionRecords: statistics.length,
      competitions: statistics.map((stat) => ({
        league: stat.league?.name,
        season: stat.league?.season,
        club: stat.team?.name,
        rating: stat.games?.rating,
        appearances: stat.games?.appearences,
      })),
    });
  }

  console.log("\nPlayer-data test completed.");
}

testPlayerData().catch((error) => {
  console.error("Player-data request failed.");

  if (error instanceof Error) {
    console.error(error.message);
  }

  process.exitCode = 1;
});