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
import { getRewardById } from "../api/_lib/rewards.js";
import {
  CENTER_INDEX,
  createRoom,
  joinRoom,
  passRoomTurn,
  serializeRoomForUser,
  setRoomTimeoutBroadcast,
  startRoom,
  submitRoomMove,
} from "../api/_lib/rooms.js";
import {
  creditMultiplayerPoints,
  getFallbackMoves,
  getPlayerWallet,
  recordFallbackMove,
  redeemPlayerReward,
} from "../api/_lib/supabase.js";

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

test("multiplayer room supports 3 players, turn order, and personal point accumulation", async () => {
  const p1 = { id: "u-mp-1", email: "p1@example.com", user_metadata: { username: "Andi" } };
  const p2 = { id: "u-mp-2", email: "p2@example.com", user_metadata: { username: "Budi" } };
  const p3 = { id: "u-mp-3", email: "p3@example.com", user_metadata: { username: "Citra" } };
  const p4 = { id: "u-mp-4", email: "p4@example.com", user_metadata: { username: "Dedi" } };

  const room = createRoom(p1, { maxPlayers: 3, language: "id" });
  assert.equal(room.maxPlayers, 3);
  assert.equal(joinRoom(room.code, p2).ok, true);
  assert.equal(joinRoom(room.code, p3).ok, true);
  assert.equal(joinRoom(room.code, p4).ok, false);

  const started = startRoom(room.code, p1.id);
  assert.equal(started.ok, true);

  // Force known rack letters for deterministic test
  room.players[0].rack = [
    { letter: "A", value: 1 },
    { letter: "D", value: 2 },
    { letter: "A", value: 1 },
    { letter: "R", value: 1 },
    { letter: "U", value: 1 },
    { letter: "M", value: 3 },
    { letter: "H", value: 4 },
  ];

  // Player 2 cannot move out of turn
  const wrongTurn = await submitRoomMove(room.code, p2, [
    { index: CENTER_INDEX, letter: "A" },
    { index: CENTER_INDEX + 1, letter: "D" },
  ]);
  assert.equal(wrongTurn.ok, false);

  // Player 1 plays "ADA" across center square
  const move = await submitRoomMove(room.code, p1, [
    { index: CENTER_INDEX, letter: "A" },
    { index: CENTER_INDEX + 1, letter: "D" },
    { index: CENTER_INDEX + 2, letter: "A" },
  ]);
  assert.equal(move.ok, true);
  assert.equal(move.move.word, "ada");
  assert.ok(move.move.points > 0);
  assert.ok(getPlayerWallet(p1).totalPoints >= move.move.points);

  // Turn advanced to player 2; serialized view hides p1 rack from p2
  const viewForP2 = serializeRoomForUser(room, p2.id);
  assert.equal(viewForP2.currentTurnUserId, p2.id);
  assert.equal(viewForP2.myRack.length, 7);

  assert.equal(passRoomTurn(room.code, p2.id).ok, true);
  assert.equal(serializeRoomForUser(room, p3.id).currentTurnUserId, p3.id);
});

test("rewards redemption deducts available points and keeps total lifetime points", () => {
  const user = { id: "u-rew-1", email: "rew@example.com", user_metadata: { username: "Sari" } };
  creditMultiplayerPoints(user, { word: "rumah", points: 20, language: "id" });

  const star = getRewardById("star-id");
  assert.ok(star);

  const redeemed = redeemPlayerReward(user, star);
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.wallet.totalPoints, 20);
  assert.equal(redeemed.wallet.availablePoints, 5);
  assert.equal(redeemed.wallet.spentPoints, 15);

  const duplicate = redeemPlayerReward(user, star);
  assert.equal(duplicate.ok, false);
});

test("accumulates both solo and multiplayer points without losing base points", () => {
  const user = { id: "u-acc-1", email: "acc@example.com", user_metadata: { username: "Rendi" } };
  const solo = recordFallbackMove(user, "rumah", "id");
  assert.equal(solo.wallet.totalPoints, 10);

  const mp = creditMultiplayerPoints(user, {
    word: "ada",
    points: 8,
    language: "id",
    roomCode: "ABC123",
  });
  assert.equal(mp.wallet.totalPoints, 18);
  assert.equal(mp.wallet.availablePoints, 18);
  assert.equal(getPlayerWallet(user).totalPoints, 18);
  assert.equal(getFallbackMoves(user.id, 10).length, 2);
});

test("automatically advances multiplayer turn when turn timer expires", async () => {
  const p1 = { id: "u-to-1", email: "t1@example.com", user_metadata: { username: "Raka" } };
  const p2 = { id: "u-to-2", email: "t2@example.com", user_metadata: { username: "Dina" } };
  const room = createRoom(p1, { maxPlayers: 2, language: "id", turnDurationMs: 120 });
  joinRoom(room.code, p2);

  let broadcastedNotice = null;
  setRoomTimeoutBroadcast((code, notice) => {
    if (code === room.code) broadcastedNotice = notice;
  });

  startRoom(room.code, p1.id);
  assert.equal(serializeRoomForUser(room, p1.id).currentTurnUserId, p1.id);

  await new Promise((resolve) => setTimeout(resolve, 220));
  setRoomTimeoutBroadcast(null);

  const afterTimeout = serializeRoomForUser(room, p2.id);
  assert.equal(afterTimeout.currentTurnUserId, p2.id);
  assert.equal(afterTimeout.turnNumber, 2);
  assert.equal(broadcastedNotice?.type, "timeout");
  assert.equal(broadcastedNotice?.nextUserId, p2.id);
});

test("supports 1-tile vertical word extension by joined player and credits dashboard wallet", async () => {
  const host = { id: "u-vext-1", email: "vh@example.com", user_metadata: { username: "HostV" } };
  const guest = { id: "u-vext-2", email: "vg@example.com", user_metadata: { username: "GuestV" } };

  const room = createRoom(host, { maxPlayers: 2, language: "id" });
  assert.equal(joinRoom(room.code, guest).ok, true);
  assert.equal(startRoom(room.code, host.id).ok, true);

  room.players[0].rack = [
    { letter: "A", value: 1 },
    { letter: "D", value: 2 },
    { letter: "A", value: 1 },
    { letter: "K", value: 5 },
    { letter: "I", value: 1 },
    { letter: "N", value: 1 },
    { letter: "U", value: 1 },
  ];
  room.players[1].rack = [
    { letter: "P", value: 3 },
    { letter: "I", value: 1 },
    { letter: "N", value: 1 },
    { letter: "A", value: 1 },
    { letter: "T", value: 1 },
    { letter: "U", value: 1 },
    { letter: "R", value: 1 },
  ];

  // Host plays "ADA" horizontally across center (112, 113, 114)
  const m1 = await submitRoomMove(room.code, host, [
    { index: CENTER_INDEX, letter: "A" },
    { index: CENTER_INDEX + 1, letter: "D" },
    { index: CENTER_INDEX + 2, letter: "A" },
  ]);
  assert.equal(m1.ok, true);
  assert.equal(m1.move.word, "ada");

  // Guest places 1 tile 'P' right above 'A' at (7-1, 7) = 97 to form vertical word "PA" or 'D' above/below:
  // Wait: let's check "AP" / "DA" / "DI": place 'I' below 'D' (113 + 15 = 128) -> "DI"!
  const m2 = await submitRoomMove(room.code, guest, [
    { index: CENTER_INDEX + 1 + 15, letter: "I" },
  ]);
  assert.equal(m2.ok, true, m2.error);
  assert.equal(m2.move.word, "di");
  assert.ok(m2.move.points > 0);
  assert.equal(getPlayerWallet(guest).totalPoints, m2.move.points);
});

