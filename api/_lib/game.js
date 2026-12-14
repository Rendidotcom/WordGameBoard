export const LETTER_VALUES = Object.freeze({
  A: 1,
  B: 3,
  C: 3,
  D: 2,
  E: 1,
  F: 4,
  G: 2,
  H: 4,
  I: 1,
  J: 8,
  K: 5,
  L: 1,
  M: 3,
  N: 1,
  O: 1,
  P: 3,
  Q: 10,
  R: 1,
  S: 1,
  T: 1,
  U: 1,
  V: 4,
  W: 4,
  X: 8,
  Y: 4,
  Z: 10,
});

export function normalizeWord(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function calculateScrabblePoints(word) {
  const normalized = normalizeWord(word);
  if (!/^[a-z]{2,15}$/.test(normalized)) {
    throw new Error("Word must contain 2-15 letters");
  }

  return [...normalized.toUpperCase()].reduce(
    (total, letter) => total + LETTER_VALUES[letter],
    0,
  );
}
