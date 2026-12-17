import test from "node:test";
import assert from "node:assert/strict";
import { normalizePlayerItem } from "./player-normalizer.mjs";

test("keeps only selected domestic league records for the requested season", () => {
  const result = normalizePlayerItem({
    player: {
      id: 10, name: "Example Player", firstname: "Example", lastname: "Player",
      age: 25, birth: { date: "2001-01-01" }, nationality: "Example",
      height: "180 cm", weight: "75 kg", photo: "https://example.test/player.png",
    },
    statistics: [
      { league: { id: 39, name: "Premier League", season: 2024 }, team: { id: 1, name: "Club A" }, games: { position: "Attacker", rating: "7.45", appearences: 27, minutes: 2100 }, goals: { total: 12, assists: 4 } },
      { league: { id: 2, name: "Cup", season: 2024 }, team: { id: 1, name: "Club A" }, games: { position: "Attacker", rating: "8.10" } },
      { league: { id: 39, name: "Premier League", season: 2023 }, team: { id: 1, name: "Club A" }, games: { position: "Attacker", rating: "7.20" } },
    ],
  }, 2024);

  assert.equal(result.ok, true);
  assert.equal(result.player.providerPlayerId, 10);
  assert.equal(result.player.position, "FWD");
  assert.equal(result.seasonRecords.length, 1);
  assert.equal(result.seasonRecords[0].providerLeagueId, 39);
  assert.equal(result.seasonRecords[0].rating, 7.45);
  assert.equal(result.seasonRecords[0].leagueStrength, 90.8);
  assert.equal(result.seasonRecords[0].appearances, 27);
  assert.equal(result.seasonRecords[0].minutes, 2100);
  assert.equal(result.seasonRecords[0].goals, 12);
  assert.equal(result.seasonRecords[0].assists, 4);
});

test("preserves missing or invalid ratings as null instead of zero", () => {
  const result = normalizePlayerItem({
    player: { id: 11, name: "No Rating" },
    statistics: [
      { league: { id: 78, season: 2022 }, team: { id: 2, name: "Club B" }, games: { position: "Defender", rating: null } },
      { league: { id: 78, season: 2022 }, team: { id: 3, name: "Club C" }, games: { position: "Defender", rating: "not-a-number" } },
    ],
  }, 2022);

  assert.equal(result.seasonRecords.length, 2);
  assert.deepEqual(result.seasonRecords.map((record) => record.rating), [null, null]);
  assert.equal(result.player.position, "DEF");
});

test("rejects records without a valid positive player id", () => {
  for (const id of [undefined, null, "", 0, -1, "not-a-number"]) {
    assert.deepEqual(normalizePlayerItem({ player: { id }, statistics: [] }, 2024), {
      ok: false,
      reason: "missing_player_id",
    });
  }
});

test("does not aggregate multiple eligible records into a single annual rating", () => {
  const result = normalizePlayerItem({
    player: { id: 12, name: "Transfer Player" },
    statistics: [
      { league: { id: 39, season: 2024 }, team: { id: 1, name: "Club A" }, games: { position: "Midfielder", rating: "7.0" } },
      { league: { id: 78, season: 2024 }, team: { id: 2, name: "Club B" }, games: { position: "Midfielder", rating: "8.0" } },
    ],
  }, 2024);

  assert.equal(result.seasonRecords.length, 2);
  assert.deepEqual(result.seasonRecords.map((record) => record.rating), [7, 8]);
});
