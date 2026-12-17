import { getProfile, logout, syncAccount } from "./auth.js?v=9";
import { createMultiplayerController } from "./multiplayer-ui.js?v=9";
import { createRewardsController, playCelebrationChime, playTileClickSound } from "./rewards-ui.js?v=9";

const BOARD_SIZE = 15;
const CENTER = Math.floor(BOARD_SIZE / 2);
const RACK_SIZE = 7;
const LANGUAGE_STORAGE_KEY = "wgb_language";

const LETTER_VALUES = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8,
  K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1,
  U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10,
};

const LANGUAGE_CONFIGS = {
  id: {
    label: "Bahasa Indonesia",
    bag: {
      A: 15, B: 4, C: 2, D: 4, E: 8, F: 1, G: 4, H: 3, I: 10, J: 2,
      K: 6, L: 4, M: 5, N: 8, O: 5, P: 4, Q: 1, R: 6, S: 6, T: 6,
      U: 8, V: 1, W: 2, X: 1, Y: 2, Z: 1,
    },
  },
  en: {
    label: "Bahasa Inggris",
    bag: {
      A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1,
      K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6,
      U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1,
    },
  },
  su: {
    label: "Basa Sunda",
    bag: {
      A: 16, B: 4, C: 3, D: 4, E: 11, F: 1, G: 6, H: 4, I: 9, J: 2,
      K: 6, L: 4, M: 4, N: 8, O: 5, P: 4, Q: 1, R: 6, S: 5, T: 5,
      U: 10, V: 1, W: 3, X: 1, Y: 3, Z: 1,
    },
  },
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
  accountSummaryBtn: document.getElementById("account-summary-btn"),
  accountPointsPill: document.getElementById("account-points-pill"),
  headerHistoryCount: document.getElementById("header-history-count"),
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
  languageOptions: document.getElementById("language-options"),
  userEmblemInline: document.getElementById("user-emblem-inline"),
  navLinks: document.querySelectorAll(".nav-link"),
  views: {
    solo: document.getElementById("view-solo"),
    multiplayer: document.getElementById("view-multiplayer"),
    dashboard: document.getElementById("view-dashboard"),
    rewards: document.getElementById("view-rewards"),
  },
};

const ACCOUNT_SNAPSHOT_PREFIX = "wgb_account_snapshot_v1_";

let profile;
let latestMoves = [];
let rack = [];
let tileBag = [];
let selectedRackIndex = null;
let boardTiles = new Map();
let moveNumber = 1;
let selectedLanguage = getSavedLanguage();
let activeView = "solo";
let mutationEpoch = 0;
let profileRequestSeq = 0;

function getSnapshotKey(userId) {
  return userId ? `${ACCOUNT_SNAPSHOT_PREFIX}${userId}` : null;
}

function loadAccountSnapshot(userId) {
  const key = getSnapshotKey(userId);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function saveAccountSnapshot(userObj, movesArr) {
  const key = getSnapshotKey(userObj?.id);
  if (!key) return;
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        totalPoints: Number(userObj.points ?? 0),
        spentPoints: Number(userObj.spentPoints ?? 0),
        unlockedRewards: Array.isArray(userObj.unlockedRewards) ? userObj.unlockedRewards : [],
        equippedEmblem: userObj.equippedEmblem ?? null,
        matchesPlayed: Number(userObj.matchesPlayed ?? 0),
        multiplayerWins: Number(userObj.multiplayerWins ?? 0),
        moves: Array.isArray(movesArr) ? movesArr.slice(0, 100) : [],
        updatedAt: Date.now(),
      }),
    );
  } catch {
    // Ignore storage access failures
  }
}

function dedupeAndSortMoves(...lists) {
  const byId = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const rawMove of list) {
      if (!rawMove?.id) continue;
      const normalized = {
        ...rawMove,
        word: String(rawMove.word ?? "").toLowerCase(),
        points: Number(rawMove.points ?? 0),
        created_at: rawMove.created_at || rawMove.createdAt || new Date().toISOString(),
      };
      const existing = byId.get(normalized.id);
      if (!existing) {
        byId.set(normalized.id, normalized);
      } else {
        byId.set(normalized.id, {
          ...existing,
          ...normalized,
          language: existing.language || normalized.language,
          mode: existing.mode || normalized.mode,
          room_code: existing.room_code || normalized.room_code,
        });
      }
    }
  }
  return [...byId.values()]
    .sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))
    .slice(0, 100);
}

function mergeUnlockedRewards(...lists) {
  const map = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (entry?.rewardId && !map.has(entry.rewardId)) {
        map.set(entry.rewardId, entry);
      }
    }
  }
  return [...map.values()];
}

function mergeAccountState(serverUser, serverMoves = []) {
  const userId = serverUser?.id || profile?.id;
  if (!userId) return;
  const sameInMemory = profile && profile.id === userId;
  const curProfile = sameInMemory ? profile : null;
  const curMoves = sameInMemory ? latestMoves : [];
  const snap = loadAccountSnapshot(userId);

  const totalPoints = Math.max(
    Number(serverUser?.points ?? 0),
    Number(curProfile?.points ?? 0),
    Number(snap?.totalPoints ?? 0),
  );
  const spentPoints = Math.max(
    Number(serverUser?.spentPoints ?? 0),
    Number(curProfile?.spentPoints ?? 0),
    Number(snap?.spentPoints ?? 0),
  );
  const availablePoints = Math.max(0, totalPoints - spentPoints);
  const unlockedRewards = mergeUnlockedRewards(
    serverUser?.unlockedRewards,
    curProfile?.unlockedRewards,
    snap?.unlockedRewards,
  );
  const ownedIds = new Set(unlockedRewards.map((r) => r.rewardId));
  let equippedEmblem = null;
  if (serverUser && "equippedEmblem" in serverUser) {
    if (
      serverUser.equippedEmblem &&
      (ownedIds.has(serverUser.equippedEmblem) || rewardsController.getCatalogItem(serverUser.equippedEmblem)?.category === "emblem")
    ) {
      equippedEmblem = serverUser.equippedEmblem;
      if (!ownedIds.has(equippedEmblem)) {
        unlockedRewards.push({
          rewardId: equippedEmblem,
          unlockedAt: new Date().toISOString(),
        });
      }
    } else if (serverUser.equippedEmblem === null) {
      equippedEmblem = null;
    }
  } else if (curProfile?.equippedEmblem && ownedIds.has(curProfile.equippedEmblem)) {
    equippedEmblem = curProfile.equippedEmblem;
  } else if (snap?.equippedEmblem && ownedIds.has(snap.equippedEmblem)) {
    equippedEmblem = snap.equippedEmblem;
  }

  profile = {
    ...(curProfile || {}),
    ...(serverUser || {}),
    id: userId,
    points: totalPoints,
    spentPoints,
    availablePoints,
    unlockedRewards,
    equippedEmblem,
    matchesPlayed: Math.max(
      Number(serverUser?.matchesPlayed ?? 0),
      Number(curProfile?.matchesPlayed ?? 0),
      Number(snap?.matchesPlayed ?? 0),
    ),
    multiplayerWins: Math.max(
      Number(serverUser?.multiplayerWins ?? 0),
      Number(curProfile?.multiplayerWins ?? 0),
      Number(snap?.multiplayerWins ?? 0),
    ),
  };

  latestMoves = dedupeAndSortMoves(curMoves, serverMoves, snap?.moves);
  saveAccountSnapshot(profile, latestMoves);
}

const rewardsController = createRewardsController({
  getMoves: () => latestMoves,
  onStatus: showStatus,
  onProfileRefresh: async (walletPatch = null) => {
    if (walletPatch) {
      applyWalletToProfile(walletPatch);
    }
    await refreshAccountAndViews();
  },
  onNavigateShop: () => switchView("rewards"),
});

function applyWalletToProfile(wallet = {}, options = {}) {
  if (!profile) return;
  mutationEpoch += 1;
  const snap = loadAccountSnapshot(profile.id);
  const addedMovePoints = Math.max(0, Number(options.addedMovePoints ?? 0));

  const nextTotal = Math.max(
    Number(wallet?.totalPoints ?? 0),
    Number(profile.points ?? 0) + addedMovePoints,
    Number(snap?.totalPoints ?? 0) + addedMovePoints,
  );
  const nextSpent = Math.max(
    Number(wallet?.spentPoints ?? 0),
    Number(profile.spentPoints ?? 0),
    Number(snap?.spentPoints ?? 0),
  );
  const nextUnlocked = mergeUnlockedRewards(
    wallet?.unlockedRewards,
    profile.unlockedRewards,
    snap?.unlockedRewards,
  );

  profile.points = nextTotal;
  profile.spentPoints = nextSpent;
  profile.availablePoints = Math.max(0, nextTotal - nextSpent);
  profile.unlockedRewards = nextUnlocked;
  if (wallet && "equippedEmblem" in wallet) {
    profile.equippedEmblem = wallet.equippedEmblem;
  }
  profile.matchesPlayed = Math.max(
    Number(wallet?.matchesPlayed ?? 0),
    Number(profile.matchesPlayed ?? 0),
    Number(snap?.matchesPlayed ?? 0),
  );
  profile.multiplayerWins = Math.max(
    Number(wallet?.multiplayerWins ?? 0),
    Number(profile.multiplayerWins ?? 0),
    Number(snap?.multiplayerWins ?? 0),
  );

  saveAccountSnapshot(profile, latestMoves);
  updateHeaderAccount();
  rewardsController.renderDashboard(profile, latestMoves);
  rewardsController.renderShop(profile);
}

function prependMove(move) {
  if (!move?.id) return false;
  const snap = profile?.id ? loadAccountSnapshot(profile.id) : null;
  const alreadyInMemory = latestMoves.some((m) => m.id === move.id);
  const alreadyInSnap = Boolean(snap?.moves?.some((m) => m.id === move.id));
  latestMoves = dedupeAndSortMoves([move], latestMoves, snap?.moves);
  if (profile) {
    saveAccountSnapshot(profile, latestMoves);
  }
  return !alreadyInMemory && !alreadyInSnap;
}

let scheduledRefreshTimer = null;
function scheduleAccountRefresh(delayMs = 300) {
  if (scheduledRefreshTimer) clearTimeout(scheduledRefreshTimer);
  scheduledRefreshTimer = setTimeout(() => {
    scheduledRefreshTimer = null;
    void refreshAccountAndViews();
  }, delayMs);
}

const multiplayerController = createMultiplayerController({
  getProfile: () => profile,
  onStatus: showStatus,
  getCatalogItem: rewardsController.getCatalogItem,
  onWalletUpdated: (wallet, move = null) => {
    mutationEpoch += 1;
    const isNewMove = move ? prependMove(move) : false;
    if (isNewMove || move) {
      renderHistory(latestMoves);
    }
    if (wallet || isNewMove) {
      applyWalletToProfile(wallet ?? {}, {
        addedMovePoints: isNewMove ? Number(move?.points ?? 0) : 0,
      });
    } else if (profile) {
      rewardsController.renderDashboard(profile, latestMoves);
    }
    scheduleAccountRefresh(350);
  },
});

function switchView(viewName) {
  if (!elements.views[viewName]) return;
  activeView = viewName;
  Object.entries(elements.views).forEach(([key, section]) => {
    if (section) section.hidden = key !== viewName;
  });
  elements.navLinks.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  showStatus("");
  if (viewName === "multiplayer") {
    multiplayerController.refreshOpenRooms();
    multiplayerController.syncCurrentRoom?.();
  } else if (viewName === "dashboard") {
    rewardsController.renderDashboard(profile, latestMoves);
    refreshAccountAndViews();
  } else if (viewName === "rewards") {
    rewardsController.renderShop(profile);
    refreshAccountAndViews();
  } else if (viewName === "solo") {
    refreshAccountAndViews();
  }
}

function flashHeaderPoints() {
  if (!elements.accountPointsPill) return;
  elements.accountPointsPill.classList.remove("points-flash");
  void elements.accountPointsPill.offsetWidth;
  elements.accountPointsPill.classList.add("points-flash");
  setTimeout(() => elements.accountPointsPill?.classList.remove("points-flash"), 700);
}

function updateHeaderAccount() {
  if (!profile) return;
  elements.username.textContent = profile.username;
  const available = profile.availablePoints ?? profile.points ?? 0;
  const prev = Number(elements.points.textContent || "0");
  elements.points.textContent = available.toString();
  if (available > prev) {
    flashHeaderPoints();
  }
  if (elements.headerHistoryCount) {
    elements.headerHistoryCount.textContent = `${latestMoves.length} kata`;
  }

  if (elements.userEmblemInline) {
    const equipped = rewardsController.getCatalogItem(profile.equippedEmblem);
    if (equipped) {
      elements.userEmblemInline.hidden = false;
      elements.userEmblemInline.textContent = equipped.symbol || "★";
      elements.userEmblemInline.style.background = equipped.accent || "#2948b8";
      elements.userEmblemInline.title = equipped.title;
    } else {
      elements.userEmblemInline.hidden = true;
    }
  }
}

async function refreshAccountAndViews() {
  const startEpoch = mutationEpoch;
  const reqSeq = ++profileRequestSeq;
  try {
    const data = await getProfile();
    if (reqSeq !== profileRequestSeq || startEpoch !== mutationEpoch) {
      return;
    }
    mergeAccountState(data?.user, data?.moves ?? []);
    updateHeaderAccount();
    renderHistory(latestMoves);
    rewardsController.renderDashboard(profile, latestMoves);
    rewardsController.renderShop(profile);
  } catch (error) {
    if (error?.status === 401) {
      showStatus("Sesi berakhir, mengarahkan ke halaman masuk...", true);
      setTimeout(() => window.location.replace("login.html"), 1000);
    }
    // Keep existing view if refresh fails transiently
  }
}

function getSavedLanguage() {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved && Object.hasOwn(LANGUAGE_CONFIGS, saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access failures
  }
  return "id";
}

function buildTileBag(language = selectedLanguage) {
  const bag = LANGUAGE_CONFIGS[language]?.bag ?? LANGUAGE_CONFIGS.en.bag;
  return Object.entries(bag).flatMap(([letter, count]) =>
    Array.from({ length: count }, () => ({
      letter,
      value: LETTER_VALUES[letter],
    })),
  );
}

function renderLanguageSelector() {
  if (!elements.languageOptions) return;
  const buttons = elements.languageOptions.querySelectorAll(".lang-button");
  buttons.forEach((button) => {
    const isActive = button.dataset.lang === selectedLanguage;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

function setLanguage(language) {
  if (!Object.hasOwn(LANGUAGE_CONFIGS, language) || language === selectedLanguage) {
    return;
  }

  for (const [index, tile] of boardTiles) {
    if (tile.isNew) {
      boardTiles.delete(index);
      rack.push(tile);
    }
  }

  selectedLanguage = language;
  selectedRackIndex = null;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Ignore storage access failures
  }

  tileBag = buildTileBag(selectedLanguage);
  rack = drawTiles(RACK_SIZE);
  renderLanguageSelector();
  renderAll();
  showStatus(
    `Kosa kata diganti ke ${LANGUAGE_CONFIGS[selectedLanguage].label}.`,
    false,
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

let statusTimer = null;
function showStatus(message, isError = true) {
  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }
  elements.status.textContent = message;
  elements.status.className = message ? `status ${isError ? "error" : "success"}` : "status";
  if (message) {
    statusTimer = setTimeout(() => {
      elements.status.textContent = "";
      elements.status.className = "status";
    }, isError ? 6000 : 4500);
  }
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
  elements.board?.classList.toggle("has-selected-tile", selectedRackIndex !== null);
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
  const hasSoundUnlock = (profile?.unlockedRewards ?? []).some(
    (r) => r.rewardId === "fun-sound-fanfare",
  );
  playTileClickSound(hasSoundUnlock);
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

  const extractAxis = (useHorizontal) => {
    const coordinate = useHorizontal
      ? newIndexes.map((index) => index % BOARD_SIZE)
      : newIndexes.map((index) => Math.floor(index / BOARD_SIZE));
    const fixed = useHorizontal
      ? [...rows][0]
      : [...columns][0];
    const min = Math.min(...coordinate);
    const max = Math.max(...coordinate);

    let start = min;
    let end = max;
    while (start > 0 && boardTiles.has(useHorizontal
      ? fixed * BOARD_SIZE + start - 1
      : (start - 1) * BOARD_SIZE + fixed)) start -= 1;
    while (end < BOARD_SIZE - 1 && boardTiles.has(useHorizontal
      ? fixed * BOARD_SIZE + end + 1
      : (end + 1) * BOARD_SIZE + fixed)) end += 1;

    const indexes = Array.from({ length: end - start + 1 }, (_, offset) =>
      useHorizontal
        ? fixed * BOARD_SIZE + start + offset
        : (start + offset) * BOARD_SIZE + fixed,
    );

    if (indexes.some((index) => !boardTiles.has(index))) {
      throw new Error("Susunan tile harus berjejer tanpa celah.");
    }

    const word = indexes.map((index) => boardTiles.get(index).letter).join("");
    return { word, indexes };
  };

  let horizontal = rows.size === 1;
  let checkBothAxes = false;
  if (newIndexes.length === 1) {
    const idx = newIndexes[0];
    const r = Math.floor(idx / BOARD_SIZE);
    const c = idx % BOARD_SIZE;
    const hasHoriz =
      (c > 0 && boardTiles.has(r * BOARD_SIZE + c - 1)) ||
      (c < BOARD_SIZE - 1 && boardTiles.has(r * BOARD_SIZE + c + 1));
    const hasVert =
      (r > 0 && boardTiles.has((r - 1) * BOARD_SIZE + c)) ||
      (r < BOARD_SIZE - 1 && boardTiles.has((r + 1) * BOARD_SIZE + c));
    if (!hasHoriz && hasVert) {
      horizontal = false;
    } else if (hasHoriz && hasVert) {
      checkBothAxes = true;
    }
  }

  const primary = extractAxis(horizontal);
  if (checkBothAxes) {
    const secondary = extractAxis(!horizontal);
    if (secondary.word.length > primary.word.length) {
      return secondary;
    }
  }
  return primary;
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
    if (candidate.word.length < 2) {
      elements.wordPoints.textContent = "Tambah 1 huruf lagi";
      elements.submit.disabled = true;
      return;
    }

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

    const wordSpan = document.createElement("span");
    wordSpan.className = "history-word";
    wordSpan.textContent = String(move.word ?? "").toUpperCase();

    const metaSpan = document.createElement("span");
    metaSpan.className = "history-meta";
    const langTag = move.language ? ` · ${String(move.language).toUpperCase()}` : "";
    metaSpan.textContent = `${date}${langTag}`;

    const pointsStrong = document.createElement("strong");
    pointsStrong.textContent = `+${move.points}`;

    item.append(wordSpan, metaSpan, pointsStrong);
    elements.wordList.append(item);
  });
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
      body: JSON.stringify({
        word: candidate.word,
        language: selectedLanguage,
      }),
    });
    const data = await response.json().catch(() => ({
      error: "Server mengembalikan respons yang tidak valid",
    }));
    if (response.status === 401) {
      showStatus("Sesi berakhir, mengarahkan ke halaman masuk...", true);
      setTimeout(() => window.location.replace("login.html"), 1000);
      return;
    }
    if (!response.ok) throw new Error(data.error || "Kata tidak dapat dikirim");

    for (const index of candidate.indexes) {
      boardTiles.get(index).isNew = false;
    }
    mutationEpoch += 1;
    const isNewMove = data.move ? prependMove(data.move) : false;
    if (isNewMove || data.move) {
      renderHistory(latestMoves);
    }
    applyWalletToProfile(
      data.wallet ?? {
        totalPoints: Number(data.points ?? profile?.points ?? 0),
        availablePoints: Number(data.availablePoints ?? data.points ?? profile?.availablePoints ?? 0),
      },
      { addedMovePoints: isNewMove ? Number(data.addedPoints ?? data.move?.points ?? 0) : 0 },
    );
    rack.push(...drawTiles(RACK_SIZE - rack.length));
    moveNumber += 1;
    elements.turnBadge.textContent = `Giliran ${moveNumber}`;

    await refreshAccountAndViews();
    renderAll();

    const hasSoundUnlock = (profile.unlockedRewards ?? []).some(
      (r) => r.rewardId === "fun-sound-fanfare",
    );
    playCelebrationChime(hasSoundUnlock);

    showStatus(
      `${candidate.word.toUpperCase()} (${LANGUAGE_CONFIGS[selectedLanguage].label}) diterima! +${data.addedPoints} poin`,
      false,
    );
  } catch (error) {
    showStatus(error.message);
    elements.submit.disabled = false;
  } finally {
    elements.submit.textContent = "Kirim kata";
  }
}

let lastAutoSyncSig = "";
async function syncPendingLocalMoves(serverUser, serverMoves = []) {
  if (!serverUser?.id || !latestMoves.length) return;
  const serverIds = new Set((serverMoves ?? []).map((m) => m.id));
  const hasUnsyncedMove = latestMoves.some((m) => m?.id && !serverIds.has(m.id));
  const serverPoints = Number(serverUser?.points ?? 0);
  const localPoints = Number(profile?.points ?? 0);
  if (!hasUnsyncedMove && serverPoints >= localPoints) return;

  const sig = `${serverUser.id}:${latestMoves.length}:${localPoints}:${serverPoints}`;
  if (sig === lastAutoSyncSig) return;
  lastAutoSyncSig = sig;

  try {
    const synced = await syncAccount(latestMoves);
    if (synced?.wallet) {
      applyWalletToProfile(synced.wallet);
    }
    if (Array.isArray(synced?.moves) && synced.moves.length) {
      latestMoves = dedupeAndSortMoves(latestMoves, synced.moves);
      saveAccountSnapshot(profile, latestMoves);
      renderHistory(latestMoves);
    }
  } catch {
    // Ignore transient sync failures; will retry on next refresh
  }
}

async function initialize() {
  try {
    const [data] = await Promise.all([
      getProfile(),
      rewardsController.loadCatalog(),
    ]);
    mergeAccountState(data.user, data.moves ?? []);
    updateHeaderAccount();
    elements.turnBadge.textContent = `Giliran ${moveNumber}`;
    renderLanguageSelector();
    renderHistory(latestMoves);
    rewardsController.renderDashboard(profile, latestMoves);
    rewardsController.renderShop(profile);
    tileBag = buildTileBag(selectedLanguage);
    rack = drawTiles(RACK_SIZE);
    renderAll();

    void syncPendingLocalMoves(data.user, data.moves ?? []);

    const roomParam = new URLSearchParams(window.location.search).get("room");
    if (roomParam) {
      switchView("multiplayer");
      await multiplayerController.joinRoomByCode(roomParam);
    }
  } catch {
    window.location.replace("login.html");
  }
}

elements.navLinks.forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.view) switchView(btn.dataset.view);
  });
});

elements.clear.addEventListener("click", clearNewTiles);
elements.shuffle.addEventListener("click", shuffleRack);
elements.submit.addEventListener("click", submitWord);
if (elements.languageOptions) {
  elements.languageOptions.addEventListener("click", (event) => {
    const button = event.target.closest(".lang-button");
    if (button?.dataset.lang) {
      setLanguage(button.dataset.lang);
    }
  });
}
elements.status?.addEventListener("click", () => showStatus(""));
elements.accountSummaryBtn?.addEventListener("click", () => switchView("dashboard"));
elements.logout.addEventListener("click", async () => {
  try {
    await logout();
  } finally {
    window.location.replace("login.html");
  }
});

initialize();
