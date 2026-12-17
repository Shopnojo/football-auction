export const TARGET_LEAGUES = new Map([
  [39, { name: "Premier League", strength: 90.8 }],
  [78, { name: "Bundesliga", strength: 86.4 }],
  [140, { name: "LaLiga", strength: 86.3 }],
  [135, { name: "Serie A", strength: 85.6 }],
  [61, { name: "Ligue 1", strength: 85.3 }],
  [71, { name: "Brazilian Serie A", strength: 84.0 }],
  [144, { name: "Belgian Pro League", strength: 82.6 }],
  [94, { name: "Liga Portugal", strength: 81.9 }],
  [128, { name: "Argentine Primera Division", strength: 81.6 }],
  [40, { name: "EFL Championship", strength: 81.2 }],
]);

const POSITION_MAP = new Map([
  ["goalkeeper", "GK"],
  ["defender", "DEF"],
  ["midfielder", "MID"],
  ["attacker", "FWD"],
  ["forward", "FWD"],
]);

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Normalize one API-Football /players response item.
 * Keep only records from our selected domestic leagues and requested season.
 * This intentionally does not aggregate multiple records into an annual rating.
 */
export function normalizePlayerItem(item, requestedSeason) {
  const sourcePlayer = item?.player;
  if (!sourcePlayer || sourcePlayer.id === null || sourcePlayer.id === undefined || sourcePlayer.id === ""
    || !Number.isSafeInteger(Number(sourcePlayer.id)) || Number(sourcePlayer.id) <= 0) {
    return { ok: false, reason: "missing_player_id" };
  }

  const playerId = Number(sourcePlayer.id);
  const eligibleRecords = (Array.isArray(item.statistics) ? item.statistics : [])
    .filter((stat) => {
      const leagueId = Number(stat?.league?.id);
      const season = Number(stat?.league?.season);
      return TARGET_LEAGUES.has(leagueId) && season === Number(requestedSeason);
    })
    .map((stat) => {
      const leagueId = Number(stat.league.id);
      const league = TARGET_LEAGUES.get(leagueId);
      const rawRating = stat.games?.rating;
      const rating = finiteNumber(rawRating);
      return {
        providerPlayerId: playerId,
        seasonYear: Number(stat.league.season),
        providerLeagueId: leagueId,
        leagueName: league.name,
        leagueStrength: league.strength,
        providerTeamId: finiteNumber(stat.team?.id),
        teamName: stat.team?.name ?? null,
        rating: rating !== null && rating >= 0 && rating <= 10 ? rating : null,
        appearances: finiteNumber(stat.games?.appearences ?? stat.games?.appearances),
        minutes: finiteNumber(stat.games?.minutes),
        goals: finiteNumber(stat.goals?.total),
        assists: finiteNumber(stat.goals?.assists),
        positionDetail: stat.games?.position ?? null,
      };
    });

  const positions = eligibleRecords
    .map((record) => POSITION_MAP.get(String(record.positionDetail ?? "").toLowerCase()))
    .filter(Boolean);
  const uniquePositions = [...new Set(positions)];

  return {
    ok: true,
    player: {
      providerPlayerId: playerId,
      fullName: sourcePlayer.name ?? null,
      firstName: sourcePlayer.firstname ?? null,
      lastName: sourcePlayer.lastname ?? null,
      age: finiteNumber(sourcePlayer.age),
      dateOfBirth: sourcePlayer.birth?.date ?? null,
      nationality: sourcePlayer.nationality ?? null,
      height: sourcePlayer.height ?? null,
      weight: sourcePlayer.weight ?? null,
      photoUrl: sourcePlayer.photo ?? null,
      position: uniquePositions.length === 1 ? uniquePositions[0] : null,
      positionDetail: eligibleRecords[0]?.positionDetail ?? null,
    },
    seasonRecords: eligibleRecords,
  };
}
