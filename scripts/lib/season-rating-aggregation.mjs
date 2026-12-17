/**
 * Aggregate eligible league/team records into one season rating.
 *
 * A strategy is deliberately required: DraftLedger's policy is still awaiting
 * approval, so callers must not silently inherit a default.
 *
 * Supported strategies:
 * - "appearances_weighted": weighted mean by positive appearances; if no usable
 *   appearance weights exist, fall back to the arithmetic mean of valid ratings.
 * - "arithmetic_mean": unweighted mean of valid ratings.
 *
 * Missing/invalid ratings are ignored. If no valid ratings remain, returns null.
 */
export function aggregateSeasonRating(records, strategy) {
  if (strategy !== "appearances_weighted" && strategy !== "arithmetic_mean") {
    throw new TypeError("Choose an explicit aggregation strategy: appearances_weighted or arithmetic_mean.");
  }

  const valid = (Array.isArray(records) ? records : [])
    .filter((record) => record?.rating !== null && record?.rating !== undefined && record?.rating !== "")
    .map((record) => ({
      rating: Number(record.rating),
      appearances: record?.appearances === null || record?.appearances === undefined || record?.appearances === ""
        ? null
        : Number(record.appearances),
    }))
    .filter((record) => Number.isFinite(record.rating) && record.rating >= 0 && record.rating <= 10);

  if (valid.length === 0) return null;

  if (strategy === "appearances_weighted") {
    const weighted = valid.filter((record) => Number.isFinite(record.appearances) && record.appearances > 0);
    const totalAppearances = weighted.reduce((sum, record) => sum + record.appearances, 0);
    if (totalAppearances > 0) {
      return weighted.reduce((sum, record) => sum + record.rating * record.appearances, 0) / totalAppearances;
    }
  }

  return valid.reduce((sum, record) => sum + record.rating, 0) / valid.length;
}
