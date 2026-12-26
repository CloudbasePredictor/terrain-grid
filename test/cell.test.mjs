import assert from "node:assert/strict";
import { test } from "node:test";
import { blockMeans, cellGrid, needsFile, Source } from "../src/cell.mjs";
import { cellKey, parseTileList, tileName } from "../src/tiles.mjs";

const KM_PER_DEGREE = 111.195;

/** A source made of `tiles` ([lat, lon]), whose heights are heightAt(lat, lon) at any place. */
function sourceOf(tiles, heightAt) {
  return new Source(new Set(tiles.map(([lat, lon]) => cellKey(lat, lon))), (lat, lon) => {
    // As wide as the smallest images of the real files are at this latitude.
    const width = lat >= 50 ? 200 : 300;
    const height = 300;
    const values = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) values[y * width + x] = heightAt(lat + 1 - (y + 0.5) / height, lon + (x + 0.5) / width);
    }
    return { width, height, values };
  });
}

/** Height of the grid point nearest to a place. */
function nearest(grid, lat, lon) {
  const row = Math.round((lat - grid.south) * 200);
  const column = Math.round((lon - grid.west) * grid.columnsPerDegree);
  assert.ok(row >= 0 && row < grid.rows && column >= 0 && column < grid.columns, "outside the grid");
  return grid.heights[row * grid.columns + column];
}

const around = (lat, lon) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => [lat + i, lon + j]));

test("tile names and positions belong together", () => {
  for (const [lat, lon] of [[46, 11], [-1, -1], [0, 0], [-60, -180], [83, 179]]) {
    assert.deepEqual(parseTileList(tileName(lat, lon)), [{ name: tileName(lat, lon), lat, lon }]);
  }
  assert.equal(tileName(-17, -180), "Copernicus_DSM_COG_30_S17_00_W180_00_DEM");
  assert.throws(() => parseTileList("Copernicus_DSM_COG_30_N46_00\n"), /unexpected name/);
});

test("block means weigh pixels by the area they share with the block", () => {
  const means = blockMeans({ width: 3, height: 1, values: [0, 30, 90] }, 2, 1);
  assert.deepEqual([...means], [10, 70]); // (0 + 30 / 2) / 1.5 and (30 / 2 + 90) / 1.5
});

test("a grid covers its cell and 10 km around it", () => {
  for (const [lat, lon] of [[46, 11], [-34, -59], [59, 10], [83, -40]]) {
    const grid = cellGrid(sourceOf([], () => 0), lat, lon);
    const marginLat = 10 / KM_PER_DEGREE;
    const marginLon = marginLat / Math.cos((Math.max(Math.abs(lat), Math.abs(lat + 1)) * Math.PI) / 180);
    assert.ok(grid.south <= lat - marginLat && grid.west <= lon - marginLon);
    assert.ok(grid.south + (grid.rows - 1) / 200 >= lat + 1 + marginLat);
    assert.ok(grid.west + (grid.columns - 1) / grid.columnsPerDegree >= lon + 1 + marginLon);
  }
});

test("the margin holds the heights of the neighbours", () => {
  const plane = (lat, lon) => 1000 + 400 * (lat - 46) + 200 * (lon - 11);
  const grid = cellGrid(sourceOf(around(46, 11), plane), 46, 11);
  for (const [lat, lon] of [[46.5, 11.5], [46.5, 10.95], [46.5, 12.05], [45.95, 11.5], [47.05, 12.05]]) {
    // One grid block is 2 m high and 1.3 m wide on this plane.
    assert.ok(Math.abs(nearest(grid, lat, lon) - plane(lat, lon)) < 3, `${lat}, ${lon}`);
  }
});

test("a neighbour without a tile is sea", () => {
  const grid = cellGrid(sourceOf([[46, 11]], () => 700), 46, 11);
  assert.equal(nearest(grid, 46.5, 11.98), 700);
  assert.equal(nearest(grid, 46.5, 12.05), 0);
  assert.equal(nearest(grid, 45.95, 11.5), 0);
});

test("a listed tile that cannot be read is an error, not sea", () => {
  const source = new Source(new Set([cellKey(46, 12)]), () => {
    throw new Error("unreadable");
  });
  assert.throws(() => cellGrid(source, 46, 11), /unreadable/);
});

test("the margin goes on across the date line", () => {
  const tiles = [[-17, 179], [-17, -180]];
  const source = sourceOf(tiles, (_, lon) => (lon > 0 ? 300 : 800));
  const west = cellGrid(source, -17, 179);
  assert.equal(nearest(west, -16.5, 179.95), 300);
  assert.equal(nearest(west, -16.5, 180.05), 800);
  const east = cellGrid(source, -17, -180);
  assert.equal(nearest(east, -16.5, -179.95), 800);
  assert.equal(nearest(east, -16.5, -180.05), 300);
  assert.ok(source.hasLandNear(-16, 179) && source.hasLandNear(-18, -179) && !source.hasLandNear(-17, 177));
});

test("the margin fits where the column width changes", () => {
  const slope = (_, lon) => 1000 + 2000 * (lon - 16);
  const source = sourceOf([...around(49, 16), ...around(50, 16)], slope);
  const south = cellGrid(source, 49, 16);
  const north = cellGrid(source, 50, 16);
  assert.equal(south.columnsPerDegree, 150);
  assert.equal(north.columnsPerDegree, 100);
  // One column is 13 m or 20 m on this slope.
  for (const lon of [15.95, 16.3, 16.77, 17.05]) {
    for (const grid of [south, north]) {
      assert.ok(Math.abs(nearest(grid, 50.04, lon) - slope(0, lon)) < 21, `north of the change at ${lon}`);
      assert.ok(Math.abs(nearest(grid, 49.96, lon) - slope(0, lon)) < 21, `south of the change at ${lon}`);
    }
  }
});

test("a cell needs a file from 500 m valley depth or 150 m crest height on", () => {
  const needed = (heightAt) => needsFile(cellGrid(sourceOf(around(46, 11), heightAt), 46, 11));
  const hill = (height) => (lat, lon) => (Math.hypot(lat - 46.5, (lon - 11.5) * 0.69) < 0.01 ? height : 0);
  assert.equal(needed(() => 3000), false, "a high plain");
  assert.equal(needed(hill(140)), false, "a hill of 140 m");
  assert.equal(needed(hill(160)), true, "a hill of 160 m");
  // On an even slope only the depth counts: the 90th percentile of the heights up to 10 km away.
  assert.equal(needed((lat) => 5000 * (lat - 45)), false, "a slope with 450 m on 10 km");
  assert.equal(needed((lat) => 9000 * (lat - 45)), true, "a slope with 800 m on 10 km");
});
