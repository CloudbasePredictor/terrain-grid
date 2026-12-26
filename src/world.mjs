// Builds the whole world: node src/world.mjs <source folder> <output folder>
// Writes <south>/<west>.json for each cell with enough relief, and index.json for all cells.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { cellGrid, needsFile, Source } from "./cell.mjs";
import { encodeCell, encodeIndex, FILE, FIRST_SOUTH, FLAT, indexPosition, LAST_SOUTH, UNKNOWN } from "./format.mjs";
import { readSmallestImage } from "./tiff.mjs";
import { cellKey, parseTileList, tileName } from "./tiles.mjs";

/** Rows of cells per job. Neighbouring rows share their tiles; short jobs keep all threads busy to the end. */
const ROWS_PER_JOB = 6;

if (isMainThread) await buildWorld(process.argv[2], process.argv[3]);
else buildRows(workerData.source, workerData.output);

async function buildWorld(source, output) {
  if (!source || !output) throw new Error("usage: node src/world.mjs <source folder> <output folder>");
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output); // Fails when it exists: files of an earlier build must not get into this one.

  const cells = new Array(180 * 360).fill(UNKNOWN);
  cells.fill(FLAT, indexPosition(FIRST_SOUTH, -180), indexPosition(LAST_SOUTH + 1, -180));
  const jobs = [];
  for (let south = FIRST_SOUTH; south <= LAST_SOUTH; south += ROWS_PER_JOB) {
    jobs.push({ from: south, to: Math.min(south + ROWS_PER_JOB - 1, LAST_SOUTH) });
  }

  let files = 0;
  const runWorker = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { source, output } });
      const giveJob = () => worker.postMessage(jobs.shift() ?? null);
      worker.on("message", (written) => {
        for (const { south, west } of written) cells[indexPosition(south, west)] = FILE;
        files += written.length;
        console.log(`${files} files, ${jobs.length} jobs waiting`);
        giveJob();
      });
      worker.on("error", reject);
      worker.on("exit", resolve);
      giveJob();
    });
  await Promise.all(Array.from({ length: availableParallelism() }, runWorker));
  writeFileSync(join(output, "index.json"), encodeIndex(cells.join("")));
  console.log(`done: ${files} files`);
}

/** In a worker: builds rows of cells until it gets null, and answers each job with the cells that have a file. */
function buildRows(folder, output) {
  const tiles = parseTileList(readFileSync(join(folder, "tileList.txt"), "utf8"));
  const source = new Source(new Set(tiles.map((tile) => cellKey(tile.lat, tile.lon))), (lat, lon) => {
    const file = join(folder, "tiles", `${tileName(lat, lon)}.head`);
    try {
      return readSmallestImage(readFileSync(file));
    } catch (error) {
      throw new Error(`cannot read the listed tile ${file}: ${error.message}`, { cause: error });
    }
  });
  parentPort.on("message", (job) => {
    if (!job) return parentPort.close();
    const written = [];
    for (let south = job.from; south <= job.to; south++) {
      source.forgetSouthOf(south - 1);
      for (let west = -180; west < 180; west++) {
        if (!source.hasLandNear(south, west)) continue;
        const grid = cellGrid(source, south, west);
        if (!needsFile(grid)) continue;
        mkdirSync(join(output, String(south)), { recursive: true });
        writeFileSync(join(output, String(south), `${west}.json`), encodeCell(grid));
        written.push({ south, west });
      }
    }
    parentPort.postMessage(written);
  });
}
