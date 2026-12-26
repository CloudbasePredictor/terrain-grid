// The grid of one cell: heights of a 1-degree cell with a margin, and whether the cell needs a file.
import { columnsPerDegree, ROWS_PER_DEGREE } from "./format.mjs";
import { cellKey, wrapLongitude } from "./tiles.mjs";

// The app looks at the heights around a place on rings of these radii, in 8 directions.
const RINGS_KM = [2, 5, 10];
const DIRECTIONS = 8;
/** Width of the margin: the largest ring, so that a place needs the file of its own cell only. */
const MARGIN_KM = 10;
const KM_PER_DEGREE = 111.195;
const RADIANS = Math.PI / 180;

// From these values on, in whole metres, the terrain changes the forecast of the app.
const VALLEY_DEPTH_M = 500;
const CREST_HEIGHT_M = 150;

const SOURCE_ROWS = 1200;
/** Pixels per degree of longitude in the full source. */
function sourceColumns(south) {
  const fromEquator = south >= 0 ? south : -south - 1;
  if (fromEquator < 50) return 1200;
  if (fromEquator < 60) return 800;
  if (fromEquator < 70) return 600;
  if (fromEquator < 80) return 400;
  if (fromEquator < 85) return 240;
  return 120;
}

/** Reduces an image to columns x rows block means, weighted by area where a pixel lies in two blocks. */
export function blockMeans({ width, height, values }, columns, rows) {
  const rowMeans = new Float64Array(rows * width);
  for (let row = 0; row < rows; row++) {
    forEachPart(row, rows, height, (y, share) => {
      for (let x = 0; x < width; x++) rowMeans[row * width + x] += values[y * width + x] * share;
    });
  }
  const means = new Float32Array(rows * columns);
  for (let column = 0; column < columns; column++) {
    forEachPart(column, columns, width, (x, share) => {
      for (let row = 0; row < rows; row++) means[row * columns + column] += rowMeans[row * width + x] * share;
    });
  }
  return means;
}

/** Calls `use(pixel, share)` for each of `pixels` that block number `block` of `blocks` touches. */
function forEachPart(block, blocks, pixels, use) {
  const start = (block * pixels) / blocks;
  const end = ((block + 1) * pixels) / blocks;
  for (let pixel = Math.floor(start); pixel < end - 1e-9; pixel++) {
    use(pixel, ((Math.min(pixel + 1, end) - Math.max(pixel, start)) * blocks) / pixels);
  }
}

/** Block means of the source tiles, kept while neighbouring cells need them. */
export class Source {
  #tiles;
  #readImage;
  #kept = new Map();

  /** `tiles`: keys of all listed tiles. `readImage(lat, lon)`: image of a listed tile, throws when it cannot. */
  constructor(tiles, readImage) {
    this.#tiles = tiles;
    this.#readImage = readImage;
  }

  /** False when the cell and all its neighbours are sea. */
  hasLandNear(lat, lon) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (this.#tiles.has(cellKey(lat + i, lon + j))) return true;
    return false;
  }

  /** Block means of a tile, rows from north; null where no tile is listed, which is sea. */
  means(lat, lon) {
    const key = cellKey(lat, lon);
    if (!this.#tiles.has(key)) return null;
    let means = this.#kept.get(key);
    if (!means) {
      means = blockMeans(this.#readImage(lat, wrapLongitude(lon)), columnsPerDegree(lat), ROWS_PER_DEGREE);
      this.#kept.set(key, means);
    }
    return means;
  }

  forgetSouthOf(lat) {
    for (const key of this.#kept.keys()) if (Number(key.split(",")[0]) < lat) this.#kept.delete(key);
  }
}

/**
 * The grid of the cell with its south-west corner at lat, lon:
 * { south, west, columnsPerDegree, rows, columns, firstRow, firstColumn, heights }.
 * Heights in metres, rows from south, columns from west. Rows and columns are counted from the corner of the
 * cell, so those of the margin before it are negative.
 */
export function cellGrid(source, lat, lon) {
  const perDegree = columnsPerDegree(lat);
  const pixels = sourceColumns(lat);
  const blockRows = SOURCE_ROWS / ROWS_PER_DEGREE;
  const blockColumns = pixels / perDegree;
  // Centre of the first block in pixels. The southernmost pixel row of a tile lies one pixel north of its
  // edge, the westernmost column on the edge itself.
  const rowCentre = (blockRows + 1) / 2;
  const columnCentre = (blockColumns - 1) / 2;

  const marginLat = MARGIN_KM / KM_PER_DEGREE;
  const nearestToPole = Math.max(Math.abs(lat), Math.abs(lat + 1));
  const marginLon = Math.min(marginLat / Math.cos(nearestToPole * RADIANS), 1);
  const firstRow = Math.floor((-marginLat * SOURCE_ROWS - rowCentre) / blockRows);
  const lastRow = Math.ceil(((1 + marginLat) * SOURCE_ROWS - rowCentre) / blockRows);
  const firstColumn = Math.floor((-marginLon * pixels - columnCentre) / blockColumns);
  const lastColumn = Math.ceil(((1 + marginLon) * pixels - columnCentre) / blockColumns);
  const rows = lastRow - firstRow + 1;
  const columns = lastColumn - firstColumn + 1;

  const heights = new Float32Array(rows * columns);
  let i = 0;
  for (let row = firstRow; row <= lastRow; row++) {
    const bandLat = lat + Math.floor(row / ROWS_PER_DEGREE);
    const bandPerDegree = columnsPerDegree(bandLat);
    const height = rowReader(source, bandLat, lon, row - (bandLat - lat) * ROWS_PER_DEGREE);
    if (bandPerDegree === perDegree) {
      for (let column = firstColumn; column <= lastColumn; column++) heights[i++] = height(column);
      continue;
    }
    // Beyond a change of the column width: between the two nearest columns of the other band.
    const bandPixels = sourceColumns(bandLat);
    const bandBlock = bandPixels / bandPerDegree;
    for (let column = firstColumn; column <= lastColumn; column++) {
      const degrees = (column * blockColumns + columnCentre) / pixels;
      const x = (degrees * bandPixels - (bandBlock - 1) / 2) / bandBlock;
      const left = Math.floor(x);
      const share = x - left;
      heights[i++] = height(left) * (1 - share) + height(left + 1) * share;
    }
  }
  return {
    south: lat + (firstRow * blockRows + rowCentre) / SOURCE_ROWS,
    west: lon + (firstColumn * blockColumns + columnCentre) / pixels,
    columnsPerDegree: perDegree,
    rows,
    columns,
    firstRow,
    firstColumn,
    heights,
  };
}

/** Reads one row of a band of tiles by column, counted from `lon`; sea is 0. */
function rowReader(source, lat, lon, row) {
  const perDegree = columnsPerDegree(lat);
  const start = (ROWS_PER_DEGREE - 1 - row) * perDegree;
  const tiles = new Map();
  return (column) => {
    const tile = Math.floor(column / perDegree);
    if (!tiles.has(tile)) tiles.set(tile, source.means(lat, lon + tile));
    const means = tiles.get(tile);
    return means ? means[start + column - tile * perDegree] : 0;
  };
}

/** Whether the terrain reaches one of the two limits at any grid point inside the cell. */
export function needsFile(grid) {
  // The limits hold for whole metres.
  const depthLimit = VALLEY_DEPTH_M - 0.5;
  const crestLimit = CREST_HEIGHT_M - 0.5;
  const { heights, columns } = grid;
  let lowest = Infinity;
  let highest = -Infinity;
  for (const height of heights) {
    if (height < lowest) lowest = height;
    if (height > highest) highest = height;
  }
  if (highest - lowest < crestLimit) return false;

  const inner = (RINGS_KM.length - 1) * DIRECTIONS;
  const offsets = new Int32Array(RINGS_KM.length * DIRECTIONS);
  for (let row = 0; row < ROWS_PER_DEGREE; row++) {
    const lat = grid.south + (row - grid.firstRow) / ROWS_PER_DEGREE;
    ringOffsets(offsets, lat, grid);
    for (let column = 0; column < grid.columnsPerDegree; column++) {
      const at = (row - grid.firstRow) * columns + column - grid.firstColumn;
      let innerSum = 0;
      let first = -Infinity, second = -Infinity, third = -Infinity, fourth = -Infinity;
      for (let i = 0; i < offsets.length; i++) {
        const height = heights[at + offsets[i]];
        if (i < inner) innerSum += height;
        if (height > first) [first, second, third, fourth] = [height, first, second, third];
        else if (height > second) [second, third, fourth] = [height, second, third];
        else if (height > third) [third, fourth] = [height, third];
        else if (height > fourth) fourth = height;
      }
      // Valley depth: the 90th percentile of the 24 heights around, which lies between the 4th and the 3rd
      // largest. Crest height: above the mean of the two inner rings.
      const depth = fourth + (third - fourth) * 0.7 - heights[at];
      const crest = heights[at] - innerSum / inner;
      if (depth >= depthLimit || crest >= crestLimit) return true;
    }
  }
  return false;
}

/** Fills in the distances, in the list of heights, from a point at `lat` to the nearest points on the rings. */
function ringOffsets(offsets, lat, grid) {
  let i = 0;
  for (const km of RINGS_KM) {
    for (let direction = 0; direction < DIRECTIONS; direction++) {
      const bearing = (2 * Math.PI * direction) / DIRECTIONS;
      const rows = Math.round(((km * Math.cos(bearing)) / KM_PER_DEGREE) * ROWS_PER_DEGREE);
      const columns = Math.round(((km * Math.sin(bearing)) / (KM_PER_DEGREE * Math.cos(lat * RADIANS))) * grid.columnsPerDegree);
      offsets[i++] = rows * grid.columns + columns;
    }
  }
}
