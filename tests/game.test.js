import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateScrabblePoints,
  normalizeWord,
} from "../api/_lib/game.js";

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
