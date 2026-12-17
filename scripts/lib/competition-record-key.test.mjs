import test from "node:test";
import assert from "node:assert/strict";
import { competitionRecordKey } from "./competition-record-key.mjs";

const base = {
  providerPlayerId: 1001,
  seasonYear: 2024,
  providerLeagueId: 39,
  providerTeamId: null,
  teamName: null,
  rating: 7.1,
  positionDetail: "Midfielder",
  appearances: 20,
  minutes: 1500,
  goals: 3,
  assists: 4,
};

test("same team ID yields stable natural key regardless of mutable metrics", () => {
  const a = { ...base, providerTeamId: 10, rating: 7.1 };
  const b = { ...base, providerTeamId: 10, rating: 6.9 };
  assert.equal(competitionRecordKey(a), competitionRecordKey(b));
});

test("missing-team identity includes available metrics to avoid false collisions", () => {
  assert.notEqual(
    competitionRecordKey(base),
    competitionRecordKey({ ...base, appearances: 21 }),
  );
  assert.notEqual(
    competitionRecordKey(base),
    competitionRecordKey({ ...base, teamName: "Unknown Team B" }),
  );
});

test("identical team-less rows have identical best-effort keys", () => {
  assert.equal(competitionRecordKey(base), competitionRecordKey({ ...base }));
});

test("null and undefined optional values normalize consistently", () => {
  assert.equal(
    competitionRecordKey({ ...base, teamName: undefined }),
    competitionRecordKey({ ...base, teamName: null }),
  );
});
