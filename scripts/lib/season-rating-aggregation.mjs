/**
 * Aggregate eligible league/team records into one season rating.
 *
 * Strategy must be explicit so the aggregation policy cannot change silently.
 * "minutes_weighted" uses positive minutes as weights and excludes records
 * without usable minutes when at least one weighted record exists. If no valid
 * minutes weights exist, it falls back to the arithmetic mean of valid ratings.
 * "arithmetic_mean" averages all valid ratings without weights.
 *
 * Missing/invalid ratings are ignored. If no valid ratings remain, returns null.
 */
export function aggregateSeasonRating(records, strategy) {
  if (strategy !== "minutes_weighted" && strategy !== "arithmetic_mean") {
    throw new TypeError("Choose an explicit aggregation strategy: minutes_weighted or arithmetic_mean.");
  }

  const valid = (Array.isArray(records) ? records : [])
    .filter((record) => record?.rating !== null && record?.rating !== undefined && record?.rating !== "")
    .map((record) => ({
      rating: Number(record.rating),
      minutes: record?.minutes === null || record?.minutes === undefined || record?.minutes === ""
        ? null
        : Number(record.minutes),
    }))
    .filter((record) => Number.isFinite(record.rating) && record.rating >= 0 && record.rating <= 10);

  if (valid.length === 0) return null;

  if (strategy === "minutes_weighted") {
    const weighted = valid.filter((record) => Number.isFinite(record.minutes) && record.minutes > 0);
    const totalMinutes = weighted.reduce((sum, record) => sum + record.minutes, 0);
    if (totalMinutes > 0) {
      return weighted.reduce((sum, record) => sum + record.rating * record.minutes, 0) / totalMinutes;
    }
  }

  return valid.reduce((sum, record) => sum + record.rating, 0) / valid.length;
}
