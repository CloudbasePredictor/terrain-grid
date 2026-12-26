import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeHeights, encodeCell } from "../src/format.mjs";

const grid = (columns, heights) => ({
  south: 45.90791666, west: 10.86291666, columnsPerDegree: 150, rows: heights.length / columns, columns, heights,
});

test("writes one character per height, as the change to the height below", () => {
  // First row 100, 120, 90 m: +10, +2, -3 steps. Second row 110, 120, 50 m: +1, 0, -4.
  const file = encodeCell(grid(3, [100, 120, 90, 110, 120, 50]));
  assert.equal(
    file,
    '{"south":45.9079167,"west":10.8629167,"rowsPerDegree":200,"columnsPerDegree":150,"rows":2,"columns":3,"stepM":10,"heights":"YQLPOK"}',
  );
});

test("reads back every change, large ones and negative heights included", () => {
  // 44 steps is the largest short change; 13 steps would be a backslash; -430 m is the Dead Sea.
  const heights = [-430, 10, 450, 900, 460, 590, 8850, -430, 0, 130];
  const file = encodeCell(grid(5, heights));
  assert.deepEqual([...decodeHeights(JSON.parse(file))].map((step) => step * 10), heights);
  assert.ok(!file.includes("\\"));
});

test("writes large changes as ~ and two characters", () => {
  const text = (heights) => JSON.parse(encodeCell(grid(heights.length, heights))).heights;
  assert.equal(text([440]), "{");
  assert.equal(text([450]), "~H-"); // 45 + 2000 = 37 * 55 + 10
  assert.equal(text([-450]), "~FA"); // -45 + 2000 = 35 * 55 + 30
  assert.equal(text([130]), "~GD"); // 13 + 2000 = 36 * 55 + 33
});

test("rounds to steps of 10 m", () => {
  const file = JSON.parse(encodeCell(grid(4, [4.9, 5, -4.9, -5.1])));
  assert.deepEqual([...decodeHeights(file)], [0, 1, 0, -1]);
});

test("refuses a text that is too long or too short", () => {
  const file = JSON.parse(encodeCell(grid(2, [10, 20, 30, 40])));
  assert.throws(() => decodeHeights({ ...file, heights: `${file.heights}O` }));
  assert.throws(() => decodeHeights({ ...file, heights: file.heights.slice(1) }));
});
