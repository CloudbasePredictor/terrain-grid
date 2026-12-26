// Checks a built site: node src/check.mjs <folder of the version>
// Prints what it counted, and every kind of fault it found; ends with status 1 if there was one.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  columnsPerDegree, decodeHeights, FILE, FIRST_SOUTH, FLAT, indexPosition, LAST_SOUTH, ROWS_PER_DEGREE, STEP_M, UNKNOWN, VERSION,
} from "./format.mjs";
import { wrapLongitude } from "./tiles.mjs";

/** The index of the published v1. Another one means that land is missing or that the source has changed. */
const INDEX_SHA256 = "58e624a9d4048c8c46749a0b838a951b32e87be1f1a8a2fbadbd373e04330c55";
/** GitHub Pages takes sites up to 1 GB; the rest of the site and a later version need room as well. */
const MAX_BYTES = 500e6;
/** A Pages deployment must end within 10 minutes; one with 13,016 files is known to take less than one. */
const MAX_FILES = 13_000;
/** The shore of the Dead Sea and the top of Mount Everest, with some room. */
const LOWEST_M = -450;
const HIGHEST_M = 8850;

const MARGIN_KM = 10;
const KM_PER_DEGREE = 111.195;

/** Surfaces of lakes and an airfield: level ground, so that the mean of a grid block is the known height. */
const KNOWN_HEIGHTS = [
  { place: "Lake Geneva", lat: 46.45, lon: 6.55, height: 372 },
  { place: "Innsbruck airport", lat: 47.26, lon: 11.344, height: 581 },
  { place: "Lake Titicaca", lat: -15.9, lon: -69.4, height: 3812 },
  { place: "Dead Sea, below sea level", lat: 31.5, lon: 35.48, height: -430 },
  { place: "Lake Tagimoucia, Fiji, at the date line", lat: -16.8167, lon: -179.94, height: 823 },
  { place: "Mosvatn, Norway, south of the column change at 60 N", lat: 59.85, lon: 8.1, height: 919 },
  { place: "Tyrifjorden, Norway, north of the column change at 60 N", lat: 60.03, lon: 10.15, height: 63 },
];
const HEIGHT_TOLERANCE_M = 20;
const KNOWN_FLAT = { place: "Buenos Aires", lat: -34.6, lon: -58.4 };

const faults = [];
const fault = (text) => faults.push(text);

const folder = process.argv[2];
if (!folder) throw new Error("usage: node src/check.mjs <folder of the version>");

const cells = readIndex();
const indexed = checkFileList();
const { compared, marginHeights, coveredHeights } = checkFiles();
checkKnownPlaces();

console.log(`margins: ${compared} comparisons cover ${coveredHeights} of ${marginHeights} margin heights`);
console.log(`(${percent(coveredHeights, marginHeights)}; the others lie where no neighbour has a file)`);
if (faults.length > 0) {
  for (const text of faults.slice(0, 20)) console.error(`FAULT ${text}`);
  if (faults.length > 20) console.error(`... and ${faults.length - 20} more`);
  process.exit(1);
}
console.log("no fault found");

function percent(part, whole) {
  return `${((100 * part) / whole).toFixed(1)} %`;
}

function readIndex() {
  const text = readFileSync(join(folder, "index.json"), "utf8");
  const hash = createHash("sha256").update(text).digest("hex");
  if (hash !== INDEX_SHA256) fault(`index: SHA-256 ${hash} is not the one of the published version`);
  const index = JSON.parse(text);
  if (index.version !== VERSION) fault(`index: version ${index.version}`);
  if (index.cells.length !== 180 * 360) throw new Error(`index: ${index.cells.length} cells instead of ${180 * 360}`);
  for (let south = -90; south < 90; south++) {
    for (let west = -180; west < 180; west++) {
      const cell = index.cells[indexPosition(south, west)];
      const outside = south < FIRST_SOUTH || south > LAST_SOUTH;
      if (outside ? cell !== UNKNOWN : cell !== FILE && cell !== FLAT) fault(`index: "${cell}" for ${south}/${west}`);
    }
  }
  return index.cells;
}

/** Compares the files with the index both ways, and their number and size with the limits. */
function checkFileList() {
  const expected = new Set(["index.json"]);
  for (let south = FIRST_SOUTH; south <= LAST_SOUTH; south++) {
    for (let west = -180; west < 180; west++) {
      if (cells[indexPosition(south, west)] === FILE) expected.add(`${south}/${west}.json`);
    }
  }
  const found = new Set();
  let bytes = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const names = entry.isDirectory() ? readdirSync(join(folder, entry.name)).map((name) => `${entry.name}/${name}`) : [entry.name];
    for (const name of names) {
      found.add(name);
      bytes += statSync(join(folder, name)).size;
      if (!expected.has(name)) fault(`${name}: not in the index`);
    }
  }
  for (const name of expected) if (!found.has(name)) fault(`${name}: in the index, but missing`);
  if (found.size > MAX_FILES) fault(`${found.size} files, more than ${MAX_FILES}`);
  if (bytes > MAX_BYTES) fault(`${bytes} bytes, more than ${MAX_BYTES}`);
  console.log(`${found.size} files (limit ${MAX_FILES}), ${(bytes / 1e6).toFixed(1)} MB (limit ${MAX_BYTES / 1e6} MB)`);
  return new Set([...expected].filter((name) => found.has(name)));
}

/** Reads a file with its decoded heights; undefined when the cell has none or it is broken. */
function readCell(south, west) {
  const name = `${south}/${west}.json`;
  if (!indexed.has(name)) return undefined;
  try {
    const file = JSON.parse(readFileSync(join(folder, name), "utf8"));
    return { ...file, name, cellSouth: south, cellWest: west, steps: decodeHeights(file) };
  } catch (error) {
    fault(`${name}: ${error.message}`);
    return undefined;
  }
}

/** Checks every file on its own and against its neighbours. */
function checkFiles() {
  const counts = { compared: 0, marginHeights: 0, coveredHeights: 0 };
  let lowest = Infinity;
  let highest = -Infinity;
  const readRow = (south) => {
    const row = new Map();
    for (let west = -180; west < 180; west++) {
      const cell = readCell(south, west);
      if (!cell || !checkShape(cell)) continue;
      const range = checkRange(cell);
      lowest = Math.min(lowest, range.low);
      highest = Math.max(highest, range.high);
      row.set(west, cell);
    }
    return row;
  };
  // Three rows at a time: all files together would need about 1 GB of memory.
  let below = new Map();
  let row = readRow(FIRST_SOUTH);
  for (let south = FIRST_SOUTH; south <= LAST_SOUTH; south++) {
    const above = south < LAST_SOUTH ? readRow(south + 1) : new Map();
    for (const cell of row.values()) {
      const covered = new Uint8Array(cell.steps.length);
      for (const neighbours of [below, row, above]) {
        for (const shift of [-1, 0, 1]) {
          const other = neighbours.get(wrapLongitude(cell.cellWest + shift));
          if (other && other !== cell) counts.compared += compareOverlap(cell, other, shift, covered);
        }
      }
      counts.marginHeights += cell.steps.length - ROWS_PER_DEGREE * cell.columnsPerDegree;
      // Files overlap in their margins, and there each covers a strip of the other one's cell as well.
      counts.coveredHeights += countInMargin(cell, covered);
    }
    below = row;
    row = above;
  }
  console.log(`heights from ${lowest} to ${highest} m`);
  return counts;
}

/** Whether the file has the step of the format and covers its cell and the margin around it. */
function checkShape(cell) {
  const { name, cellSouth, cellWest } = cell;
  const nearestToPole = Math.max(Math.abs(cellSouth), Math.abs(cellSouth + 1));
  const marginLat = MARGIN_KM / KM_PER_DEGREE;
  const marginLon = Math.min(marginLat / Math.cos((nearestToPole * Math.PI) / 180), 1);
  const north = cell.south + (cell.rows - 1) / cell.rowsPerDegree;
  const east = cell.west + (cell.columns - 1) / cell.columnsPerDegree;
  const good =
    cell.stepM === STEP_M &&
    cell.rowsPerDegree === ROWS_PER_DEGREE &&
    cell.columnsPerDegree === columnsPerDegree(cellSouth) &&
    cell.south <= cellSouth - marginLat &&
    cell.west <= cellWest - marginLon &&
    north >= cellSouth + 1 + marginLat &&
    east >= cellWest + 1 + marginLon;
  if (!good) fault(`${name}: does not cover its cell and margin, or has another step`);
  return good;
}

function checkRange({ name, steps }) {
  let low = Infinity;
  let high = -Infinity;
  for (const step of steps) {
    if (step < low) low = step;
    if (step > high) high = step;
  }
  low *= STEP_M;
  high *= STEP_M;
  if (low < LOWEST_M || high > HIGHEST_M) fault(`${name}: heights from ${low} to ${high} m`);
  return { low, high };
}

/**
 * Compares the heights of `cell` with those of a neighbour, `shift` cells to the east, where both have some.
 * Marks them in `covered` and returns their number.
 */
function compareOverlap(cell, other, shift, covered) {
  const rowShift = Math.round((cell.south - other.south) * ROWS_PER_DEGREE);
  // Counted from the corner of `cell`, so that the date line makes no difference.
  const otherWest = other.west - other.cellWest + cell.cellWest + shift;
  const sameColumns = cell.columnsPerDegree === other.columnsPerDegree;
  // Beyond a change of the column width the margin was interpolated from the blocks of the other band.
  // Both sides are rounded to steps, so they may differ by one; the rest is for the rounded origin.
  const tolerance = sameColumns ? 0 : 1.01;
  let count = 0;
  let worst = 0;
  for (let row = 0; row < cell.rows; row++) {
    const otherRow = row + rowShift;
    if (otherRow < 0 || otherRow >= other.rows) continue;
    const lat = other.south + otherRow / ROWS_PER_DEGREE;
    if (!sameColumns && (lat < other.cellSouth || lat > other.cellSouth + 1)) continue;
    for (let column = 0; column < cell.columns; column++) {
      let x = (cell.west - otherWest + column / cell.columnsPerDegree) * other.columnsPerDegree;
      if (sameColumns) x = Math.round(x);
      const left = Math.floor(x);
      if (left < 0 || x > other.columns - 1) continue;
      const at = otherRow * other.columns + left;
      const share = x - left;
      const expected = share === 0 ? other.steps[at] : other.steps[at] * (1 - share) + other.steps[at + 1] * share;
      worst = Math.max(worst, Math.abs(cell.steps[row * cell.columns + column] - expected));
      covered[row * cell.columns + column] = 1;
      count++;
    }
  }
  if (worst > tolerance) fault(`${cell.name}: differs from ${other.name} by up to ${Math.round(worst * STEP_M)} m`);
  return count;
}

function countInMargin(cell, covered) {
  let count = 0;
  for (let row = 0; row < cell.rows; row++) {
    const lat = cell.south + row / ROWS_PER_DEGREE;
    const inRow = lat >= cell.cellSouth && lat < cell.cellSouth + 1;
    for (let column = 0; column < cell.columns; column++) {
      // The first column of a cell lies on its edge or east of it; the origin in the file is rounded.
      const lon = cell.west + column / cell.columnsPerDegree + 1e-6;
      const inside = inRow && lon >= cell.cellWest && lon < cell.cellWest + 1;
      if (!inside) count += covered[row * cell.columns + column];
    }
  }
  return count;
}

function checkKnownPlaces() {
  for (const { place, lat, lon, height } of KNOWN_HEIGHTS) {
    const cell = readCell(Math.floor(lat), Math.floor(lon));
    const built = cell && heightAt(cell, lat, lon);
    console.log(`${place}: ${built?.toFixed(0)} m, known ${height} m`);
    if (!(Math.abs(built - height) <= HEIGHT_TOLERANCE_M)) fault(`${place}: ${built} m instead of ${height} m`);
  }
  const { place, lat, lon } = KNOWN_FLAT;
  if (cells[indexPosition(Math.floor(lat), Math.floor(lon))] !== FLAT) fault(`${place}: not flat in the index`);
}

/** Height in metres between the four grid points around a place. */
function heightAt({ south, west, columns, steps, ...cell }, lat, lon) {
  const y = (lat - south) * cell.rowsPerDegree;
  const x = (lon - west) * cell.columnsPerDegree;
  const at = Math.floor(y) * columns + Math.floor(x);
  const up = y % 1;
  const right = x % 1;
  const lower = steps[at] * (1 - right) + steps[at + 1] * right;
  const upper = steps[at + columns] * (1 - right) + steps[at + columns + 1] * right;
  return cell.stepM * (lower * (1 - up) + upper * up);
}
