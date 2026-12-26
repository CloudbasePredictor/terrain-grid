// Downloads what the build needs of Copernicus GLO-90: node src/download.mjs <source folder>
// Of each tile only the start up to its smallest image is loaded: about 4 GB instead of 71 GB for the world.
// Run it again after an interruption: tiles that are already there are skipped.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIRST_SOUTH } from "./format.mjs";
import { smallestImage } from "./tiff.mjs";
import { parseTileList } from "./tiles.mjs";

const BUCKET = "https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com";
const REQUESTS_AT_A_TIME = 4;
const ATTEMPTS = 6;
const TIMEOUT_MS = 60_000;
/** Holds the whole wanted part of about half of the tiles; the others need a second request. */
const FIRST_BYTES = 120_000;

/** Loads a file, or its bytes from..to (inclusive), and tries again after 1, 2, 4, 8 and 16 seconds. */
async function load(path, from, to) {
  const headers = { "User-Agent": "terrain-grid" };
  if (to !== undefined) headers.Range = `bytes=${from}-${to}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${BUCKET}/${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status !== (headers.Range ? 206 : 200)) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === ATTEMPTS) throw new Error(`cannot load ${path}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
    }
  }
}

async function loadTile(name) {
  const path = `${name}/${name}.tif`;
  let bytes = await load(path, 0, FIRST_BYTES - 1);
  const image = smallestImage(bytes);
  const end = image.offset + image.bytes;
  if (end > bytes.length) bytes = Buffer.concat([bytes, await load(path, bytes.length, end - 1)]);
  if (bytes.length < end) throw new Error(`${path} ends too early`);
  return bytes.subarray(0, end);
}

const folder = process.argv[2];
if (!folder) throw new Error("usage: node src/download.mjs <source folder>");
mkdirSync(join(folder, "tiles"), { recursive: true });

const list = (await load("tileList.txt")).toString("utf8");
// The margin of the southernmost cells reaches one row further.
const tiles = parseTileList(list).filter((tile) => tile.lat >= FIRST_SOUTH - 1);
if (tiles.length === 0) throw new Error("the tile list is empty");
writeFileSync(join(folder, "tileList.txt"), list);

const missing = tiles.filter((tile) => !existsSync(join(folder, "tiles", `${tile.name}.head`)));
console.log(`${tiles.length} tiles, ${missing.length} to download`);
let next = 0;
let done = 0;
let bytes = 0;

async function work() {
  while (next < missing.length) {
    const { name } = missing[next++];
    const head = await loadTile(name);
    // Renamed only when complete, so that an interruption leaves no half tile under the final name.
    const file = join(folder, "tiles", `${name}.head`);
    writeFileSync(`${file}.part`, head);
    renameSync(`${file}.part`, file);
    bytes += head.length;
    if (++done % 1000 === 0) console.log(`${done} tiles, ${Math.round(bytes / 1e6)} MB`);
  }
}

// The first tile that cannot be loaded ends the run: without it, land would become sea.
await Promise.all(Array.from({ length: REQUESTS_AT_A_TIME }, work));
console.log(`done: ${done} tiles, ${Math.round(bytes / 1e6)} MB`);
