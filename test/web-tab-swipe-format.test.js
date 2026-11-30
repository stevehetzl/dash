import { test } from "node:test";
import assert from "node:assert/strict";
import { swipeAxis, dragOffset, swipeOutcome } from "../web/js/tab-swipe-format.js";

test("swipeAxis waits for movement, then needs horizontal to clearly win", () => {
  assert.equal(swipeAxis(5, -7), "pending");
  assert.equal(swipeAxis(20, 5), "horizontal");
  assert.equal(swipeAxis(-20, 10), "horizontal");
  assert.equal(swipeAxis(12, 10), "vertical");
  assert.equal(swipeAxis(2, 30), "vertical");
});

test("dragOffset follows the finger, rubber-banding toward a missing neighbor", () => {
  assert.equal(dragOffset(100, true, true), 100);
  assert.equal(dragOffset(100, false, true), 25);
  assert.equal(dragOffset(-100, true, false), -25);
  assert.equal(dragOffset(-100, true, true), -100);
});

test("swipeOutcome commits past a quarter of the width", () => {
  const base = { vx: 0, width: 400, hasPrev: true, hasNext: true };
  assert.equal(swipeOutcome({ ...base, dx: -120 }), "next");
  assert.equal(swipeOutcome({ ...base, dx: 120 }), "prev");
  assert.equal(swipeOutcome({ ...base, dx: -80 }), "back");
});

test("swipeOutcome commits a short flick the same way, not the other", () => {
  const base = { width: 400, hasPrev: true, hasNext: true };
  assert.equal(swipeOutcome({ ...base, dx: -30, vx: -0.8 }), "next");
  assert.equal(swipeOutcome({ ...base, dx: 30, vx: 0.8 }), "prev");
  assert.equal(swipeOutcome({ ...base, dx: -30, vx: 0.8 }), "back");
});

test("swipeOutcome springs back with no tab that way", () => {
  assert.equal(swipeOutcome({ dx: -300, vx: -1, width: 400, hasPrev: true, hasNext: false }), "back");
  assert.equal(swipeOutcome({ dx: 300, vx: 1, width: 400, hasPrev: false, hasNext: true }), "back");
});
