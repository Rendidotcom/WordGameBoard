import { apiRequest } from "./auth.js";
import { playCelebrationChime } from "./rewards-ui.js";

const BOARD_SIZE = 15;
const CENTER = Math.floor(BOARD_SIZE / 2);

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

const LANG_NAMES = {
  id: "Bahasa Indonesia",
  en: "Bahasa Inggris",
  su: "Basa Sunda",
};

export function createMultiplayerController({
  getProfile,
  onStatus,
  onWalletUpdated,
}) {
  let selectedMaxPlayers = 2;
  let selectedLang = "id";
  let currentRoom = null;
  let socket = null;
  let reconnectTimer = null;
  let localPlacements = new Map(); // index -> { letter, value }
  let localRack = [];
  let selectedRackIdx = null;

  const els = {
    lobbyView: document.getElementById("mp-lobby-view"),
    roomView: document.getElementById("mp-room-view"),
    createForm: document.getElementById("mp-create-form"),
    playerCountRow: document.getElementById("mp-player-count"),
    langSelectRow: document.getElementById("mp-language-select"),
    joinForm: document.getElementById("mp-join-form"),
    joinCodeInput: document.getElementById("mp-join-code"),
    openRoomsList: document.getElementById("mp-open-rooms"),
    refreshRoomsBtn: document.getElementById("mp-refresh-rooms"),
    roomMeta: document.getElementById("mp-room-meta"),
    roomCodeDisplay: document.getElementById("mp-room-code-display"),
    copyInviteBtn: document.getElementById("mp-copy-invite"),
    leaveRoomBtn: document.getElementById("mp-leave-room"),
    waitingBanner: document.getElementById("mp-waiting-banner"),
    waitingText: document.getElementById("mp-waiting-text"),
    startGameBtn: document.getElementById("mp-start-game"),
    finishedBanner: document.getElementById("mp-finished-banner"),
    winnerTitle: document.getElementById("mp-winner-title"),
    winnerSubtitle: document.getElementById("mp-winner-subtitle"),
    rematchBtn: document.getElementById("mp-rematch-btn"),
    board: document.getElementById("mp-board"),
    turnLabel: document.getElementById("mp-turn-label"),
    bagCount: document.getElementById("mp-bag-count"),
    playersList: document.getElementById("mp-players-list"),
    rack: document.getElementById("mp-rack"),
    shuffleRackBtn: document.getElementById("mp-shuffle-rack"),
    wordPreview: document.getElementById("mp-word-preview"),
    wordPoints: document.getElementById("mp-word-points"),
    clearBtn: document.getElementById("mp-clear-tiles"),
    submitBtn: document.getElementById("mp-submit-word"),
    passBtn: document.getElementById("mp-pass-turn"),
    swapBtn: document.getElementById("mp-swap-tiles"),
    endEarlyBtn: document.getElementById("mp-end-early"),
    moveLog: document.getElementById("mp-move-log"),
  };

  function syncLobbySegmentedControls() {
    els.playerCountRow?.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.count) === selectedMaxPlayers);
    });
    els.langSelectRow?.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lang === selectedLang);
    });
  }

  els.playerCountRow?.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    selectedMaxPlayers = Number(btn.dataset.count) || 2;
    syncLobbySegmentedControls();
  });

  els.langSelectRow?.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    selectedLang = btn.dataset.lang || "id";
    syncLobbySegmentedControls();
  });

  async function refreshOpenRooms() {
    if (!els.openRoomsList) return;
    try {
      const data = await apiRequest("/api/rooms");
      const rooms = data.rooms ?? [];
      els.openRoomsList.replaceChildren();
      if (!rooms.length) {
        const li = document.createElement("li");
        li.className = "empty-state";
        li.textContent = "Belum ada ruang terbuka. Buat ruang baru untuk mulai!";
        els.openRoomsList.append(li);
        return;
      }

      rooms.forEach((room) => {
        const li = document.createElement("li");
        li.className = "open-room-item";

        const info = document.createElement("div");
        info.className = "mp-player-info";
        const title = document.createElement("strong");
        title.textContent = `Ruang ${room.code} · ${room.hostName}`;
        const meta = document.createElement("span");
        meta.className = "mp-player-meta";
        meta.textContent = `${LANG_NAMES[room.language] ?? room.language} · ${room.playerCount}/${room.maxPlayers} pemain`;
        info.append(title, meta);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "secondary-button";
        btn.textContent = room.isMember ? "Lanjutkan" : "Gabung";
        btn.addEventListener("click", () => joinRoomByCode(room.code));

        li.append(info, btn);
        els.openRoomsList.append(li);
      });
    } catch {
      // Ignore transient errors
    }
  }

  function connectSocket(code) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(code)}`;
    const ws = new WebSocket(wsUrl);
    socket = ws;

    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "error") {
          onStatus(msg.error || "Terjadi kesalahan multiplayer", true);
          return;
        }
        if (msg.type === "wallet:updated") {
          onWalletUpdated(msg.wallet);
          if (msg.move) {
            playCelebrationChime(true);
            onStatus(
              `${msg.move.word.toUpperCase()} diterima! +${msg.move.points} poin masuk ke akun pribadimu.`,
              false,
            );
          }
          return;
        }
        if (msg.type === "room:state" && msg.room) {
          applyRoomState(msg.room, msg.lastMove);
        }
      } catch {
        // Ignore parse error
      }
    });

    ws.addEventListener("close", () => {
      if (currentRoom && currentRoom.code === code) {
        reconnectTimer = setTimeout(() => {
          if (currentRoom?.code === code) {
            connectSocket(code);
          }
        }, 2000);
      }
    });
  }

  function sendWs(payload) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function applyRoomState(room, lastMove = null) {
    const turnChanged =
      !currentRoom ||
      currentRoom.turnNumber !== room.turnNumber ||
      currentRoom.status !== room.status;
    currentRoom = room;

    if (turnChanged) {
      localPlacements.clear();
      selectedRackIdx = null;
      localRack = (room.myRack ?? []).map((t) => ({ ...t }));
    }

    if (lastMove && lastMove.userId !== getProfile()?.id) {
      onStatus(
        `${lastMove.username} menyusun ${String(lastMove.word).toUpperCase()} (+${lastMove.points} poin).`,
        false,
      );
    }

    renderRoom();
  }

  async function createRoom() {
    try {
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          maxPlayers: selectedMaxPlayers,
          language: selectedLang,
        }),
      });
      currentRoom = data.room;
      localPlacements.clear();
      localRack = [];
      connectSocket(data.room.code);
      renderRoom();
      onStatus(`Ruang ${data.room.code} dibuat! Bagikan kode ke teman.`, false);
    } catch (error) {
      onStatus(error.message, true);
    }
  }

  async function joinRoomByCode(code) {
    const clean = String(code ?? "").trim().toUpperCase();
    if (!clean) return;
    try {
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify({ action: "join", code: clean }),
      });
      currentRoom = data.room;
      localPlacements.clear();
      localRack = (data.room.myRack ?? []).map((t) => ({ ...t }));
      connectSocket(data.room.code);
      renderRoom();
      onStatus(`Bergabung ke ruang ${data.room.code}.`, false);
    } catch (error) {
      onStatus(error.message, true);
    }
  }

  function leaveRoom() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    currentRoom = null;
    localPlacements.clear();
    localRack = [];
    selectedRackIdx = null;
    const url = new URL(window.location.href);
    if (url.searchParams.has("room")) {
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    }
    renderRoom();
    refreshOpenRooms();
  }

  function isMyTurn() {
    const me = getProfile();
    return (
      Boolean(currentRoom) &&
      currentRoom.status === "PLAYING" &&
      Boolean(me) &&
      currentRoom.currentTurnUserId === me.id
    );
  }

  function getServerBoardMap() {
    const map = new Map();
    (currentRoom?.board ?? []).forEach((tile) => map.set(tile.index, tile));
    return map;
  }

  function isAdjacentToAnyTile(serverBoard, index) {
    const row = Math.floor(index / BOARD_SIZE);
    const col = index % BOARD_SIZE;
    return [
      [row - 1, col],
      [row + 1, col],
      [row, col - 1],
      [row, col + 1],
    ].some(([r, c]) => {
      if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return false;
      const idx = r * BOARD_SIZE + c;
      return serverBoard.has(idx) || localPlacements.has(idx);
    });
  }

  function handleBoardClick(index) {
    if (!isMyTurn()) {
      onStatus("Tunggu giliranmu untuk meletakkan tile.", true);
      return;
    }

    const serverBoard = getServerBoardMap();
    if (localPlacements.has(index)) {
      const removed = localPlacements.get(index);
      localPlacements.delete(index);
      localRack.push(removed);
      selectedRackIdx = null;
      renderBoardAndRack();
      return;
    }

    if (serverBoard.has(index) || selectedRackIdx === null) return;

    const isFirstMove = serverBoard.size === 0 && localPlacements.size === 0;
    if (isFirstMove && index !== CENTER * BOARD_SIZE + CENTER) {
      onStatus("Kata pertama harus melewati kotak bintang tengah.", true);
      return;
    }
    if (!isFirstMove && !isAdjacentToAnyTile(serverBoard, index)) {
      onStatus("Tile baru harus terhubung dengan tile yang sudah ada.", true);
      return;
    }

    const chosen = localRack[selectedRackIdx];
    localPlacements.set(index, { ...chosen });
    localRack.splice(selectedRackIdx, 1);
    selectedRackIdx = null;
    renderBoardAndRack();
  }

  function getCandidate() {
    if (!localPlacements.size) return null;
    const serverBoard = getServerBoardMap();
    const newIndexes = [...localPlacements.keys()];
    const rows = new Set(newIndexes.map((idx) => Math.floor(idx / BOARD_SIZE)));
    const cols = new Set(newIndexes.map((idx) => idx % BOARD_SIZE));
    if (rows.size > 1 && cols.size > 1) {
      throw new Error("Tile baru harus sejajar dalam satu baris atau kolom.");
    }

    const combined = new Map(serverBoard);
    for (const [idx, tile] of localPlacements) {
      combined.set(idx, tile);
    }

    const horizontal = rows.size === 1;
    const coords = newIndexes.map((idx) =>
      horizontal ? idx % BOARD_SIZE : Math.floor(idx / BOARD_SIZE),
    );
    const fixed = horizontal ? [...rows][0] : [...cols][0];
    let start = Math.min(...coords);
    let end = Math.max(...coords);

    while (
      start > 0 &&
      combined.has(horizontal ? fixed * BOARD_SIZE + start - 1 : (start - 1) * BOARD_SIZE + fixed)
    ) {
      start -= 1;
    }
    while (
      end < BOARD_SIZE - 1 &&
      combined.has(horizontal ? fixed * BOARD_SIZE + end + 1 : (end + 1) * BOARD_SIZE + fixed)
    ) {
      end += 1;
    }

    const indexes = Array.from({ length: end - start + 1 }, (_, offset) =>
      horizontal ? fixed * BOARD_SIZE + start + offset : (start + offset) * BOARD_SIZE + fixed,
    );

    if (indexes.some((idx) => !combined.has(idx))) {
      throw new Error("Susunan tile harus berjejer tanpa celah.");
    }

    const word = indexes.map((idx) => combined.get(idx).letter).join("");
    if (word.length < 2) {
      throw new Error("Kata harus terdiri dari minimal 2 huruf.");
    }
    const basePoints = indexes.reduce((sum, idx) => sum + combined.get(idx).value, 0);
    return { word, basePoints };
  }

  function clearPlacements() {
    for (const tile of localPlacements.values()) {
      localRack.push(tile);
    }
    localPlacements.clear();
    selectedRackIdx = null;
    renderBoardAndRack();
  }

  async function submitWord() {
    try {
      getCandidate();
    } catch (error) {
      onStatus(error.message, true);
      return;
    }

    const placements = [...localPlacements.entries()].map(([index, tile]) => ({
      index,
      letter: tile.letter,
    }));

    if (sendWs({ type: "word:submit", placements })) {
      return;
    }

    try {
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          action: "move",
          code: currentRoom.code,
          placements,
        }),
      });
      if (data.personalWallet) onWalletUpdated(data.personalWallet);
      applyRoomState(data.room, data.move);
    } catch (error) {
      onStatus(error.message, true);
    }
  }

  async function roomAction(action, wsType) {
    if (!currentRoom) return;
    if (sendWs({ type: wsType })) return;
    try {
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify({ action, code: currentRoom.code }),
      });
      applyRoomState(data.room);
    } catch (error) {
      onStatus(error.message, true);
    }
  }

  function renderBoardAndRack() {
    if (!currentRoom || !els.board || !els.rack) return;
    const serverBoard = getServerBoardMap();
    els.board.replaceChildren();

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const index = row * BOARD_SIZE + col;
        const serverTile = serverBoard.get(index);
        const localTile = localPlacements.get(index);
        const tile = localTile || serverTile;

        const square = document.createElement("button");
        square.type = "button";
        square.className = "board-square";
        square.setAttribute("role", "gridcell");

        const premium = PREMIUM_SQUARES.get(`${row}-${col}`);
        if (premium) {
          square.classList.add(`premium-${premium.toLowerCase()}`);
          square.textContent = premium;
        }
        if (row === CENTER && col === CENTER) {
          square.classList.add("center-square");
          square.textContent = "★";
        }

        if (tile) {
          square.classList.add("placed-tile");
          if (localTile) square.classList.add("new-tile");
          const lSpan = document.createElement("span");
          lSpan.textContent = tile.letter;
          const vSmall = document.createElement("small");
          vSmall.textContent = String(tile.value);
          square.replaceChildren(lSpan, vSmall);
        }

        square.addEventListener("click", () => handleBoardClick(index));
        els.board.append(square);
      }
    }

    els.rack.replaceChildren();
    localRack.forEach((tile, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rack-tile";
      btn.classList.toggle("selected", selectedRackIdx === idx);
      const lSpan = document.createElement("span");
      lSpan.textContent = tile.letter;
      const vSmall = document.createElement("small");
      vSmall.textContent = String(tile.value);
      btn.append(lSpan, vSmall);
      btn.addEventListener("click", () => {
        selectedRackIdx = selectedRackIdx === idx ? null : idx;
        renderBoardAndRack();
      });
      els.rack.append(btn);
    });

    const myTurn = isMyTurn();
    try {
      const candidate = getCandidate();
      if (!candidate) {
        els.wordPreview.textContent = "-";
        els.wordPoints.textContent = "0 poin";
        els.submitBtn.disabled = true;
      } else {
        els.wordPreview.textContent = candidate.word;
        els.wordPoints.textContent = `${candidate.basePoints} poin dasar`;
        els.submitBtn.disabled = !myTurn;
      }
    } catch (error) {
      els.wordPreview.textContent = "-";
      els.wordPoints.textContent = "Periksa susunan";
      els.submitBtn.disabled = true;
      onStatus(error.message, true);
    }

    els.passBtn.disabled = !myTurn;
    els.swapBtn.disabled = !myTurn || currentRoom.bagCount === 0;
    els.clearBtn.disabled = localPlacements.size === 0;
  }

  function renderRoom() {
    if (!currentRoom) {
      els.lobbyView.hidden = false;
      els.roomView.hidden = true;
      return;
    }

    els.lobbyView.hidden = true;
    els.roomView.hidden = false;

    const me = getProfile();
    const isHost = me && currentRoom.hostId === me.id;
    els.roomMeta.textContent = `Multiplayer ${currentRoom.maxPlayers} Pemain · ${LANG_NAMES[currentRoom.language] ?? currentRoom.language}`;
    els.roomCodeDisplay.textContent = currentRoom.code;
    els.bagCount.textContent = `${currentRoom.bagCount} tile`;

    // Banners
    els.waitingBanner.hidden = currentRoom.status !== "LOBBY";
    if (currentRoom.status === "LOBBY") {
      els.waitingText.textContent = `${currentRoom.players.length}/${currentRoom.maxPlayers} pemain siap. Bagikan kode ${currentRoom.code} atau link undangan.`;
      els.startGameBtn.hidden = !isHost;
      els.startGameBtn.disabled = currentRoom.players.length < 2;
    }

    els.finishedBanner.hidden = currentRoom.status !== "FINISHED";
    if (currentRoom.status === "FINISHED") {
      const winners = currentRoom.players
        .filter((p) => currentRoom.winnerIds.includes(p.id))
        .map((p) => p.username);
      els.winnerTitle.textContent = winners.length > 1
        ? `Seri! Pemenang: ${winners.join(" & ")}`
        : `Pemenang: ${winners[0] ?? "-"}`;
      els.rematchBtn.hidden = !isHost;
    }

    if (currentRoom.status === "PLAYING") {
      const activePlayer = currentRoom.players[currentRoom.turnIndex];
      els.turnLabel.textContent =
        activePlayer?.id === me?.id
          ? `Giliranmu (Putaran ${currentRoom.turnNumber})`
          : `Giliran ${activePlayer?.username ?? "-"}`;
    } else if (currentRoom.status === "LOBBY") {
      els.turnLabel.textContent = "Menunggu di Lobi";
    } else {
      els.turnLabel.textContent = "Pertandingan Selesai";
    }

    els.endEarlyBtn.hidden = !(isHost && currentRoom.status === "PLAYING");

    // Players list
    els.playersList.replaceChildren();
    currentRoom.players.forEach((p, idx) => {
      const li = document.createElement("li");
      li.className = "mp-player-row";
      if (currentRoom.status === "PLAYING" && idx === currentRoom.turnIndex) {
        li.classList.add("active-turn");
      }

      const info = document.createElement("div");
      info.className = "mp-player-info";

      const nameRow = document.createElement("div");
      nameRow.className = "mp-player-name";
      const dot = document.createElement("span");
      dot.className = `presence-dot ${p.connected ? "online" : ""}`;
      const nameText = document.createElement("span");
      nameText.textContent = p.id === me?.id ? `${p.username} (Kamu)` : p.username;
      nameRow.append(dot, nameText);

      const meta = document.createElement("span");
      meta.className = "mp-player-meta tabular-nums";
      meta.textContent = `${p.wordsCount} kata · ${p.rackCount} tile di rak`;

      info.append(nameRow, meta);

      const score = document.createElement("strong");
      score.className = "mp-player-score tabular-nums";
      score.textContent = String(p.score);

      li.append(info, score);
      els.playersList.append(li);
    });

    // Move log
    els.moveLog.replaceChildren();
    const moves = currentRoom.moves ?? [];
    if (!moves.length) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "Belum ada kata dimainkan.";
      els.moveLog.append(empty);
    } else {
      moves.forEach((m) => {
        const li = document.createElement("li");
        const w = document.createElement("span");
        w.className = "history-word";
        w.textContent = String(m.word).toUpperCase();
        const meta = document.createElement("span");
        meta.className = "history-meta";
        meta.textContent = `${m.username} · Putaran ${m.turnNumber}`;
        const pts = document.createElement("strong");
        pts.className = "tabular-nums";
        pts.textContent = `+${m.points}`;
        li.append(w, meta, pts);
        els.moveLog.append(li);
      });
    }

    renderBoardAndRack();
  }

  // Event listeners
  els.createForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    createRoom();
  });

  els.joinForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    joinRoomByCode(els.joinCodeInput.value);
  });

  els.refreshRoomsBtn?.addEventListener("click", refreshOpenRooms);
  els.leaveRoomBtn?.addEventListener("click", leaveRoom);
  els.startGameBtn?.addEventListener("click", () => roomAction("start", "room:start"));
  els.rematchBtn?.addEventListener("click", () => roomAction("start", "room:start"));
  els.clearBtn?.addEventListener("click", clearPlacements);
  els.submitBtn?.addEventListener("click", submitWord);
  els.passBtn?.addEventListener("click", () => roomAction("pass", "turn:pass"));
  els.swapBtn?.addEventListener("click", () => roomAction("swap", "tiles:swap"));
  els.endEarlyBtn?.addEventListener("click", () => roomAction("finish", "game:finish"));
  els.shuffleRackBtn?.addEventListener("click", () => {
    for (let i = localRack.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [localRack[i], localRack[j]] = [localRack[j], localRack[i]];
    }
    renderBoardAndRack();
  });

  els.copyInviteBtn?.addEventListener("click", async () => {
    if (!currentRoom) return;
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(currentRoom.code)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      onStatus(`Link undangan ruang ${currentRoom.code} disalin!`, false);
    } catch {
      onStatus(`Kode undangan ruang: ${currentRoom.code}`, false);
    }
  });

  return {
    refreshOpenRooms,
    joinRoomByCode,
    renderRoom,
  };
}
