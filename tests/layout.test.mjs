import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RATIOS, MAX_LEFT, MAX_RIGHT, MIN_LEFT, MIN_RIGHT, STACKED_BREAKPOINT,
  computeColumns, minCenterFor, parseStoredRatios, resizeSideToPixels,
} from "../dist/shared/layout.js";

test("default column widths scale proportionally across desktop window sizes and stay wider than legacy fixed sidebars", () => {
  const defaultWindow = computeColumns(1310, DEFAULT_RATIOS, true);
  assert.equal(defaultWindow.stacked, false);
  assert.ok(defaultWindow.leftPx > 220, `expected wider left sidebar at 1310px, got ${defaultWindow.leftPx}`);
  assert.ok(defaultWindow.rightPx > 350, `expected wider right sidebar at 1310px, got ${defaultWindow.rightPx}`);
  assert.ok(defaultWindow.centerPx >= 690, `expected spacious center at 1310px, got ${defaultWindow.centerPx}`);

  const largeWindow = computeColumns(1600, DEFAULT_RATIOS, true);
  assert.ok(largeWindow.leftPx > defaultWindow.leftPx);
  assert.ok(largeWindow.rightPx > defaultWindow.rightPx);
  assert.ok(largeWindow.centerPx > defaultWindow.centerPx);

  const compactWindow = computeColumns(950, DEFAULT_RATIOS, true);
  assert.ok(compactWindow.leftPx < defaultWindow.leftPx);
  assert.ok(compactWindow.rightPx < defaultWindow.rightPx);
  assert.ok(compactWindow.leftPx >= MIN_LEFT);
  assert.ok(compactWindow.rightPx >= MIN_RIGHT);
  assert.equal(compactWindow.leftPx + compactWindow.rightPx + compactWindow.centerPx, compactWindow.available);
});

test("shrinking the window preserves the relative proportion between left and right columns even when compressed", () => {
  const dragged = { left: 0.30, right: 0.45 };
  const wide = computeColumns(1400, dragged, true);
  const ratioWide = wide.leftPx / wide.rightPx;

  const narrow = computeColumns(800, dragged, true);
  const ratioNarrow = narrow.leftPx / narrow.rightPx;
  assert.ok(Math.abs(ratioWide - ratioNarrow) < 0.02, `expected proportional left/right ratio (${ratioWide} vs ${ratioNarrow})`);
  assert.ok(narrow.centerPx >= minCenterFor(narrow.available), `expected center to keep its minimum width, got ${narrow.centerPx}`);
  assert.equal(narrow.leftPx + narrow.rightPx + narrow.centerPx, narrow.available);
});

test("drag resizing updates the targeted column ratio, respects bounds, and preserves other column stability", () => {
  const start = computeColumns(1310, DEFAULT_RATIOS, true);
  const widenedLeft = resizeSideToPixels(1310, DEFAULT_RATIOS, true, "left", 320, start.rightPx);
  const afterLeft = computeColumns(1310, widenedLeft, true);
  assert.equal(afterLeft.leftPx, 320);
  assert.equal(afterLeft.rightPx, start.rightPx);

  // Subsequent viewport resize scales both columns proportionally to the new ratio.
  const resizedWindow = computeColumns(1000, widenedLeft, true);
  assert.ok(resizedWindow.leftPx < 320 && resizedWindow.leftPx > computeColumns(1000, DEFAULT_RATIOS, true).leftPx);

  // When compressed at 800px, dragging left narrower keeps right steady at its compressed width.
  const bigRatios = { left: 0.35, right: 0.40 };
  const compressed = computeColumns(800, bigRatios, true);
  const tweaked = resizeSideToPixels(800, bigRatios, true, "left", compressed.leftPx - 30, compressed.rightPx);
  const afterTweaked = computeColumns(800, tweaked, true);
  assert.equal(afterTweaked.leftPx, compressed.leftPx - 30);
  assert.equal(afterTweaked.rightPx, compressed.rightPx);

  // Extreme drag targets clamp cleanly.
  const clampedRight = resizeSideToPixels(1310, DEFAULT_RATIOS, true, "right", 9999, start.leftPx);
  assert.ok(computeColumns(1310, clampedRight, true).rightPx <= MAX_RIGHT);
  const clampedLeft = resizeSideToPixels(1310, DEFAULT_RATIOS, true, "left", 10, start.rightPx);
  assert.equal(computeColumns(1310, clampedLeft, true).leftPx, MIN_LEFT);
  assert.ok(computeColumns(1600, DEFAULT_RATIOS, true).leftPx <= MAX_LEFT);
});

test("two-column welcome layout and small stacked viewport layout behave cleanly", () => {
  const twoCol = computeColumns(1200, DEFAULT_RATIOS, false);
  assert.equal(twoCol.stacked, false);
  assert.equal(twoCol.rightPx, 0);
  assert.equal(twoCol.leftPx + twoCol.centerPx, twoCol.available);

  const stacked = computeColumns(STACKED_BREAKPOINT, DEFAULT_RATIOS, true);
  assert.equal(stacked.stacked, true);
});

test("stored workspace ratios sanitize invalid inputs", () => {
  assert.deepEqual(parseStoredRatios(null), DEFAULT_RATIOS);
  assert.deepEqual(parseStoredRatios("not-json"), DEFAULT_RATIOS);
  assert.deepEqual(parseStoredRatios(JSON.stringify({ left: 0.99, right: -1 })), { left: 0.55, right: 0.12 });
  assert.deepEqual(parseStoredRatios(JSON.stringify({ left: 0.24, right: 0.34 })), { left: 0.24, right: 0.34 });
});
