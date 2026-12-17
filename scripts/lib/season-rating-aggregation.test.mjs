import test from "node:test";
import assert from "node:assert/strict";
import { aggregateSeasonRating } from "./season-rating-aggregation.mjs";

test("requires an explicit policy while aggregation is unapproved", () => {
  assert.throws(() => aggregateSeasonRating([{ rating: 7 }]), /explicit aggregation strategy/);
});

test("calculates appearance-weighted mean when positive appearances exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, appearances: 10 },
    { rating: 8, appearances: 30 },
  ], "appearances_weighted");
  assert.equal(result, 7.75);
});

test("falls back to arithmetic mean when no usable appearances exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, appearances: null },
    { rating: 9, appearances: 0 },
  ], "appearances_weighted");
  assert.equal(result, 8);
});

test("arithmetic-mean strategy ignores missing and out-of-range ratings", () => {
  const result = aggregateSeasonRating([
    { rating: 7.5, appearances: 12 },
    { rating: null, appearances: 4 },
    { rating: 11, appearances: 20 },
    { rating: 8.5, appearances: 6 },
  ], "arithmetic_mean");
  assert.equal(result, 8);
});

test("returns null when no valid ratings exist", () => {
  assert.equal(aggregateSeasonRating([{ rating: null }, { rating: "bad" }, { rating: 12 }], "arithmetic_mean"), null);
});

test("weighted strategy excludes records without positive weights when some weights exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, appearances: 10 },
    { rating: 10, appearances: null },
  ], "appearances_weighted");
  assert.equal(result, 7);
});

test("does not treat undefined or empty ratings as zero", () => {
  assert.equal(aggregateSeasonRating([
    { rating: undefined },
    { rating: "" },
    { rating: 6 },
  ], "arithmetic_mean"), 6);
});
