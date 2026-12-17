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

try {
  const response = await fetch(
    "https://v3.football.api-sports.io/status",
    {
      headers: {
        "x-apisports-key": apiKey,
      },
      signal: AbortSignal.timeout(15000),
    }
  );

  const data = await response.json();

  if (!response.ok || Object.keys(data.errors ?? {}).length > 0) {
    console.error("API-Football returned an error.");
    console.error("HTTP status:", response.status);
    console.error("API errors:", data.errors ?? "No details provided");
    process.exit(1);
  }

  console.log("API-Football connection successful!");
  console.log("HTTP status:", response.status);
  console.log("The API accepted the request.");
} catch (error) {
  console.error("Could not connect to API-Football.");

  if (error instanceof Error) {
    console.error(error.message);
  }

  process.exit(1);
}