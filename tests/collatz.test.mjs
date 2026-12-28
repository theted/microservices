import assert from "node:assert/strict";
import { test } from "node:test";
import { chainFrom, formatMs, MAX_SEED, parseSeed, step } from "../web/collatz.js";

test("one step halves an even number and makes an odd one 3n + 1", () => {
  assert.equal(step(6), 3);
  assert.equal(step(7), 22);
  assert.equal(step(9_038_141), 27_114_424);
});

test("27 takes 111 steps and climbs to 9,232", () => {
  const chain = chainFrom(27);
  assert.equal(chain.length - 1, 111);
  assert.equal(Math.max(...chain), 9232);
});

test("no seed the page accepts goes over 27,114,424", () => {
  let highest = 0;
  for (let seed = 1; seed <= MAX_SEED; seed++) for (const n of chainFrom(seed)) highest = Math.max(highest, n);
  assert.equal(highest, 27_114_424);
});

test("a seed is a whole number from 1 to 9,999", () => {
  assert.equal(parseSeed("27"), 27);
  assert.equal(parseSeed(" 9,663 "), 9663);
  assert.equal(parseSeed("9999"), 9999);
  for (const bad of ["", null, undefined, "0", "-27", "10000", "2.7", "1e3", "0x1b", "27abc", "<b>", "999999999999"]) {
    assert.equal(parseSeed(bad), null, String(bad));
  }
});

test("run times under a millisecond stay readable", () => {
  assert.deepEqual(
    [0.4231, 0.9, 0.996, 2.06, 9.96, 12.4, 370, 994.9, 996, 4999, 9960, 12000].map((ms) => formatMs(ms).replace("\u00a0", " ")),
    ["0.42 ms", "0.90 ms", "1.0 ms", "2.1 ms", "10 ms", "12 ms", "370 ms", "995 ms", "1.0 s", "5.0 s", "10 s", "12 s"],
  );
});
