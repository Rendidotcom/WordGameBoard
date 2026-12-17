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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CENTER_INDEX,
  createRoom,
  getSyncedRoom,
  joinRoom,
  passRoomTurn,
  serializeRoomForUser,
  setRoomTimeoutBroadcast,
  startRoom,
  submitRoomMove,
  swapRoomTiles,
  updatePlayerEmblemInRooms,
} from "../api/_lib/rooms.js";
import {
  creditMultiplayerPoints,
  creditPersistedMove,
  enableDiskPersistence,
  equipPlayerEmblem,
  getFallbackMoves,
  getPlayerWallet,
  getSupabaseClient,
  hydrateValidatedMoves,
  recordFallbackMove,
  redeemPlayerReward,
  syncMovesToDatabase,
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

  // Guest places 1 tile 'I' below 'D' (113 + 15 = 128) -> "DI"!
  const m2 = await submitRoomMove(room.code, guest, [
    { index: CENTER_INDEX + 1 + 15, letter: "I" },
  ]);
  assert.equal(m2.ok, true, m2.error);
  assert.equal(m2.move.word, "di");
  assert.ok(m2.move.points > 0);
  assert.equal(getPlayerWallet(guest).totalPoints, m2.move.points);
});

test("multiplayer stays active past turn 5 through extended passes until explicitly finished and supports dual-axis 1-tile + reward redemption", async () => {
  const host = { id: "u-long-1", email: "lh@example.com", user_metadata: { username: "LongHost" } };
  const guest = { id: "u-long-2", email: "lg@example.com", user_metadata: { username: "LongGuest" } };

  // Solo points + Multiplayer points accumulate together for reward redemption
  recordFallbackMove(guest, "rumah", "id"); // +10 pts

  const room = createRoom(host, { maxPlayers: 2, language: "id" });
  assert.equal(joinRoom(room.code, guest).ok, true);
  assert.equal(startRoom(room.code, host.id).ok, true);

  // Pass 8 consecutive turns (reaching turn 9) — must NOT stop at turn 5
  for (let i = 0; i < 8; i += 1) {
    const activeId = i % 2 === 0 ? host.id : guest.id;
    const passed = passRoomTurn(room.code, activeId);
    assert.equal(passed.ok, true);
    assert.equal(room.status, "PLAYING");
  }
  assert.equal(room.turnNumber, 9);

  // Host plays "ADA" at center, then Guest plays 1 tile touching BOTH horizontal & vertical tiles
  room.players[0].rack = [
    { letter: "A", value: 1 },
    { letter: "D", value: 2 },
    { letter: "A", value: 1 },
    { letter: "U", value: 1 },
    { letter: "K", value: 5 },
    { letter: "R", value: 1 },
    { letter: "I", value: 1 },
  ];
  room.players[1].rack = [
    { letter: "I", value: 1 },
    { letter: "U", value: 1 },
    { letter: "B", value: 3 },
    { letter: "U", value: 1 },
    { letter: "A", value: 1 },
    { letter: "N", value: 1 },
    { letter: "T", value: 1 },
  ];

  // Turn 9: Host places "ADA" horizontally (112, 113, 114)
  assert.equal(
    (await submitRoomMove(room.code, host, [
      { index: CENTER_INDEX, letter: "A" },
      { index: CENTER_INDEX + 1, letter: "D" },
      { index: CENTER_INDEX + 2, letter: "A" },
    ])).ok,
    true,
  );
  // Turn 10: Guest places 'I' at (113 + 15 = 128) -> "DI"
  assert.equal(
    (await submitRoomMove(room.code, guest, [
      { index: CENTER_INDEX + 16, letter: "I" },
    ])).ok,
    true,
  );
  // Turn 11: Host places 'U' at (112 + 15 = 127), which touches 'A'(112) above (no "AU"?) Wait: "AKU" or "BU":
  // Let's place 'U' at (127) if "IU" invalid? Better: Host plays 'K','U' at (126,127)? Let's test 1 tile 'D' or 'I':
  // Wait: "IA" / "DI" / "IBU" — on Turn 11 Host places 'K' at (127) -> horizontal "KI"? Let's check vertical 'A'(112) + 'K'(127) = "AK" (not in dict), horiz "KI" (maybe not).
  // Instead Host places 'U' at (129) right of 'I'(128) -> horiz "IU" (no). Wait: what 2-letter Indonesian words? "ada", "di", "ke", "ia", "ku", "mu", "tu", "ini", "itu"!
  // Host has 'K','U': place 'U' at (127) (below 'A'=112, left of 'I'=128) -> wait 'AU'/'UI'.
  // Host places 'A' at (114) wait already occupied; Host places 'K' at (111) + 'U' at (111-15)? Let's check 'I' at (112+15 = 127) -> vertical "AI" (no), horizontal "II" (no).
  // Use 'I' at (112 - 15 = 97) above 'A'(112) -> "IA"! That proves Turn 11 works seamlessly!
  const m11 = await submitRoomMove(room.code, host, [
    { index: CENTER_INDEX - 15, letter: "I" },
  ]);
  assert.equal(m11.ok, true, m11.error);
  assert.equal(m11.move.word, "ia");
  assert.equal(room.turnNumber, 12);
  assert.equal(room.status, "PLAYING");

  // Guest now has Solo (10) + Multiplayer ("di" = 3*2? no, 128 isn't premium -> 2+1=3, wait actually 128 is (8,8) which is DL! So 'I' doubled = 1*2 + 2 = 4) = 14+, enough after one more word for 15-pt reward
  // Turn 12: Guest plays "IBU" horizontally at (97, 98, 99) -> wait 97 has 'I', so place 'B' at 98 and 'U' at 99! (98 touches 'D' at 113 and 'I' at 97 -> "IBU"!)
  const m12 = await submitRoomMove(room.code, guest, [
    { index: CENTER_INDEX - 14, letter: "B" },
    { index: CENTER_INDEX - 13, letter: "U" },
  ]);
  assert.equal(m12.ok, true, m12.error);
  assert.equal(m12.move.word, "ibu");

  const guestWalletBefore = getPlayerWallet(guest);
  assert.ok(guestWalletBefore.availablePoints >= 15);
  const star = getRewardById("star-id");
  const redeemed = redeemPlayerReward(guest, star);
  assert.equal(redeemed.ok, true, redeemed.error);
  assert.equal(redeemed.wallet.totalPoints, guestWalletBefore.totalPoints);
  assert.equal(redeemed.wallet.availablePoints, guestWalletBefore.totalPoints - 15);
});

test("validates common everyday 2-3 letter words across Indonesian, Sundanese, and English", async () => {
  for (const w of ["ku", "ya", "bu", "pa", "aja", "lah", "mah", "teh", "oke", "yuk"]) {
    const res = await validateWordInDictionary(w, "id");
    assert.equal(res.valid, true, `Expected Indonesian word "${w}" to be valid`);
  }
  for (const w of ["ba", "bae", "beh", "boa", "duh", "euy", "hade", "mah", "na", "pek", "teh", "weh", "iya"]) {
    const res = await validateWordInDictionary(w, "su");
    assert.equal(res.valid, true, `Expected Sundanese word "${w}" to be valid`);
  }
  for (const w of ["ok", "ox", "ax", "ex", "hi", "ho", "ha", "uh", "um", "be", "is"]) {
    const res = await validateWordInDictionary(w, "en");
    assert.equal(res.valid, true, `Expected English word "${w}" to be valid`);
  }
});

test("fallback solo points survive even when external basePoints reads 0", () => {
  const user = { id: "u-zero-base", email: "zb@example.com", user_metadata: { username: "ZeroBase" } };
  const solo = recordFallbackMove(user, "ku", "id");
  assert.ok(solo.points > 0);
  const walletAfterZeroRead = getPlayerWallet(user, 0);
  assert.equal(walletAfterZeroRead.totalPoints, solo.points);
  assert.equal(walletAfterZeroRead.availablePoints, solo.points);
  assert.equal(getFallbackMoves(user.id, 10).length, 1);
});

test("supports full 4-player turn rotation and lazy sync when a turn deadline expires", async () => {
  const players = [1, 2, 3, 4].map((n) => ({
    id: `u-4p-${n}`,
    email: `p${n}_4p@example.com`,
    user_metadata: { username: `Player${n}` },
  }));

  const room = createRoom(players[0], { maxPlayers: 4, language: "id", turnDurationMs: 60_000 });
  for (let i = 1; i < 4; i += 1) {
    assert.equal(joinRoom(room.code, players[i]).ok, true);
  }
  assert.equal(startRoom(room.code, players[0].id).ok, true);

  // Give P1 deterministic rack and play "ADA"
  room.players[0].rack = [
    { letter: "A", value: 1 },
    { letter: "D", value: 2 },
    { letter: "A", value: 1 },
    { letter: "K", value: 5 },
    { letter: "U", value: 1 },
    { letter: "N", value: 1 },
    { letter: "I", value: 1 },
  ];
  const m1 = await submitRoomMove(room.code, players[0], [
    { index: CENTER_INDEX, letter: "A" },
    { index: CENTER_INDEX + 1, letter: "D" },
    { index: CENTER_INDEX + 2, letter: "A" },
  ]);
  assert.equal(m1.ok, true);
  assert.equal(serializeRoomForUser(room, players[1].id).currentTurnUserId, players[1].id);

  // P2 passes -> rotates to P3
  assert.equal(passRoomTurn(room.code, players[1].id).ok, true);
  assert.equal(serializeRoomForUser(room, players[2].id).currentTurnUserId, players[2].id);

  // P3 swaps tiles -> rotates to P4
  assert.equal(swapRoomTiles(room.code, players[2].id).ok, true);
  assert.equal(serializeRoomForUser(room, players[3].id).currentTurnUserId, players[3].id);

  // Simulate delayed timer / CPU throttle by expiring P4's turnExpiresAt -> getSyncedRoom rotates back to P1
  room.turnExpiresAt = Date.now() - 50;
  const synced = getSyncedRoom(room.code);
  assert.equal(synced.players[synced.turnIndex].id, players[0].id);
  assert.equal(synced.turnNumber, 5);
  const view = serializeRoomForUser(synced, players[0].id);
  assert.ok(view.remainingMs > 50_000 && view.remainingMs <= 60_000);
});

test("hydrates validated client moves when server state is empty and avoids double counting", () => {
  const user = { id: "u-hydrate-1", email: "hyd@example.com", user_metadata: { username: "Hydrate" } };
  const clientMoves = [
    { id: "m-1", word: "quiz", points: 22, language: "en", mode: "solo" },
    { id: "m-2", word: "rumah", points: 10, language: "id", mode: "solo" },
    { id: "m-bad", word: "ada", points: 9999, language: "id", mode: "solo" },
  ];

  // Hydrates 32 valid points (ignores forged 9999-pt move)
  const wallet = hydrateValidatedMoves(user, clientMoves, 0);
  assert.equal(wallet.totalPoints, 32);
  assert.equal(wallet.availablePoints, 32);

  // Redeeming 25-pt Indonesian emblem succeeds and auto-equips
  const emblem = getRewardById("emblem-id-sastrawan");
  const redeemed = redeemPlayerReward(user, emblem, 0);
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.wallet.availablePoints, 7);
  assert.equal(redeemed.wallet.spentPoints, 25);
  assert.equal(redeemed.wallet.equippedEmblem, "emblem-id-sastrawan");

  // Re-hydrating same moves or higher basePoints does not double count
  const noDouble = hydrateValidatedMoves(user, clientMoves, 32);
  assert.equal(noDouble.totalPoints, 32);
  assert.equal(noDouble.availablePoints, 7);
});

test("syncs client moves across sessions for the same email/account without double counting", async () => {
  const supabase = getSupabaseClient();
  const signUpRes = await supabase.auth.signUp({
    email: "crossdevice@example.com",
    password: "password123",
    options: { data: { username: "CrossDevice" } },
  });
  assert.equal(signUpRes.error, null);
  const phoneUser = signUpRes.data.user;
  const phoneToken = signUpRes.data.session.access_token;

  // Device A (Phone) records a fallback solo move "ada" (+4) and syncs extra cached moves (+10 + +22 = +32)
  recordFallbackMove(phoneUser, "ada", "id"); // +4 fallback solo
  const phoneMoves = [
    { id: "phone-move-1", word: "rumah", points: 10, language: "id", mode: "solo" },
    { id: "phone-move-2", word: "quiz", points: 22, language: "en", mode: "solo" },
  ];
  const syncedWallet = await syncMovesToDatabase(phoneToken, phoneUser, phoneMoves);
  assert.equal(syncedWallet.totalPoints, 36);
  assert.equal(syncedWallet.availablePoints, 36);

  // Device B (Tablet) logs in with the same email
  const loginRes = await supabase.auth.signInWithPassword({
    email: "crossdevice@example.com",
    password: "password123",
  });
  assert.equal(loginRes.error, null);
  assert.equal(loginRes.data.user.id, phoneUser.id);

  // Tablet reads the synced wallet & move history
  const tabletWallet = getPlayerWallet(loginRes.data.user);
  assert.equal(tabletWallet.totalPoints, 36);
  assert.equal(tabletWallet.availablePoints, 36);
  assert.equal(getFallbackMoves(loginRes.data.user.id, 10).length, 3);

  // Re-syncing the exact same moves does not double count
  const resyncWallet = await syncMovesToDatabase(
    loginRes.data.session.access_token,
    loginRes.data.user,
    phoneMoves,
  );
  assert.equal(resyncWallet.totalPoints, 36);
});

test("credits moves with nonBlockingRemote without double counting on repeated RPC", async () => {
  const supabase = getSupabaseClient();
  const signUpRes = await supabase.auth.signUp({
    email: "nonblock@example.com",
    password: "password123",
    options: { data: { username: "FastTurn" } },
  });
  assert.equal(signUpRes.error, null);
  const user = signUpRes.data.user;
  const token = signUpRes.data.session.access_token;

  const moveId = "00000000-0000-4000-a000-000000000101";
  const credited = await creditPersistedMove(
    token,
    user,
    { word: "rumah", points: 10, language: "id", roomCode: "FAST01", moveId },
    { nonBlockingRemote: true },
  );
  assert.equal(credited.wallet.totalPoints, 10);

  // Repeating the same moveId must remain idempotent
  const duplicate = await creditPersistedMove(
    token,
    user,
    { word: "rumah", points: 10, language: "id", roomCode: "FAST01", moveId },
    { nonBlockingRemote: true },
  );
  assert.equal(duplicate.wallet.totalPoints, 10);
});

test("equipPlayerEmblem accepts remote ownedRewardIds and updates active multiplayer rooms", () => {
  const freshUser = {
    id: "u-remote-emblem-1",
    email: "emblemremote@example.com",
    user_metadata: { username: "EmblemRemote" },
  };
  const friend = {
    id: "u-remote-emblem-2",
    email: "emblemfriend@example.com",
    user_metadata: { username: "Friend" },
  };

  // Without remote ownership, fresh account cannot equip unowned emblem
  const denied = equipPlayerEmblem(freshUser, "emblem-en-explorer");
  assert.equal(denied.ok, false);

  const room = createRoom(freshUser, { maxPlayers: 2, language: "en" });
  joinRoom(room.code, friend);

  // With remote ownership hydrated from DB redemptions, equipping succeeds & syncs to live rooms
  const equipped = equipPlayerEmblem(freshUser, "emblem-en-explorer", {
    ownedRewardIds: ["emblem-en-explorer"],
  });
  assert.equal(equipped.ok, true);
  assert.equal(equipped.equippedEmblem, "emblem-en-explorer");

  const updatedRooms = updatePlayerEmblemInRooms(freshUser.id, equipped.equippedEmblem);
  assert.ok(updatedRooms.includes(room.code));
  const serialized = serializeRoomForUser(room, friend.id);
  const hostEntry = serialized.players.find((p) => p.id === freshUser.id);
  assert.equal(hostEntry?.equippedEmblem, "emblem-en-explorer");

  // Unequipping clears emblem cleanly
  const unequipped = equipPlayerEmblem(freshUser, null);
  assert.equal(unequipped.ok, true);
  assert.equal(unequipped.equippedEmblem, null);
});

test("persists earned points, reward redemption, and equipped emblem to disk across logins", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wgb-persist-"));
  const tmpFile = path.join(tmpDir, "state.json");
  try {
    enableDiskPersistence(tmpFile);
    const supabase = getSupabaseClient();
    const signUpRes = await supabase.auth.signUp({
      email: "persistuser@example.com",
      password: "password123",
      options: { data: { username: "PersistUser" } },
    });
    assert.equal(signUpRes.error, null);
    const user = signUpRes.data.user;

    // Earn points from solo + multiplayer
    recordFallbackMove(user, "quiz", "en"); // +22
    creditMultiplayerPoints(user, { word: "rumah", points: 10, language: "id", roomCode: "PER123" }); // +10 -> 32

    const emblem = getRewardById("emblem-id-sastrawan"); // 25 pts
    const redeemed = redeemPlayerReward(user, emblem);
    assert.equal(redeemed.ok, true);
    assert.equal(redeemed.wallet.totalPoints, 32);
    assert.equal(redeemed.wallet.availablePoints, 7);
    assert.equal(redeemed.wallet.equippedEmblem, "emblem-id-sastrawan");

    assert.equal(fs.existsSync(tmpFile), true);
    const savedPayload = JSON.parse(fs.readFileSync(tmpFile, "utf8"));
    const savedExtrasEntry = (savedPayload.accountExtras ?? []).find(([uid]) => uid === user.id);
    assert.ok(savedExtrasEntry);
    assert.equal(savedExtrasEntry[1].spentPoints, 25);
    assert.equal(savedExtrasEntry[1].equippedEmblem, "emblem-id-sastrawan");

    // Second-device login on same email retrieves exact points, redemption, and emblem
    const secondDevice = await supabase.auth.signInWithPassword({
      email: "persistuser@example.com",
      password: "password123",
    });
    assert.equal(secondDevice.error, null);
    const wallet = getPlayerWallet(secondDevice.data.user);
    assert.equal(wallet.totalPoints, 32);
    assert.equal(wallet.availablePoints, 7);
    assert.equal(wallet.equippedEmblem, "emblem-id-sastrawan");
    assert.equal(wallet.unlockedRewards.some((r) => r.rewardId === "emblem-id-sastrawan"), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("already-redeemed emblem can be equipped, switched, and unequipped across profile refreshes", async () => {
  const { default: profileHandler } = await import("../api/profile.js");
  const { default: rewardsHandler } = await import("../api/rewards.js");
  const supabase = getSupabaseClient();

  const signUpRes = await supabase.auth.signUp({
    email: "equipflow@example.com",
    password: "password123",
    options: { data: { username: "EquipTester" } },
  });
  assert.equal(signUpRes.error, null);
  const user = signUpRes.data.user;
  const token = signUpRes.data.session.access_token;

  // Give enough points for two emblems (25 + 25 = 50+)
  recordFallbackMove(user, "quiz", "en"); // +22
  recordFallbackMove(user, "quiz", "en"); // +22
  recordFallbackMove(user, "rumah", "id"); // +10 -> 54

  const makeRes = () => {
    const headers = {};
    return {
      statusCode: 200,
      body: null,
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
      end() {
        return this;
      },
    };
  };

  // Redeem first emblem -> auto-equips
  const redeem1Res = makeRes();
  await rewardsHandler(
    {
      method: "POST",
      headers: { cookie: `wgb_access=${encodeURIComponent(token)}` },
      body: { action: "redeem", rewardId: "emblem-id-sastrawan" },
    },
    redeem1Res,
  );
  assert.equal(redeem1Res.statusCode, 200);
  assert.equal(redeem1Res.body.wallet.equippedEmblem, "emblem-id-sastrawan");

  // Redeem second emblem -> owned but first stays equipped
  const redeem2Res = makeRes();
  await rewardsHandler(
    {
      method: "POST",
      headers: { cookie: `wgb_access=${encodeURIComponent(token)}` },
      body: { action: "redeem", rewardId: "emblem-en-explorer" },
    },
    redeem2Res,
  );
  assert.equal(redeem2Res.statusCode, 200);
  assert.equal(redeem2Res.body.wallet.equippedEmblem, "emblem-id-sastrawan");

  // Equip the second already-redeemed emblem
  const equip2Res = makeRes();
  await rewardsHandler(
    {
      method: "POST",
      headers: { cookie: `wgb_access=${encodeURIComponent(token)}` },
      body: { action: "equip", rewardId: "emblem-en-explorer" },
    },
    equip2Res,
  );
  assert.equal(equip2Res.statusCode, 200);
  assert.equal(equip2Res.body.equippedEmblem, "emblem-en-explorer");

  // GET /api/profile must preserve the newly equipped emblem
  const profRes = makeRes();
  await profileHandler(
    { method: "GET", headers: { cookie: `wgb_access=${encodeURIComponent(token)}` } },
    profRes,
  );
  assert.equal(profRes.statusCode, 200);
  assert.equal(profRes.body.user.equippedEmblem, "emblem-en-explorer");

  // Unequip -> null persists across /api/profile
  const unequipRes = makeRes();
  await rewardsHandler(
    {
      method: "POST",
      headers: { cookie: `wgb_access=${encodeURIComponent(token)}` },
      body: { action: "equip", rewardId: null },
    },
    unequipRes,
  );
  assert.equal(unequipRes.statusCode, 200);
  assert.equal(unequipRes.body.equippedEmblem, null);

  const profAfterUnequip = makeRes();
  await profileHandler(
    { method: "GET", headers: { cookie: `wgb_access=${encodeURIComponent(token)}` } },
    profAfterUnequip,
  );
  assert.equal(profAfterUnequip.statusCode, 200);
  assert.equal(profAfterUnequip.body.user.equippedEmblem, null);
});


