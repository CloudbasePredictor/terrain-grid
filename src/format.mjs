// The published format. Files under a published version never change; another format needs another version.

export const VERSION = 1;
/** Folder of the version, also the tag of its release. */
export const FOLDER = `v${VERSION}`;

export const ROWS_PER_DEGREE = 200;
export const STEP_M = 10;
/** Cells outside these south edges are "unknown": Antarctica is left out, and there is no land north of 84 N. */
export const FIRST_SOUTH = -60;
export const LAST_SOUTH = 83;

export const FILE = "#";
export const FLAT = ".";
export const UNKNOWN = "?";

/** Columns per degree of a cell. The source has fewer columns towards the poles and the grid follows it. */
export function columnsPerDegree(south) {
  const fromEquator = south >= 0 ? south : -south - 1;
  if (fromEquator < 50) return 150;
  if (fromEquator < 60) return 100;
  if (fromEquator < 70) return 75;
  if (fromEquator < 80) return 50;
  return 30;
}

/** Position of a cell in the index: rows from 90 S, each from 180 W. */
export const indexPosition = (south, west) => (south + 90) * 360 + west + 180;

export const encodeIndex = (cells) => `{"version": ${VERSION}, "cells": "${cells}"}`;

// One character per height: the change in steps against the neighbour, code 79 for no change.
// Larger changes, and the one that would be a backslash in JSON, take "~" and two characters.
const NO_CHANGE = 79;
const LARGEST_SHORT = 44;
const BACKSLASH = 92;
const LONG = "~";
const LONG_BASE = 55;
const LONG_SHIFT = 2000;
const LONG_FIRST = 35;

function encodeChange(change) {
  const code = change + NO_CHANGE;
  if (Math.abs(change) <= LARGEST_SHORT && code !== BACKSLASH) return String.fromCharCode(code);
  const shifted = change + LONG_SHIFT;
  return LONG + String.fromCharCode(LONG_FIRST + Math.floor(shifted / LONG_BASE), LONG_FIRST + (shifted % LONG_BASE));
}

/** The neighbour a height is compared with: the one below it, in the first row the one to the left. */
const neighbour = (steps, i, columns) => (i >= columns ? steps[i - columns] : i > 0 ? steps[i - 1] : 0);

/** Text of one file. `grid`: { south, west, columnsPerDegree, rows, columns, heights in metres }. */
export function encodeCell(grid) {
  const steps = Int32Array.from(grid.heights, (height) => Math.round(height / STEP_M));
  let text = "";
  for (let i = 0; i < steps.length; i++) text += encodeChange(steps[i] - neighbour(steps, i, grid.columns));
  return JSON.stringify({
    south: Number(grid.south.toFixed(7)),
    west: Number(grid.west.toFixed(7)),
    rowsPerDegree: ROWS_PER_DEGREE,
    columnsPerDegree: grid.columnsPerDegree,
    rows: grid.rows,
    columns: grid.columns,
    stepM: STEP_M,
    heights: text,
  });
}

/** Heights of a parsed file in steps of `stepM` metres, rows from south, columns from west. */
export function decodeHeights({ rows, columns, heights: text }) {
  const steps = new Int16Array(rows * columns);
  let at = 0;
  for (let i = 0; i < steps.length; i++) {
    let change = text.charCodeAt(at++) - NO_CHANGE;
    if (text[at - 1] === LONG) {
      change = (text.charCodeAt(at) - LONG_FIRST) * LONG_BASE + text.charCodeAt(at + 1) - LONG_FIRST - LONG_SHIFT;
      at += 2;
    }
    steps[i] = neighbour(steps, i, columns) + change;
  }
  if (at !== text.length) throw new Error(`${text.length} characters, but ${steps.length} heights need ${at}`);
  return steps;
}
