// Reader for the smallest image inside a Copernicus GLO-90 file, and for nothing else:
// little-endian TIFF, one deflated block, 32-bit floats with the floating-point predictor.
import { inflateSync } from "node:zlib";

const TAG = { width: 256, height: 257, bits: 258, compression: 259, predictor: 317, blockWidth: 322, offset: 324, bytes: 325 };
const TYPE_SHORT = 3;
const DEFLATE = 8;
const FLOAT_PREDICTOR = 3;

/**
 * Finds the smallest image: { width, height, blockWidth, offset, bytes }.
 * The file lists its images from full size to smallest, all before the image data, so its start is enough.
 */
export function smallestImage(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0, true) !== 0x002a4949) throw new Error("not a little-endian TIFF");
  let tags;
  for (let at = view.getUint32(4, true); at !== 0; ) {
    const count = view.getUint16(at, true);
    tags = new Map();
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      // Only single values stand in the entry itself; no other ones are needed here.
      if (view.getUint32(entry + 4, true) !== 1) continue;
      const short = view.getUint16(entry + 2, true) === TYPE_SHORT;
      tags.set(view.getUint16(entry, true), short ? view.getUint16(entry + 8, true) : view.getUint32(entry + 8, true));
    }
    at = view.getUint32(at + 2 + count * 12, true);
  }
  const image = {};
  for (const [key, tag] of Object.entries(TAG)) {
    if (!tags?.has(tag)) throw new Error(`the smallest image has no single value for "${key}"`);
    image[key] = tags.get(tag);
  }
  const { bits, compression, predictor, ...rest } = image;
  if (bits !== 32 || compression !== DEFLATE || predictor !== FLOAT_PREDICTOR) {
    throw new Error(`unexpected encoding: ${bits} bits, compression ${compression}, predictor ${predictor}`);
  }
  return rest;
}

/** Heights of the smallest image: { width, height, values }, rows from north. */
export function readSmallestImage(file) {
  const { width, height, blockWidth, offset, bytes } = smallestImage(file);
  if (file.length < offset + bytes) throw new Error("the file ends before its smallest image does");
  const raw = inflateSync(file.subarray(offset, offset + bytes));
  const values = new Float32Array(width * height);
  const row = new Uint8Array(blockWidth * 4);
  const float = new DataView(new ArrayBuffer(4));
  for (let y = 0; y < height; y++) {
    // The predictor stores each byte as the difference to the one before it, over a whole row ...
    let sum = 0;
    for (let i = 0; i < row.length; i++) {
      sum = (sum + raw[y * row.length + i]) & 255;
      row[i] = sum;
    }
    // ... and the row holds first the highest bytes of all its floats, then the second ones, and so on.
    for (let x = 0; x < width; x++) {
      for (let byte = 0; byte < 4; byte++) float.setUint8(byte, row[byte * blockWidth + x]);
      values[y * width + x] = float.getFloat32(0);
    }
  }
  return { width, height, values };
}
