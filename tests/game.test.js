import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeLanguage,
  validateWordInDictionary,
} from "../api/_lib/dictionaries.js";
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

test("normalizes supported vocabulary languages", () => {
  assert.equal(normalizeLanguage("id"), "id");
  assert.equal(normalizeLanguage("SU"), "su");
  assert.equal(normalizeLanguage("en"), "en");
  assert.equal(normalizeLanguage("fr"), "en");
});

test("validates Indonesian and Sundanese vocabulary", async () => {
  const idValid = await validateWordInDictionary("rumah", "id");
  assert.equal(idValid.valid, true);

  const idInvalid = await validateWordInDictionary("xyzqq", "id");
  assert.equal(idInvalid.valid, false);

  const suValid = await validateWordInDictionary("geulis", "su");
  assert.equal(suValid.valid, true);

  const suInvalid = await validateWordInDictionary("xyzqq", "su");
  assert.equal(suInvalid.valid, false);
});
