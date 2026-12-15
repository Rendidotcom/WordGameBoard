import { getProfile, logout, redeemReward } from "./auth.js";

const BOARD_SIZE = 15;
const CENTER = Math.floor(BOARD_SIZE / 2);
const RACK_SIZE = 7;
const LETTER_BAG = {
  A: [9, 1], B: [2, 3], C: [2, 3], D: [4, 2], E: [12, 1],
  F: [2, 4], G: [3, 2], H: [2, 4], I: [9, 1], J: [1, 8],
  K: [1, 5], L: [4, 1], M: [2, 3], N: [6, 1], O: [8, 1],
  P: [2, 3], Q: [1, 10], R: [6, 1], S: [4, 1], T: [6, 1],
  U: [4, 1], V: [2, 4], W: [2, 4], X: [1, 8], Y: [2, 4],
  Z: [1, 10],
};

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

const elements = {
  board: document.getElementById("board"),
  rack: document.getElementById("rack"),
  username: document.getElementById("user-name"),
  points: document.getElementById("user-points"),
  wordPreview: document.getElementById("word-preview"),
  wordPoints: document.getElementById("word-points"),
  submit: document.getElementById("submit-word"),
  clear: document.getElementById("clear-tiles"),
  shuffle: document.getElementById("shuffle-rack"),
  logout: document.getElementById("logout"),
  status: document.getElementById("status"),
  wordList: document.getElementById("word-list"),
  moveCount: document.getElementById("move-count"),
  turnBadge: document.getElementById("turn-badge"),
  rewardButtons: [...document.querySelectorAll(".reward-button")],
};

let profile;
let rack = [];
let tileBag = [];
let selectedRackIndex = null;
let boardTiles = new Map();
let moveNumber = 1;

function buildTileBag() {
  return Object.entries(LETTER_BAG).flatMap(([letter, [count, value]]) =>
    Array.from({ length: count }, () => ({ letter, value })),
  );
}

function drawTiles(count) {
  const tiles = [];
  for (let index = 0; index < count && tileBag.length; index += 1) {
    const randomIndex = Math.floor(Math.random() * tileBag.length);
    tiles.push(tileBag.splice(randomIndex, 1)[0]);
  }
  return tiles;
}

function showStatus(message, isError = true) {
  elements.status.textContent = message;
  elements.status.className = `status ${isError ? "error" : "success"}`;
}

function renderBoard() {
  elements.board.replaceChildren();

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let column = 0; column < BOARD_SIZE; column += 1) {
      const index = row * BOARD_SIZE + column;
      const tile = boardTiles.get(index);
      const square = document.createElement("button");
      const premium = PREMIUM_SQUARES.get(`${row}-${column}`);
      square.type = "button";
      square.className = "board-square";
      square.dataset.index = String(index);
      square.setAttribute("role", "gridcell");

      if (premium) {
        square.classList.add(`premium-${premium.toLowerCase()}`);
        square.textContent = premium;
        square.setAttribute("aria-label", `${premium} square, row ${row + 1}, column ${column + 1}`);
      } else {
        square.setAttribute("aria-label", `Empty square, row ${row + 1}, column ${column + 1}`);
      }

      if (row === CENTER && column === CENTER) {
        square.classList.add("center-square");
        square.textContent = "★";
      }

      if (tile) {
        square.classList.add("placed-tile");
        if (tile.isNew) square.classList.add("new-tile");
        square.innerHTML = `<span>${tile.letter}</span><small>${tile.value}</small>`;
        square.setAttribute("aria-label", `${tile.letter}, ${tile.value} points`);
      }

      square.addEventListener("click", () => handleBoardClick(index));
      elements.board.append(square);
    }
  }
}

function renderRack() {
  elements.rack.replaceChildren();
  rack.forEach((tile, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rack-tile";
    button.classList.toggle("selected", selectedRackIndex === index);
    button.innerHTML = `<span>${tile.letter}</span><small>${tile.value}</small>`;
    button.setAttribute("aria-label", `Select ${tile.letter}, ${tile.value} points`);
    button.addEventListener("click", () => {
      selectedRackIndex = selectedRackIndex === index ? null : index;
      renderRack();
      showStatus(selectedRackIndex === null ? "" : "Sekarang pilih kotak papan.");
    });
    elements.rack.append(button);
  });
}

function isAdjacentToPlacedTile(index) {
  const row = Math.floor(index / BOARD_SIZE);
  const column = index % BOARD_SIZE;
  return [
    [row - 1, column],
    [row + 1, column],
    [row, column - 1],
    [row, column + 1],
  ].some(([nextRow, nextColumn]) =>
    nextRow >= 0 &&
    nextRow < BOARD_SIZE &&
    nextColumn >= 0 &&
    nextColumn < BOARD_SIZE &&
    boardTiles.has(nextRow * BOARD_SIZE + nextColumn),
  );
}

function handleBoardClick(index) {
  const tile = boardTiles.get(index);
  if (tile?.isNew) {
    boardTiles.delete(index);
    rack.push(tile);
    selectedRackIndex = null;
    renderAll();
    return;
  }

  if (tile || selectedRackIndex === null) return;

  const isFirstMove = boardTiles.size === 0;
  if (isFirstMove && index !== CENTER * BOARD_SIZE + CENTER) {
    showStatus("Kata pertama harus melewati kotak bintang di tengah.");
    return;
  }
  if (!isFirstMove && !isAdjacentToPlacedTile(index)) {
    showStatus("Tile baru harus terhubung dengan tile yang sudah ada.");
    return;
  }

  const selectedTile = rack[selectedRackIndex];
  boardTiles.set(index, { ...selectedTile, isNew: true });
  rack.splice(selectedRackIndex, 1);
  selectedRackIndex = null;
  renderAll();
}

function getCandidate() {
  const newIndexes = [...boardTiles.entries()]
    .filter(([, tile]) => tile.isNew)
    .map(([index]) => index);

  if (!newIndexes.length) return null;

  const rows = new Set(newIndexes.map((index) => Math.floor(index / BOARD_SIZE)));
  const columns = new Set(newIndexes.map((index) => index % BOARD_SIZE));
  if (rows.size > 1 && columns.size > 1) {
    throw new Error("Tile baru harus sejajar dalam satu baris atau kolom.");
  }

  const horizontal = rows.size === 1;
  const coordinate = horizontal
    ? newIndexes.map((index) => index % BOARD_SIZE)
    : newIndexes.map((index) => Math.floor(index / BOARD_SIZE));
  const fixed = horizontal
    ? [...rows][0]
    : [...columns][0];
  const min = Math.min(...coordinate);
  const max = Math.max(...coordinate);

  let start = min;
  let end = max;
  while (start > 0 && boardTiles.has(horizontal
    ? fixed * BOARD_SIZE + start - 1
    : (start - 1) * BOARD_SIZE + fixed)) start -= 1;
  while (end < BOARD_SIZE - 1 && boardTiles.has(horizontal
    ? fixed * BOARD_SIZE + end + 1
    : (end + 1) * BOARD_SIZE + fixed)) end += 1;

  const indexes = Array.from({ length: end - start + 1 }, (_, offset) =>
    horizontal
      ? fixed * BOARD_SIZE + start + offset
      : (start + offset) * BOARD_SIZE + fixed,
  );

  if (indexes.some((index) => !boardTiles.has(index))) {
    throw new Error("Susunan tile harus berjejer tanpa celah.");
  }

  const word = indexes.map((index) => boardTiles.get(index).letter).join("");
  if (word.length < 2) throw new Error("Kata harus terdiri dari minimal 2 huruf.");
  return { word, indexes };
}

function updatePreview() {
  try {
    const candidate = getCandidate();
    if (!candidate) {
      elements.wordPreview.textContent = "-";
      elements.wordPoints.textContent = "0 poin";
      elements.submit.disabled = true;
      return;
    }

    elements.wordPreview.textContent = candidate.word;
    const points = candidate.indexes.reduce(
      (total, index) => total + boardTiles.get(index).value,
      0,
    );
    elements.wordPoints.textContent = `${points} poin dasar`;
    elements.submit.disabled = false;
  } catch (error) {
    elements.wordPreview.textContent = "-";
    elements.wordPoints.textContent = "Periksa susunan";
    elements.submit.disabled = true;
    showStatus(error.message);
  }
}

function renderAll() {
  renderBoard();
  renderRack();
  updatePreview();
}

function clearNewTiles() {
  for (const [index, tile] of boardTiles) {
    if (tile.isNew) {
      boardTiles.delete(index);
      rack.push(tile);
    }
  }
  selectedRackIndex = null;
  renderAll();
  showStatus("");
}

function shuffleRack() {
  for (let index = rack.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [rack[index], rack[randomIndex]] = [rack[randomIndex], rack[index]];
  }
  renderRack();
}

function renderHistory(moves) {
  elements.wordList.replaceChildren();
  elements.moveCount.textContent = `${moves.length} kata`;

  if (!moves.length) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "Belum ada kata. Mulai permainan!";
    elements.wordList.append(empty);
    return;
  }

  moves.forEach((move) => {
    const item = document.createElement("li");
    const date = new Date(move.created_at).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
    });
    item.innerHTML = `
      <span class="history-word">${move.word.toUpperCase()}</span>
      <span class="history-meta">${date}</span>
      <strong>+${move.points}</strong>
    `;
    elements.wordList.append(item);
  });
}

function renderRewards() {
  for (const button of elements.rewardButtons) {
    const reward = {
      badge: 50,
      theme: 100,
      voucher: 250,
    }[button.dataset.rewardId];
    button.disabled = !profile || profile.points < reward;
  }
}

async function claimReward(event) {
  const button = event.currentTarget;
  const rewardId = button.dataset.rewardId;
  button.disabled = true;
  button.textContent = "Memproses...";
  try {
    const data = await redeemReward(rewardId);
    profile.points = data.points;
    elements.points.textContent = data.points.toString();
    renderRewards();
    showStatus(`Selamat! ${data.reward.name} berhasil diambil.`, false);
  } catch (error) {
    showStatus(error.message);
  } finally {
    button.textContent = "Ambil hadiah";
    renderRewards();
  }
}

async function submitWord() {
  let candidate;
  try {
    candidate = getCandidate();
  } catch (error) {
    showStatus(error.message);
    return;
  }

  elements.submit.disabled = true;
  elements.submit.textContent = "Memeriksa...";
  try {
    const response = await fetch("/api/save-score", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ word: candidate.word }),
    });
    const data = await response.json().catch(() => ({
      error: "Server mengembalikan respons yang tidak valid",
    }));
    if (!response.ok) throw new Error(data.error || "Kata tidak dapat dikirim");

    for (const index of candidate.indexes) {
      boardTiles.get(index).isNew = false;
    }
    profile.points = data.points;
    elements.points.textContent = data.points.toString();
    rack.push(...drawTiles(RACK_SIZE - rack.length));
    moveNumber += 1;
    elements.turnBadge.textContent = `Giliran ${moveNumber}`;

    const profileData = await getProfile();
    profile = profileData.user;
    elements.points.textContent = profile.points.toString();
    renderHistory(profileData.moves);
    renderRewards();
    renderAll();
    showStatus(`${candidate.word.toUpperCase()} diterima! +${data.addedPoints} poin`, false);
  } catch (error) {
    showStatus(error.message);
    elements.submit.disabled = false;
  } finally {
    elements.submit.textContent = "Kirim kata";
  }
}

async function initialize() {
  try {
    const data = await getProfile();
    profile = data.user;
    elements.username.textContent = profile.username;
    elements.points.textContent = profile.points.toString();
    elements.turnBadge.textContent = `Giliran ${moveNumber}`;
    renderHistory(data.moves);
    renderRewards();
    tileBag = buildTileBag();
    rack = drawTiles(RACK_SIZE);
    renderAll();
  } catch {
    window.location.replace("login.html");
  }
}

elements.clear.addEventListener("click", clearNewTiles);
elements.shuffle.addEventListener("click", shuffleRack);
elements.submit.addEventListener("click", submitWord);
elements.rewardButtons.forEach((button) => {
  button.addEventListener("click", claimReward);
});
elements.logout.addEventListener("click", async () => {
  try {
    await logout();
  } finally {
    window.location.replace("login.html");
  }
});

initialize();
