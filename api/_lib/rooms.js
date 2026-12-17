import crypto from "node:crypto";
import { moderateChatMessage } from "./chatModeration.js";
import { normalizeLanguage, validateWordInDictionary } from "./dictionaries.js";
import { LETTER_VALUES } from "./game.js";
import {
  creditPersistedMove,
  getOrCreateFallbackProfile,
  getPlayerWallet,
  recordMatchCompletion,
} from "./supabase.js";

export const BOARD_SIZE = 15;
export const CENTER_INDEX = Math.floor(BOARD_SIZE / 2) * BOARD_SIZE + Math.floor(BOARD_SIZE / 2);
export const RACK_SIZE = 7;
export const TURN_DURATION_MS = 60_000;
export const MAX_CONSECUTIVE_PASSES_PER_PLAYER = 10;

let onRoomTimeoutBroadcast = null;
export function setRoomTimeoutBroadcast(callback) {
  onRoomTimeoutBroadcast = typeof callback === "function" ? callback : null;
}

const PREMIUM_SQUARES = new Map([
  ["0-0", "TW"], ["0-7", "TW"], ["0-14", "TW"],
  ["7-0", "TW"], ["7-14", "TW"], ["14-0", "TW"],
  ["14-7", "TW"], ["14-14", "TW"],
  ["1-1", "DW"], ["2-2", "DW"], ["3-3", "DW"], ["4-4", "DW"],
  ["10-10", "DW"], ["11-11", "DW"], ["12-12", "DW"], ["13-13", "DW"],
  ["1-13", "DW"], ["2-12", "DW"], ["3-11", "DW"], ["4-10", "DW"],
  ["10-4", "DW"], ["11-3", "DW"], ["12-2", "DW"], ["13-1", "DW"],
  ["1-5", "TL"], ["1-9", "TL"], ["5-1", "TL"], ["5-5", "TL"],
  ["5-9", "TL"], ["5-13", "TL"], ["9-1", "TL"], ["9-5", "TL"],
  ["9-9", "TL"], ["9-13", "TL"], ["13-5", "TL"], ["13-9", "TL"],
  ["0-3", "DL"], ["0-11", "DL"], ["2-6", "DL"], ["2-8", "DL"],
  ["3-0", "DL"], ["3-7", "DL"], ["3-14", "DL"], ["6-2", "DL"],
  ["6-6", "DL"], ["6-8", "DL"], ["6-12", "DL"], ["7-3", "DL"],
  ["7-11", "DL"], ["8-2", "DL"], ["8-6", "DL"], ["8-8", "DL"],
  ["8-12", "DL"], ["11-0", "DL"], ["11-7", "DL"], ["11-14", "DL"],
  ["12-6", "DL"], ["12-8", "DL"], ["14-3", "DL"], ["14-11", "DL"],
]);

const BAG_DISTRIBUTIONS = {
  id: {
    A: 15, B: 4, C: 2, D: 4, E: 8, F: 1, G: 4, H: 3, I: 10, J: 2,
    K: 6, L: 4, M: 5, N: 8, O: 5, P: 4, Q: 1, R: 6, S: 6, T: 6,
    U: 8, V: 1, W: 2, X: 1, Y: 2, Z: 1,
  },
  en: {
    A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1,
    K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6,
    U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1,
  },
  su: {
    A: 16, B: 4, C: 3, D: 4, E: 11, F: 1, G: 6, H: 4, I: 9, J: 2,
    K: 6, L: 4, M: 4, N: 8, O: 5, P: 4, Q: 1, R: 6, S: 5, T: 5,
    U: 10, V: 1, W: 3, X: 1, Y: 3, Z: 1,
  },
};

const rooms = new Map();

function generateRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomUUID().slice(0, 6).toUpperCase();
}

function buildTileBag(language) {
  const dist = BAG_DISTRIBUTIONS[language] ?? BAG_DISTRIBUTIONS.id;
  const bag = [];
  for (const [letter, count] of Object.entries(dist)) {
    for (let i = 0; i < count; i += 1) {
      bag.push({ letter, value: LETTER_VALUES[letter] });
    }
  }
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

function drawTiles(bag, count) {
  const drawn = [];
  for (let i = 0; i < count && bag.length > 0; i += 1) {
    drawn.push(bag.pop());
  }
  return drawn;
}

function getPlayerDisplay(user) {
  const profile = getOrCreateFallbackProfile(user);
  const wallet = getPlayerWallet(user);
  return {
    id: user.id,
    email: user.email,
    username: profile.username,
    equippedEmblem: wallet.equippedEmblem,
  };
}

export function createRoom(
  hostUser,
  { maxPlayers = 2, language = "id", turnDurationMs = TURN_DURATION_MS } = {},
) {
  const clampedMax = [2, 3, 4].includes(Number(maxPlayers)) ? Number(maxPlayers) : 2;
  const lang = normalizeLanguage(language);
  const code = generateRoomCode();
  const hostDisplay = getPlayerDisplay(hostUser);
  const parsedDuration = Number(turnDurationMs);
  const effectiveDuration =
    Number.isFinite(parsedDuration) && parsedDuration >= 100
      ? Math.min(300_000, Math.round(parsedDuration))
      : TURN_DURATION_MS;

  const room = {
    code,
    hostId: hostUser.id,
    maxPlayers: clampedMax,
    language: lang,
    status: "LOBBY",
    board: new Map(),
    tileBag: [],
    players: [
      {
        id: hostDisplay.id,
        email: hostDisplay.email,
        username: hostDisplay.username,
        equippedEmblem: hostDisplay.equippedEmblem,
        score: 0,
        rack: [],
        connected: false,
        wordsCount: 0,
      },
    ],
    moves: [],
    chatMessages: [],
    chatRateLimits: new Map(),
    turnIndex: 0,
    turnNumber: 1,
    consecutivePasses: 0,
    turnDurationMs: effectiveDuration,
    turnStartedAt: null,
    turnExpiresAt: null,
    turnTimeoutHandle: null,
    lastNotice: null,
    winnerIds: [],
    createdAt: new Date().toISOString(),
  };

  rooms.set(code, room);
  return room;
}

export function getRoom(code) {
  if (typeof code !== "string") return null;
  return rooms.get(code.trim().toUpperCase()) ?? null;
}

export function listOpenRooms(userId) {
  const list = [];
  for (const room of rooms.values()) {
    const isMember = room.players.some((p) => p.id === userId);
    if (room.status === "LOBBY" || (room.status === "PLAYING" && isMember)) {
      list.push({
        code: room.code,
        language: room.language,
        maxPlayers: room.maxPlayers,
        playerCount: room.players.length,
        status: room.status,
        hostName: room.players[0]?.username ?? "Pemain",
        isMember,
      });
    }
  }
  return list.slice(-12).reverse();
}

export function joinRoom(code, user) {
  const room = getRoom(code);
  if (!room) return { ok: false, status: 404, error: "Ruang permainan tidak ditemukan" };

  const existing = room.players.find((p) => p.id === user.id);
  if (existing) {
    const display = getPlayerDisplay(user);
    existing.username = display.username;
    existing.equippedEmblem = display.equippedEmblem;
    return { ok: true, room };
  }

  if (room.status !== "LOBBY") {
    return { ok: false, status: 400, error: "Permainan di ruang ini sudah dimulai" };
  }
  if (room.players.length >= room.maxPlayers) {
    return { ok: false, status: 400, error: "Ruang permainan sudah penuh" };
  }

  const display = getPlayerDisplay(user);
  room.players.push({
    id: display.id,
    email: display.email,
    username: display.username,
    equippedEmblem: display.equippedEmblem,
    score: 0,
    rack: [],
    connected: false,
    wordsCount: 0,
  });
  return { ok: true, room };
}

export function setPlayerConnected(code, userId, connected) {
  const room = getRoom(code);
  if (!room) return null;
  const player = room.players.find((p) => p.id === userId);
  if (player) {
    player.connected = connected;
  }
  return room;
}

export function updatePlayerEmblemInRooms(userId, equippedEmblem) {
  const updatedRoomCodes = [];
  for (const room of rooms.values()) {
    const player = room.players.find((p) => p.id === userId);
    if (player && player.equippedEmblem !== equippedEmblem) {
      player.equippedEmblem = equippedEmblem ?? null;
      updatedRoomCodes.push(room.code);
    }
  }
  return updatedRoomCodes;
}

function clearTurnTimer(room) {
  if (room?.turnTimeoutHandle) {
    clearTimeout(room.turnTimeoutHandle);
    room.turnTimeoutHandle = null;
  }
}

function handleTurnTimeout(code, expectedTurnNumber, triggerBroadcast = true) {
  const room = getRoom(code);
  if (!room || room.status !== "PLAYING" || room.turnNumber !== expectedTurnNumber) {
    return;
  }

  const skippedPlayer = room.players[room.turnIndex];
  room.consecutivePasses += 1;

  const maxPasses = Math.max(20, room.players.length * MAX_CONSECUTIVE_PASSES_PER_PLAYER);
  if (room.consecutivePasses >= maxPasses) {
    finalizeRoom(room);
    room.lastNotice = {
      type: "finished_timeout",
      skippedUserId: skippedPlayer?.id ?? null,
      skippedUsername: skippedPlayer?.username ?? "Pemain",
      message: "Semua pemain melewatkan giliran berturut-turut. Pertandingan selesai.",
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
  } else {
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    room.turnNumber += 1;
    const nextPlayer = room.players[room.turnIndex];
    room.lastNotice = {
      type: "timeout",
      skippedUserId: skippedPlayer?.id ?? null,
      skippedUsername: skippedPlayer?.username ?? "Pemain",
      nextUserId: nextPlayer?.id ?? null,
      nextUsername: nextPlayer?.username ?? "Pemain",
      message: `Waktu ${skippedPlayer?.username ?? "Pemain"} habis (1 menit). Giliran dilanjutkan ke ${nextPlayer?.username ?? "Pemain"}.`,
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
    scheduleTurnTimer(room);
  }

  if (triggerBroadcast) {
    onRoomTimeoutBroadcast?.(room.code, room.lastNotice);
  }
}

export function syncExpiredRoomTurn(room, graceMs = 0) {
  if (!room || room.status !== "PLAYING" || !room.turnExpiresAt) return false;
  let advanced = false;
  let guard = 0;
  while (
    room.status === "PLAYING" &&
    room.turnExpiresAt &&
    Date.now() >= room.turnExpiresAt + graceMs &&
    guard < room.players.length + 2
  ) {
    guard += 1;
    advanced = true;
    handleTurnTimeout(room.code, room.turnNumber, false);
  }
  if (advanced) {
    onRoomTimeoutBroadcast?.(room.code, room.lastNotice);
  }
  return advanced;
}

export function getSyncedRoom(code, graceMs = 0) {
  const room = getRoom(code);
  if (room) {
    syncExpiredRoomTurn(room, graceMs);
  }
  return room;
}

function scheduleTurnTimer(room) {
  clearTurnTimer(room);
  if (!room || room.status !== "PLAYING") {
    if (room) {
      room.turnStartedAt = null;
      room.turnExpiresAt = null;
    }
    return;
  }
  const now = Date.now();
  room.turnStartedAt = now;
  room.turnExpiresAt = now + room.turnDurationMs;
  const expectedTurnNumber = room.turnNumber;
  room.turnTimeoutHandle = setTimeout(() => {
    handleTurnTimeout(room.code, expectedTurnNumber, true);
  }, room.turnDurationMs);
  if (typeof room.turnTimeoutHandle.unref === "function") {
    room.turnTimeoutHandle.unref();
  }
}

export function startRoom(code, userId) {
  const room = getRoom(code);
  if (!room) return { ok: false, status: 404, error: "Ruang permainan tidak ditemukan" };
  if (room.hostId !== userId) {
    return { ok: false, status: 403, error: "Hanya pembuat ruang yang dapat memulai permainan" };
  }
  if (room.players.length < 2) {
    return { ok: false, status: 400, error: "Minimal 2 pemain untuk memulai multiplayer" };
  }
  if (room.status === "PLAYING") {
    return { ok: true, room };
  }

  clearTurnTimer(room);
  room.board = new Map();
  room.tileBag = buildTileBag(room.language);
  room.moves = [];
  room.turnIndex = 0;
  room.turnNumber = 1;
  room.consecutivePasses = 0;
  room.winnerIds = [];
  room.status = "PLAYING";

  for (const player of room.players) {
    player.score = 0;
    player.wordsCount = 0;
    player.rack = drawTiles(room.tileBag, RACK_SIZE);
  }

  const firstPlayer = room.players[0];
  room.lastNotice = {
    type: "started",
    nextUserId: firstPlayer?.id ?? null,
    nextUsername: firstPlayer?.username ?? "Pemain",
    message: `Permainan dimulai! Giliran pertama: ${firstPlayer?.username ?? "Pemain"}.`,
    turnNumber: room.turnNumber,
    at: Date.now(),
  };
  scheduleTurnTimer(room);

  return { ok: true, room };
}

function isAdjacentToBoard(board, index) {
  const row = Math.floor(index / BOARD_SIZE);
  const col = index % BOARD_SIZE;
  return [
    [row - 1, col],
    [row + 1, col],
    [row, col - 1],
    [row, col + 1],
  ].some(
    ([r, c]) =>
      r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && board.has(r * BOARD_SIZE + c),
  );
}

function finalizeRoom(room) {
  clearTurnTimer(room);
  room.turnStartedAt = null;
  room.turnExpiresAt = null;
  room.status = "FINISHED";
  const topScore = Math.max(...room.players.map((p) => p.score));
  room.winnerIds = room.players.filter((p) => p.score === topScore).map((p) => p.id);
  for (const player of room.players) {
    recordMatchCompletion(player.id, room.winnerIds.includes(player.id));
  }
}

export async function submitRoomMove(code, user, placements, accessToken = null) {
  const room = getSyncedRoom(code, 1500);
  if (!room) return { ok: false, error: "Ruang permainan tidak ditemukan" };
  if (room.status !== "PLAYING") return { ok: false, error: "Permainan belum berlangsung" };

  const currentPlayer = room.players[room.turnIndex];
  if (!currentPlayer || currentPlayer.id !== user.id) {
    return { ok: false, error: "Sekarang bukan giliranmu" };
  }

  if (!Array.isArray(placements) || placements.length === 0) {
    return { ok: false, error: "Letakkan minimal 1 tile di papan" };
  }

  const seenIndexes = new Set();
  const normalizedPlacements = [];
  for (const entry of placements) {
    const index = Number(entry?.index);
    const letter = typeof entry?.letter === "string" ? entry.letter.trim().toUpperCase() : "";
    if (!Number.isInteger(index) || index < 0 || index >= BOARD_SIZE * BOARD_SIZE) {
      return { ok: false, error: "Posisi kotak tidak valid" };
    }
    if (!/^[A-Z]$/.test(letter)) {
      return { ok: false, error: "Huruf tile tidak valid" };
    }
    if (seenIndexes.has(index) || room.board.has(index)) {
      return { ok: false, error: "Kotak papan sudah terisi" };
    }
    seenIndexes.add(index);
    normalizedPlacements.push({ index, letter });
  }

  // Verify letters exist in player's server-held rack
  const availableRack = [...currentPlayer.rack];
  const consumedRackIndexes = [];
  for (const { letter } of normalizedPlacements) {
    const rackIdx = availableRack.findIndex(
      (tile, idx) => !consumedRackIndexes.includes(idx) && tile.letter === letter,
    );
    if (rackIdx === -1) {
      return { ok: false, error: `Huruf ${letter} tidak tersedia di rakmu` };
    }
    consumedRackIndexes.push(rackIdx);
  }

  const isFirstMove = room.board.size === 0;
  if (isFirstMove) {
    if (!seenIndexes.has(CENTER_INDEX)) {
      return { ok: false, error: "Kata pertama harus melewati kotak bintang tengah" };
    }
  } else {
    const connects = normalizedPlacements.some(({ index }) =>
      isAdjacentToBoard(room.board, index),
    );
    if (!connects) {
      return { ok: false, error: "Tile baru harus terhubung dengan tile yang sudah ada" };
    }
  }

  const rows = new Set(normalizedPlacements.map((p) => Math.floor(p.index / BOARD_SIZE)));
  const cols = new Set(normalizedPlacements.map((p) => p.index % BOARD_SIZE));
  if (rows.size > 1 && cols.size > 1) {
    return { ok: false, error: "Tile baru harus sejajar dalam satu baris atau kolom" };
  }

  const tempBoard = new Map(room.board);
  for (const { index, letter } of normalizedPlacements) {
    tempBoard.set(index, {
      letter,
      value: LETTER_VALUES[letter],
      placedBy: currentPlayer.username,
    });
  }

  const extractSpan = (useHorizontal) => {
    const coords = normalizedPlacements.map((p) =>
      useHorizontal ? p.index % BOARD_SIZE : Math.floor(p.index / BOARD_SIZE),
    );
    const fixed = useHorizontal ? [...rows][0] : [...cols][0];
    let start = Math.min(...coords);
    let end = Math.max(...coords);

    while (
      start > 0 &&
      tempBoard.has(useHorizontal ? fixed * BOARD_SIZE + start - 1 : (start - 1) * BOARD_SIZE + fixed)
    ) {
      start -= 1;
    }
    while (
      end < BOARD_SIZE - 1 &&
      tempBoard.has(useHorizontal ? fixed * BOARD_SIZE + end + 1 : (end + 1) * BOARD_SIZE + fixed)
    ) {
      end += 1;
    }

    const spanIndexes = Array.from({ length: end - start + 1 }, (_, offset) =>
      useHorizontal ? fixed * BOARD_SIZE + start + offset : (start + offset) * BOARD_SIZE + fixed,
    );
    const hasGap = spanIndexes.some((idx) => !tempBoard.has(idx));
    const spanWord = hasGap ? "" : spanIndexes.map((idx) => tempBoard.get(idx).letter).join("");
    return { spanIndexes, hasGap, spanWord };
  };

  let horizontal = rows.size === 1;
  let tryBothAxes = false;
  if (normalizedPlacements.length === 1) {
    const idx = normalizedPlacements[0].index;
    const r = Math.floor(idx / BOARD_SIZE);
    const c = idx % BOARD_SIZE;
    const hasHoriz =
      (c > 0 && tempBoard.has(r * BOARD_SIZE + c - 1)) ||
      (c < BOARD_SIZE - 1 && tempBoard.has(r * BOARD_SIZE + c + 1));
    const hasVert =
      (r > 0 && tempBoard.has((r - 1) * BOARD_SIZE + c)) ||
      (r < BOARD_SIZE - 1 && tempBoard.has((r + 1) * BOARD_SIZE + c));
    if (!hasHoriz && hasVert) {
      horizontal = false;
    } else if (hasHoriz && hasVert) {
      tryBothAxes = true;
    }
  }

  let { spanIndexes: lineIndexes, hasGap, spanWord: word } = extractSpan(horizontal);
  if (hasGap) {
    return { ok: false, error: "Susunan tile harus berjejer tanpa celah" };
  }
  if (word.length < 2 || word.length > 15) {
    return { ok: false, error: "Kata harus terdiri dari 2 sampai 15 huruf" };
  }

  let validation = await validateWordInDictionary(word, room.language);
  if (!validation.valid && tryBothAxes) {
    const alt = extractSpan(!horizontal);
    if (!alt.hasGap && alt.spanWord.length >= 2 && alt.spanWord.length <= 15) {
      const altValidation = await validateWordInDictionary(alt.spanWord, room.language);
      if (altValidation.valid) {
        lineIndexes = alt.spanIndexes;
        word = alt.spanWord;
        validation = altValidation;
      }
    }
  }
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  // Calculate score with Scrabble premium square multipliers for newly placed tiles
  let wordMultiplier = 1;
  let baseSum = 0;
  for (const idx of lineIndexes) {
    const tile = tempBoard.get(idx);
    let letterScore = tile.value;
    if (seenIndexes.has(idx)) {
      const r = Math.floor(idx / BOARD_SIZE);
      const c = idx % BOARD_SIZE;
      const premium = PREMIUM_SQUARES.get(`${r}-${c}`);
      if (premium === "DL") letterScore *= 2;
      else if (premium === "TL") letterScore *= 3;
      else if (premium === "DW" || (r === 7 && c === 7)) wordMultiplier *= 2;
      else if (premium === "TW") wordMultiplier *= 3;
    }
    baseSum += letterScore;
  }
  const earnedPoints = baseSum * wordMultiplier;

  // Commit board & rack updates
  room.board = tempBoard;
  const remainingRack = currentPlayer.rack.filter(
    (_, idx) => !consumedRackIndexes.includes(idx),
  );
  remainingRack.push(...drawTiles(room.tileBag, RACK_SIZE - remainingRack.length));
  currentPlayer.rack = remainingRack;
  currentPlayer.score += earnedPoints;
  currentPlayer.wordsCount += 1;
  room.consecutivePasses = 0;

  const createdAt = new Date().toISOString();
  const moveId = crypto.randomUUID();
  const moveRecord = {
    id: moveId,
    userId: currentPlayer.id,
    username: currentPlayer.username,
    word: word.toLowerCase(),
    points: earnedPoints,
    language: room.language,
    mode: "multiplayer",
    turnNumber: room.turnNumber,
    createdAt,
    created_at: createdAt,
  };
  room.moves.unshift(moveRecord);

  // Accumulate points into the player's personal account wallet immediately
  // without blocking the realtime turn transition on remote DB latency.
  const creditResult = await creditPersistedMove(
    accessToken,
    user,
    {
      word,
      points: earnedPoints,
      language: room.language,
      roomCode: room.code,
      moveId,
    },
    { nonBlockingRemote: true },
  );

  if (room.tileBag.length === 0 && currentPlayer.rack.length === 0) {
    finalizeRoom(room);
    room.lastNotice = null;
  } else {
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    room.turnNumber += 1;
    const nextPlayer = room.players[room.turnIndex];
    room.lastNotice = {
      type: "move",
      nextUserId: nextPlayer?.id ?? null,
      nextUsername: nextPlayer?.username ?? "Pemain",
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
    scheduleTurnTimer(room);
  }

  return {
    ok: true,
    room,
    move: moveRecord,
    personalMove: creditResult.move,
    personalWallet: creditResult.wallet,
  };
}

export function passRoomTurn(code, userId) {
  const room = getSyncedRoom(code, 1500);
  if (!room) return { ok: false, error: "Ruang permainan tidak ditemukan" };
  if (room.status !== "PLAYING") return { ok: false, error: "Permainan belum berlangsung" };

  const currentPlayer = room.players[room.turnIndex];
  if (!currentPlayer || currentPlayer.id !== userId) {
    return { ok: false, error: "Sekarang bukan giliranmu" };
  }

  room.consecutivePasses += 1;
  const maxPasses = Math.max(20, room.players.length * MAX_CONSECUTIVE_PASSES_PER_PLAYER);
  if (room.consecutivePasses >= maxPasses) {
    finalizeRoom(room);
    room.lastNotice = {
      type: "finished_pass",
      message: "Semua pemain melewatkan giliran. Pertandingan selesai.",
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
  } else {
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    room.turnNumber += 1;
    const nextPlayer = room.players[room.turnIndex];
    room.lastNotice = {
      type: "pass",
      skippedUserId: currentPlayer.id,
      skippedUsername: currentPlayer.username,
      nextUserId: nextPlayer?.id ?? null,
      nextUsername: nextPlayer?.username ?? "Pemain",
      message: `${currentPlayer.username} melewatkan giliran. Sekarang giliran ${nextPlayer?.username ?? "Pemain"}.`,
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
    scheduleTurnTimer(room);
  }
  return { ok: true, room };
}

export function swapRoomTiles(code, userId) {
  const room = getSyncedRoom(code, 1500);
  if (!room) return { ok: false, error: "Ruang permainan tidak ditemukan" };
  if (room.status !== "PLAYING") return { ok: false, error: "Permainan belum berlangsung" };

  const currentPlayer = room.players[room.turnIndex];
  if (!currentPlayer || currentPlayer.id !== userId) {
    return { ok: false, error: "Sekarang bukan giliranmu" };
  }
  if (room.tileBag.length === 0) {
    return { ok: false, error: "Kantong tile sudah kosong" };
  }

  const oldRack = [...currentPlayer.rack];
  room.tileBag.unshift(...oldRack);
  for (let i = room.tileBag.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [room.tileBag[i], room.tileBag[j]] = [room.tileBag[j], room.tileBag[i]];
  }
  currentPlayer.rack = drawTiles(room.tileBag, oldRack.length);
  room.consecutivePasses = 0;
  room.turnIndex = (room.turnIndex + 1) % room.players.length;
  room.turnNumber += 1;
  const nextPlayer = room.players[room.turnIndex];
  room.lastNotice = {
    type: "swap",
    skippedUserId: currentPlayer.id,
    skippedUsername: currentPlayer.username,
    nextUserId: nextPlayer?.id ?? null,
    nextUsername: nextPlayer?.username ?? "Pemain",
    message: `${currentPlayer.username} menukar tile. Sekarang giliran ${nextPlayer?.username ?? "Pemain"}.`,
    turnNumber: room.turnNumber,
    at: Date.now(),
  };
  scheduleTurnTimer(room);
  return { ok: true, room };
}

export function finishRoomEarly(code, userId) {
  const room = getRoom(code);
  if (!room) return { ok: false, error: "Ruang permainan tidak ditemukan" };
  if (room.hostId !== userId) {
    return { ok: false, error: "Hanya pembuat ruang yang dapat mengakhiri permainan" };
  }
  if (room.status === "PLAYING") {
    finalizeRoom(room);
    room.lastNotice = {
      type: "finished_early",
      message: "Pertandingan diakhiri oleh pembuat ruang.",
      turnNumber: room.turnNumber,
      at: Date.now(),
    };
  }
  return { ok: true, room };
}

export function addRoomChatMessage(code, user, rawText) {
  const room = getRoom(code);
  if (!room) return { ok: false, error: "Ruang permainan tidak ditemukan" };

  const player = room.players.find((p) => p.id === user.id);
  if (!player) {
    return { ok: false, error: "Bergabung ke ruang permainan terlebih dahulu" };
  }

  const now = Date.now();
  const recent = (room.chatRateLimits.get(user.id) ?? []).filter((ts) => now - ts < 10_000);
  const lastTs = recent[recent.length - 1] ?? 0;
  if (now - lastTs < 650 || recent.length >= 6) {
    return {
      ok: false,
      reason: "rate_limit",
      error: "Terlalu cepat mengirim pesan. Tunggu sebentar sebelum mengirim lagi.",
    };
  }

  const moderated = moderateChatMessage(rawText);
  if (!moderated.ok) {
    return {
      ok: false,
      reason: moderated.reason,
      error: moderated.error,
    };
  }

  recent.push(now);
  room.chatRateLimits.set(user.id, recent);

  const message = {
    id: crypto.randomUUID(),
    userId: player.id,
    username: player.username,
    equippedEmblem: player.equippedEmblem ?? null,
    text: moderated.text,
    createdAt: new Date(now).toISOString(),
  };

  room.chatMessages.push(message);
  if (room.chatMessages.length > 60) {
    room.chatMessages = room.chatMessages.slice(-60);
  }

  return { ok: true, room, message };
}

export function serializeRoomForUser(room, userId) {
  const boardEntries = [];
  for (const [index, tile] of room.board.entries()) {
    boardEntries.push({ index, ...tile });
  }

  const me = room.players.find((p) => p.id === userId);
  const now = Date.now();
  const remainingMs =
    room.status === "PLAYING" && room.turnExpiresAt
      ? Math.max(0, room.turnExpiresAt - now)
      : 0;
  return {
    code: room.code,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    language: room.language,
    status: room.status,
    board: boardEntries,
    bagCount: room.tileBag.length,
    turnIndex: room.turnIndex,
    turnNumber: room.turnNumber,
    turnDurationMs: room.turnDurationMs,
    turnStartedAt: room.turnStartedAt,
    turnExpiresAt: room.turnExpiresAt,
    remainingMs,
    serverNow: now,
    lastNotice: room.lastNotice,
    currentTurnUserId: room.players[room.turnIndex]?.id ?? null,
    players: room.players.map((p) => ({
      id: p.id,
      username: p.username,
      equippedEmblem: p.equippedEmblem,
      score: p.score,
      rackCount: p.rack.length,
      wordsCount: p.wordsCount,
      connected: p.connected,
    })),
    myRack: me ? me.rack.map((t) => ({ ...t })) : [],
    moves: room.moves.slice(0, 100),
    chatMessages: (room.chatMessages ?? []).slice(-60),
    winnerIds: room.winnerIds,
  };
}
