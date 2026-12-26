import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { readSmallestImage } from "../src/tiff.mjs";

const SHORT = 3;
const LONG = 4;

/** A TIFF like the source files: a full-size image in several blocks, whose data is absent, then a small one. */
function tinyTiff({ width, height, blockWidth, values, predictor = 3 }) {
  const raw = Buffer.alloc(blockWidth * height * 4);
  for (let y = 0; y < height; y++) {
    const row = raw.subarray(y * blockWidth * 4, (y + 1) * blockWidth * 4);
    for (let x = 0; x < width; x++) {
      const float = Buffer.alloc(4);
      float.writeFloatBE(values[y * width + x]);
      for (let byte = 0; byte < 4; byte++) row[byte * blockWidth + x] = float[byte];
    }
    for (let i = row.length - 1; i > 0; i--) row[i] -= row[i - 1];
  }
  const data = deflateSync(raw);
  const common = [[258, SHORT, 1, 32], [259, SHORT, 1, 8], [317, SHORT, 1, predictor]];
  const large = [[256, SHORT, 1, 1200], [257, SHORT, 1, 1200], ...common, [322, SHORT, 1, 512], [324, LONG, 9, 0], [325, LONG, 9, 0]];
  const directorySize = 2 + large.length * 12 + 4;
  const dataAt = 8 + 2 * directorySize;
  const small = [
    [256, SHORT, 1, width], [257, SHORT, 1, height], ...common,
    [322, SHORT, 1, blockWidth], [324, LONG, 1, dataAt], [325, LONG, 1, data.length],
  ];
  const head = Buffer.alloc(dataAt);
  head.write("II*\0", "latin1");
  head.writeUInt32LE(8, 4);
  [large, small].forEach((tags, n) => {
    const at = 8 + n * directorySize;
    head.writeUInt16LE(tags.length, at);
    tags.forEach(([tag, type, count, value], i) => {
      const entry = at + 2 + i * 12;
      head.writeUInt16LE(tag, entry);
      head.writeUInt16LE(type, entry + 2);
      head.writeUInt32LE(count, entry + 4);
      if (type === SHORT) head.writeUInt16LE(value, entry + 8);
      else head.writeUInt32LE(value, entry + 8);
    });
    head.writeUInt32LE(n === 0 ? at + directorySize : 0, at + directorySize - 4);
  });
  return Buffer.concat([head, data]);
}

const image = { width: 3, height: 2, blockWidth: 4, values: [0, 1.5, -430.25, 8848.5, 12, 0.1] };

test("reads the smallest image of a file", () => {
  const read = readSmallestImage(tinyTiff(image));
  assert.equal(read.width, 3);
  assert.equal(read.height, 2);
  assert.deepEqual(read.values, Float32Array.from(image.values));
});

test("refuses files it cannot read", () => {
  const file = tinyTiff(image);
  assert.throws(() => readSmallestImage(file.subarray(0, file.length - 1)), /ends before/);
  assert.throws(() => readSmallestImage(Buffer.from("<html>not found</html>")), /not a little-endian TIFF/);
  assert.throws(() => readSmallestImage(tinyTiff({ ...image, predictor: 2 })), /unexpected encoding/);
});
