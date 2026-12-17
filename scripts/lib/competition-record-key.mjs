// Stable staged-record identity. Without a provider team ID, this is a
// best-effort fingerprint, not a guaranteed upstream primary key.
export function competitionRecordKey(record) {
  const base = [
    record.providerPlayerId,
    record.seasonYear,
    record.providerLeagueId,
  ];

  if (record.providerTeamId !== null && record.providerTeamId !== undefined) {
    return [...base, "team", record.providerTeamId].join(":");
  }

  // Include all available normalized competition metrics to reduce accidental
  // collapsing of distinct team-less records. Exact duplicates remain
  // indistinguishable without a stable provider-side identifier.
  return [
    ...base,
    "no-team",
    stablePart(record.teamName),
    stablePart(record.rating),
    stablePart(record.positionDetail),
    stablePart(record.appearances),
    stablePart(record.minutes),
    stablePart(record.goals),
    stablePart(record.assists),
  ].join(":");
}

function stablePart(value) {
  return value === null || value === undefined || value === "" ? "<missing>" : String(value);
}
