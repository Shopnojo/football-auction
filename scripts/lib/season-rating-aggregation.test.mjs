import test from "node:test";
import assert from "node:assert/strict";
import { aggregateSeasonRating } from "./season-rating-aggregation.mjs";

test("requires an explicit aggregation policy", () => {
  assert.throws(() => aggregateSeasonRating([{ rating: 7 }]), /explicit aggregation strategy/);
});

test("calculates minutes-weighted mean when positive minutes exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, minutes: 900 },
    { rating: 8, minutes: 2700 },
  ], "minutes_weighted");
  assert.equal(result, 7.75);
});

test("falls back to arithmetic mean when no usable minutes exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, minutes: null },
    { rating: 9, minutes: 0 },
  ], "minutes_weighted");
  assert.equal(result, 8);
});

test("arithmetic mean ignores missing and out-of-range ratings", () => {
  const result = aggregateSeasonRating([
    { rating: 7.5, minutes: 1200 },
    { rating: null, minutes: 400 },
    { rating: 11, minutes: 2000 },
    { rating: 8.5, minutes: 600 },
  ], "arithmetic_mean");
  assert.equal(result, 8);
});

test("returns null when no valid ratings exist", () => {
  assert.equal(aggregateSeasonRating([{ rating: null }, { rating: "bad" }, { rating: 12 }], "arithmetic_mean"), null);
});

test("excludes records without positive minutes when usable minute weights exist", () => {
  const result = aggregateSeasonRating([
    { rating: 7, minutes: 900 },
    { rating: 10, minutes: null },
  ], "minutes_weighted");
  assert.equal(result, 7);
});

test("does not treat undefined or empty ratings as zero", () => {
  assert.equal(aggregateSeasonRating([
    { rating: undefined },
    { rating: "" },
    { rating: 6 },
  ], "arithmetic_mean"), 6);
});
