import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateScrabblePoints,
  normalizeWord,
} from "../api/_lib/game.js";
import { getReward, REWARDS } from "../api/_lib/rewards.js";

test("normalizes submitted words", () => {
  assert.equal(normalizeWord("  QuIz  "), "quiz");
});

test("calculates Scrabble letter values", () => {
  assert.equal(calculateScrabblePoints("quiz"), 22);
  assert.equal(calculateScrabblePoints("cat"), 5);
});

test("rejects invalid words", () => {
  assert.throws(() => calculateScrabblePoints("a"), /2-15/);
  assert.throws(() => calculateScrabblePoints("two words"), /2-15/);
});

test("provides server-side reward catalog", () => {
  assert.equal(REWARDS.length, 3);
  assert.deepEqual(getReward("badge"), {
    id: "badge",
    name: "Badge Pemula",
    cost: 50,
  });
  assert.equal(getReward("unknown"), null);
});
