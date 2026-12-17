import { apiRequest } from "./auth.js?v=8";
import { playCelebrationChime, playTurnReminderSound } from "./rewards-ui.js?v=8";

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
  getCatalogItem,
}) {
  let selectedMaxPlayers = 2;
  let selectedLang = "id";
  let currentRoom = null;
  let socket = null;
  let reconnectTimer = null;
  let localPlacements = new Map(); // index -> { letter, value }
  let localRack = [];
  let selectedRackIdx = null;
  let serverClockOffset = 0;
  let countdownInterval = null;
  let syncPollTimer = null;
  let wsPingTimer = null;
  let lastSyncedRoomSig = "";
  let lastSyncedMoveId = null;
  let warnedUrgentTurnKey = null;
  let lastNotifiedTurnKey = null;
  let lastNoticeAtSeen = 0;
  let isMutating = false;
  let lastWsMessageAt = 0;
  let roomPollSeq = 0;
  let isPollInFlight = false;
  let localTurnDeadlineMs = null;
  let lastExpirySyncAt = 0;
  let wsReqCounter = 0;
  const pendingWsRequests = new Map();
  let chatMessages = [];
  const chatMsgIds = new Set();
  let chatWarningTimer = null;
  let isSendingChat = false;
  let lastBoardSig = "";
  let lastRackSig = "";

  const STATUS_RANK = { LOBBY: 0, PLAYING: 1, FINISHED: 2 };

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
    turnBanner: document.getElementById("mp-turn-banner"),
    turnBannerTitle: document.getElementById("mp-turn-banner-title"),
    turnBannerSub: document.getElementById("mp-turn-banner-sub"),
    turnCountdown: document.getElementById("mp-turn-countdown"),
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
    chatList: document.getElementById("mp-chat-list"),
    chatWarning: document.getElementById("mp-chat-warning"),
    chatForm: document.getElementById("mp-chat-form"),
    chatInput: document.getElementById("mp-chat-input"),
    chatSendBtn: document.getElementById("mp-chat-send"),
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

  function getRoomSignature(room) {
    if (!room) return "";
    const playerSig = (room.players ?? [])
      .map((p) => `${p.id}:${p.score}:${p.rackCount}:${p.connected ? 1 : 0}`)
      .join(",");
    const rackSig = (room.myRack ?? []).map((t) => t.letter).join("");
    const chatCount = room.chatMessages?.length ?? 0;
    const lastChatId = chatCount ? room.chatMessages[chatCount - 1]?.id ?? "" : "";
    return [
      room.code,
      room.status,
      room.turnNumber,
      room.turnIndex,
      room.bagCount,
      room.currentTurnUserId,
      room.moves?.[0]?.id ?? "",
      room.lastNotice?.at ?? 0,
      rackSig,
      playerSig,
      chatCount,
      lastChatId,
    ].join("|");
  }

  function isIncomingRoomNewer(cur, next) {
    if (!next) return false;
    if (!cur || cur.code !== next.code) return true;
    if (cur.status === "FINISHED" && next.status === "PLAYING" && Number(next.turnNumber ?? 1) === 1) {
      return true;
    }
    const curRank = STATUS_RANK[cur.status] ?? 0;
    const nextRank = STATUS_RANK[next.status] ?? 0;
    if (nextRank < curRank) return false;
    if (nextRank > curRank) return true;
    if (next.status === "PLAYING") {
      const curTurn = Number(cur.turnNumber ?? 1);
      const nextTurn = Number(next.turnNumber ?? 1);
      if (nextTurn < curTurn) return false;
      if (nextTurn > curTurn) return true;
    }
    if ((next.moves?.length ?? 0) < (cur.moves?.length ?? 0)) return false;
    if ((next.lastNotice?.at ?? 0) < (cur.lastNotice?.at ?? 0)) return false;
    if (next.status === "LOBBY" && (next.players?.length ?? 0) < (cur.players?.length ?? 0)) {
      return false;
    }
    return true;
  }

  function rejectPendingWsRequests(reason = "Koneksi terputus") {
    for (const [reqId, entry] of pendingWsRequests.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pendingWsRequests.delete(reqId);
    }
  }

  function stopSyncAndPingTimers() {
    if (wsPingTimer) {
      clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
    if (syncPollTimer) {
      clearInterval(syncPollTimer);
      syncPollTimer = null;
    }
  }

  async function syncRoomNow({ force = false } = {}) {
    if (!currentRoom) return;
    if (isPollInFlight && !force) return;
    const code = currentRoom.code;
    const reqSeq = ++roomPollSeq;
    isPollInFlight = true;
    try {
      const data = await apiRequest(`/api/rooms?code=${encodeURIComponent(code)}`);
      if (reqSeq !== roomPollSeq || currentRoom?.code !== code) return;
      if (data?.room && getRoomSignature(data.room) !== lastSyncedRoomSig) {
        applyRoomState(data.room, null);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      if (reqSeq === roomPollSeq) {
        isPollInFlight = false;
      }
    }
  }

  function startRoomSyncLoop(code) {
    if (syncPollTimer) clearInterval(syncPollTimer);
    let ticks = 0;
    syncPollTimer = setInterval(async () => {
      if (!currentRoom || currentRoom.code !== code) {
        stopSyncAndPingTimers();
        return;
      }
      ticks += 1;
      const now = Date.now();
      const wsHealthy =
        socket &&
        socket.readyState === WebSocket.OPEN &&
        lastWsMessageAt > 0 &&
        now - lastWsMessageAt < 12_000;

      if (
        socket &&
        socket.readyState === WebSocket.OPEN &&
        lastWsMessageAt > 0 &&
        now - lastWsMessageAt >= 18_000
      ) {
        // Silent dead socket behind proxy: force reconnect immediately
        socket.close();
      }

      // Poll every 500ms when WS is not healthy, or every 3s as a lightweight safety net
      if (wsHealthy && ticks % 6 !== 0) return;
      await syncRoomNow();
    }, 500);
  }

  function connectSocket(code) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (wsPingTimer) {
      clearInterval(wsPingTimer);
      wsPingTimer = null;
    }
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    rejectPendingWsRequests("Menyambungkan ulang koneksi...");

    startRoomSyncLoop(code);

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(code)}`;
    const ws = new WebSocket(wsUrl);
    socket = ws;
    lastWsMessageAt = Date.now();

    ws.addEventListener("open", () => {
      lastWsMessageAt = Date.now();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
      if (wsPingTimer) clearInterval(wsPingTimer);
      wsPingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 6_000);
    });

    ws.addEventListener("message", (event) => {
      lastWsMessageAt = Date.now();
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "pong") return;
        if (msg.type === "action:ack" && msg.reqId) {
          const pending = pendingWsRequests.get(msg.reqId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingWsRequests.delete(msg.reqId);
            if (msg.ok) {
              pending.resolve(msg);
            } else {
              pending.reject(Object.assign(new Error(msg.error || "Aksi gagal"), { isAppError: true }));
            }
          }
          return;
        }
        if (msg.type === "error") {
          onStatus(msg.error || "Terjadi kesalahan multiplayer", true);
          return;
        }
        if (msg.type === "wallet:updated") {
          onWalletUpdated(msg.wallet, msg.move ?? null);
          if (msg.move) {
            playCelebrationChime(true);
            onStatus(
              `${msg.move.word.toUpperCase()} diterima! +${msg.move.points} poin masuk ke akun pribadimu.`,
              false,
            );
          }
          return;
        }
        if (msg.type === "chat:message" && msg.message) {
          if (!msg.code || msg.code === currentRoom?.code) {
            appendChatMessage(msg.message);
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
      rejectPendingWsRequests("Koneksi WebSocket terputus");
      if (wsPingTimer) {
        clearInterval(wsPingTimer);
        wsPingTimer = null;
      }
      if (currentRoom && currentRoom.code === code) {
        reconnectTimer = setTimeout(() => {
          if (currentRoom?.code === code) {
            connectSocket(code);
          }
        }, 1200);
      }
    });
  }

  function formatCountdown(ms) {
    const totalSecs = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function stopCountdownTicker() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }

  function updateTurnBannerAndCountdown() {
    if (!els.turnBanner) return;
    if (!currentRoom || currentRoom.status !== "PLAYING" || !currentRoom.turnExpiresAt) {
      els.turnBanner.hidden = true;
      document.title = "WordGameBoard";
      stopCountdownTicker();
      return;
    }

    const me = getProfile();
    const myTurn = Boolean(me) && currentRoom.currentTurnUserId === me.id;
    const activePlayer = currentRoom.players[currentRoom.turnIndex];
    const nextPlayer =
      currentRoom.players.length > 1
        ? currentRoom.players[(currentRoom.turnIndex + 1) % currentRoom.players.length]
        : null;
    const deadlineMs = localTurnDeadlineMs ?? (currentRoom.turnExpiresAt - serverClockOffset);
    const remainingMs = Math.max(0, deadlineMs - Date.now());
    const remainingSecs = Math.ceil(remainingMs / 1000);
    const isUrgent = remainingSecs <= 15;

    els.turnBanner.hidden = false;
    els.turnBanner.classList.toggle("is-mine", myTurn);
    els.turnBanner.classList.toggle("is-urgent", isUrgent);

    if (myTurn) {
      els.turnBannerTitle.textContent = isUrgent
        ? `Segera Kirim! Giliranmu hampir habis (${remainingSecs} detik)`
        : `Giliran Kamu! Susun kata sekarang (Putaran ${currentRoom.turnNumber})`;
      els.turnBannerSub.textContent =
        "Kirim kata, lewati, atau tukar tile dalam 1 menit agar tidak dilewati otomatis.";
      document.title = "(Giliranmu!) WordGameBoard";

      const turnKey = `${currentRoom.code}:${currentRoom.turnNumber}`;
      if (remainingSecs <= 10 && remainingSecs > 0 && warnedUrgentTurnKey !== turnKey) {
        warnedUrgentTurnKey = turnKey;
        playTurnReminderSound(true);
        onStatus("Peringatan: Sisa 10 detik sebelum giliranmu dilanjutkan ke pemain berikutnya!", true);
      }
    } else {
      els.turnBannerTitle.textContent = `Giliran ${activePlayer?.username ?? "Pemain"} sedang berlangsung`;
      els.turnBannerSub.textContent = nextPlayer
        ? `Berikutnya: ${nextPlayer.id === me?.id ? "Kamu" : nextPlayer.username}. Batas 1 menit per giliran.`
        : "Jika tidak ada langkah dalam 1 menit, giliran otomatis dilanjutkan ke pemain berikutnya.";
      document.title = "WordGameBoard";
    }

    if (els.turnCountdown) {
      els.turnCountdown.textContent = formatCountdown(remainingMs);
    }

    if (remainingMs <= 0 && Date.now() - lastExpirySyncAt > 800) {
      lastExpirySyncAt = Date.now();
      void syncRoomNow({ force: true });
    }
  }

  function startCountdownTicker() {
    updateTurnBannerAndCountdown();
    if (!currentRoom || currentRoom.status !== "PLAYING") return;
    if (!countdownInterval) {
      countdownInterval = setInterval(updateTurnBannerAndCountdown, 250);
    }
  }

  function applyRoomState(room, lastMove = null) {
    if (!isIncomingRoomNewer(currentRoom, room)) {
      return;
    }

    const prevStatus = currentRoom?.status;
    const turnChanged =
      !currentRoom ||
      currentRoom.turnNumber !== room.turnNumber ||
      currentRoom.status !== room.status;

    if (typeof room.serverNow === "number") {
      serverClockOffset = room.serverNow - Date.now();
    }
    if (room.status === "PLAYING" && room.turnExpiresAt) {
      const candidateDeadline =
        typeof room.remainingMs === "number"
          ? Date.now() + Math.max(0, room.remainingMs)
          : room.turnExpiresAt - serverClockOffset;
      if (turnChanged || !localTurnDeadlineMs) {
        localTurnDeadlineMs = candidateDeadline;
      } else if (Math.abs(candidateDeadline - localTurnDeadlineMs) > 900) {
        localTurnDeadlineMs = candidateDeadline;
      } else {
        localTurnDeadlineMs = Math.min(localTurnDeadlineMs, candidateDeadline);
      }
    } else {
      localTurnDeadlineMs = null;
    }

    currentRoom = room;
    syncRoomChatMessages(room.chatMessages ?? []);
    lastSyncedRoomSig = getRoomSignature(room);

    if (
      turnChanged ||
      (room.status === "PLAYING" &&
        localPlacements.size === 0 &&
        localRack.length === 0 &&
        (room.myRack?.length ?? 0) > 0)
    ) {
      localPlacements.clear();
      selectedRackIdx = null;
      localRack = (room.myRack ?? []).map((t) => ({ ...t }));
    }

    const me = getProfile();
    let noticeMessage = null;
    let noticeIsError = false;

    if (room.lastNotice?.at && room.lastNotice.at !== lastNoticeAtSeen) {
      lastNoticeAtSeen = room.lastNotice.at;
      if (
        room.lastNotice.type === "timeout" ||
        room.lastNotice.type === "finished_timeout" ||
        room.lastNotice.type === "pass" ||
        room.lastNotice.type === "swap" ||
        room.lastNotice.type === "finished_early"
      ) {
        noticeMessage = room.lastNotice.message;
        noticeIsError = room.lastNotice.type === "timeout";
      }
    }

    const newestMove = lastMove ?? room.moves?.[0] ?? null;
    const isNewMove = Boolean(newestMove?.id && newestMove.id !== lastSyncedMoveId);
    if (newestMove?.id) {
      lastSyncedMoveId = newestMove.id;
    }

    if (lastMove && lastMove.userId !== me?.id) {
      noticeMessage = `${lastMove.username} menyusun ${String(lastMove.word).toUpperCase()} (+${lastMove.points} poin).`;
      noticeIsError = false;
    }

    if (room.status === "PLAYING" && me && room.currentTurnUserId === me.id) {
      const turnKey = `${room.code}:${room.turnNumber}`;
      if (lastNotifiedTurnKey !== turnKey) {
        lastNotifiedTurnKey = turnKey;
        playTurnReminderSound(false);
        const turnPrompt = "Giliranmu sekarang! Kamu punya 1 menit untuk menyusun kata.";
        onStatus(noticeMessage ? `${noticeMessage} ${turnPrompt}` : turnPrompt, false);
      } else if (noticeMessage) {
        onStatus(noticeMessage, noticeIsError);
      }
    } else if (noticeMessage) {
      onStatus(noticeMessage, noticeIsError);
    }

    if (
      (isNewMove && newestMove?.userId === me?.id) ||
      (prevStatus === "PLAYING" && room.status === "FINISHED")
    ) {
      onWalletUpdated(null, isNewMove && newestMove?.userId === me?.id ? newestMove : null);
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
      currentRoom = null;
      applyRoomState(data.room);
      connectSocket(data.room.code);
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
      currentRoom = null;
      lastSyncedMoveId = data.room.moves?.[0]?.id ?? null;
      applyRoomState(data.room);
      connectSocket(data.room.code);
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
    stopSyncAndPingTimers();
    rejectPendingWsRequests("Keluar dari ruang");
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    stopCountdownTicker();
    document.title = "WordGameBoard";
    currentRoom = null;
    lastSyncedRoomSig = "";
    lastSyncedMoveId = null;
    localTurnDeadlineMs = null;
    lastWsMessageAt = 0;
    localPlacements.clear();
    localRack = [];
    selectedRackIdx = null;
    lastNotifiedTurnKey = null;
    warnedUrgentTurnKey = null;
    lastNoticeAtSeen = 0;
    chatMessages = [];
    chatMsgIds.clear();
    lastBoardSig = "";
    lastRackSig = "";
    showChatWarning("");
    const url = new URL(window.location.href);
    if (url.searchParams.has("room")) {
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    }
    renderRoom();
    refreshOpenRooms();
    onWalletUpdated(null);
  }

  function showChatWarning(message = "") {
    if (!els.chatWarning) return;
    if (chatWarningTimer) {
      clearTimeout(chatWarningTimer);
      chatWarningTimer = null;
    }
    if (!message) {
      els.chatWarning.hidden = true;
      els.chatWarning.textContent = "";
      return;
    }
    els.chatWarning.textContent = message;
    els.chatWarning.hidden = false;
    chatWarningTimer = setTimeout(() => {
      if (els.chatWarning) {
        els.chatWarning.hidden = true;
        els.chatWarning.textContent = "";
      }
    }, 5000);
  }

  function syncRoomChatMessages(list) {
    if (!Array.isArray(list)) return;
    let added = false;
    for (const msg of list) {
      if (!msg?.id || chatMsgIds.has(msg.id)) continue;
      chatMsgIds.add(msg.id);
      chatMessages.push(msg);
      added = true;
    }
    if (chatMessages.length > 60) {
      chatMessages = chatMessages.slice(-60);
    }
    if (added && els.chatList) {
      renderChatMessages();
    }
  }

  function appendChatMessage(message) {
    if (!message?.id || chatMsgIds.has(message.id)) return;
    chatMsgIds.add(message.id);
    chatMessages.push(message);
    if (chatMessages.length > 60) {
      chatMessages = chatMessages.slice(-60);
    }
    if (currentRoom) {
      currentRoom.chatMessages = [...chatMessages];
      lastSyncedRoomSig = getRoomSignature(currentRoom);
    }
    renderChatMessages();
  }

  function renderChatMessages() {
    if (!els.chatList) return;
    els.chatList.replaceChildren();
    if (!chatMessages.length) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "Belum ada pesan. Sapa teman bermainmu!";
      els.chatList.append(empty);
      return;
    }

    const me = getProfile();
    chatMessages.forEach((msg) => {
      const li = document.createElement("li");
      li.className = "mp-chat-msg";
      if (me && msg.userId === me.id) {
        li.classList.add("is-mine");
      }

      const head = document.createElement("div");
      head.className = "mp-chat-head";

      const author = document.createElement("span");
      author.className = "mp-chat-author";
      author.textContent = me && msg.userId === me.id
        ? `${msg.username} (Kamu)`
        : String(msg.username || "Pemain");

      const time = document.createElement("span");
      time.className = "mp-chat-time tabular-nums";
      try {
        time.textContent = new Date(msg.createdAt).toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        });
      } catch {
        time.textContent = "";
      }

      head.append(author, time);

      const body = document.createElement("p");
      body.className = "mp-chat-text";
      body.textContent = String(msg.text ?? "");

      li.append(head, body);
      els.chatList.append(li);
    });

    els.chatList.scrollTop = els.chatList.scrollHeight;
  }

  async function sendChatMessage() {
    if (!currentRoom || isSendingChat || !els.chatInput) return;
    const text = els.chatInput.value.trim();
    if (!text) {
      showChatWarning("Pesan chat tidak boleh kosong.");
      return;
    }

    isSendingChat = true;
    if (els.chatSendBtn) els.chatSendBtn.disabled = true;
    showChatWarning("");
    try {
      const res = await sendRoomCommand(
        { action: "chat", code: currentRoom.code, text },
        "chat:send",
        { text },
        1800,
      );
      els.chatInput.value = "";
      if (res?.message) {
        appendChatMessage(res.message);
      } else if (res?.room) {
        applyRoomState(res.room);
      }
    } catch (error) {
      showChatWarning(error.message || "Pesan tidak dapat dikirim.");
    } finally {
      isSendingChat = false;
      if (els.chatSendBtn) els.chatSendBtn.disabled = false;
      els.chatInput?.focus();
    }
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

    const extractAxis = (useHorizontal) => {
      const coords = newIndexes.map((idx) =>
        useHorizontal ? idx % BOARD_SIZE : Math.floor(idx / BOARD_SIZE),
      );
      const fixed = useHorizontal ? [...rows][0] : [...cols][0];
      let start = Math.min(...coords);
      let end = Math.max(...coords);

      while (
        start > 0 &&
        combined.has(useHorizontal ? fixed * BOARD_SIZE + start - 1 : (start - 1) * BOARD_SIZE + fixed)
      ) {
        start -= 1;
      }
      while (
        end < BOARD_SIZE - 1 &&
        combined.has(useHorizontal ? fixed * BOARD_SIZE + end + 1 : (end + 1) * BOARD_SIZE + fixed)
      ) {
        end += 1;
      }

      const indexes = Array.from({ length: end - start + 1 }, (_, offset) =>
        useHorizontal ? fixed * BOARD_SIZE + start + offset : (start + offset) * BOARD_SIZE + fixed,
      );

      if (indexes.some((idx) => !combined.has(idx))) {
        throw new Error("Susunan tile harus berjejer tanpa celah.");
      }

      const word = indexes.map((idx) => combined.get(idx).letter).join("");
      const basePoints = indexes.reduce((sum, idx) => sum + combined.get(idx).value, 0);
      return { word, basePoints };
    };

    let horizontal = rows.size === 1;
    let checkBothAxes = false;
    if (newIndexes.length === 1) {
      const idx = newIndexes[0];
      const r = Math.floor(idx / BOARD_SIZE);
      const c = idx % BOARD_SIZE;
      const hasHoriz =
        (c > 0 && combined.has(r * BOARD_SIZE + c - 1)) ||
        (c < BOARD_SIZE - 1 && combined.has(r * BOARD_SIZE + c + 1));
      const hasVert =
        (r > 0 && combined.has((r - 1) * BOARD_SIZE + c)) ||
        (r < BOARD_SIZE - 1 && combined.has((r + 1) * BOARD_SIZE + c));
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

  function clearPlacements() {
    for (const tile of localPlacements.values()) {
      localRack.push(tile);
    }
    localPlacements.clear();
    selectedRackIdx = null;
    renderBoardAndRack();
  }

  async function sendRoomCommand(httpBody, wsType, wsPayload = {}, wsTimeoutMs = 3200) {
    const canUseWs =
      wsType &&
      socket &&
      socket.readyState === WebSocket.OPEN &&
      lastWsMessageAt > 0 &&
      Date.now() - lastWsMessageAt < 14_000;

    if (canUseWs) {
      const reqId = `req_${++wsReqCounter}_${Date.now()}`;
      try {
        const ack = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingWsRequests.delete(reqId);
            reject(new Error("WebSocket timeout"));
          }, wsTimeoutMs);
          pendingWsRequests.set(reqId, { resolve, reject, timer });
          socket.send(JSON.stringify({ type: wsType, reqId, ...wsPayload }));
        });
        return ack;
      } catch (wsErr) {
        if (wsErr?.isAppError) throw wsErr;
        // Fall back seamlessly to HTTP POST /api/rooms
      }
    }

    try {
      return await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify(httpBody),
      });
    } catch (httpErr) {
      // If WS processed the action just before timeout or turn shifted, snap UI to authoritative state
      void syncRoomNow({ force: true });
      throw httpErr;
    }
  }

  async function submitWord() {
    if (isMutating || !currentRoom) return;
    try {
      const candidate = getCandidate();
      if (!candidate || candidate.word.length < 2) {
        throw new Error("Kata harus terdiri dari minimal 2 huruf.");
      }
    } catch (error) {
      onStatus(error.message, true);
      return;
    }

    const placements = [...localPlacements.entries()].map(([index, tile]) => ({
      index,
      letter: tile.letter,
    }));

    isMutating = true;
    renderBoardAndRack();
    els.submitBtn.textContent = "Mengirim...";
    try {
      const data = await sendRoomCommand(
        {
          action: "move",
          code: currentRoom.code,
          placements,
        },
        "word:submit",
        { placements },
        4200,
      );
      if (data.move?.id) {
        lastSyncedMoveId = data.move.id;
      }
      if (data.personalWallet || data.personalMove || data.move) {
        onWalletUpdated(data.personalWallet ?? null, data.personalMove ?? data.move ?? null);
      }
      applyRoomState(data.room, data.move);
      if (data.move) {
        playCelebrationChime(true);
        onStatus(
          `${data.move.word.toUpperCase()} diterima! +${data.move.points} poin masuk ke akun pribadimu.`,
          false,
        );
      }
    } catch (error) {
      if (error?.status === 401) {
        onStatus("Sesi berakhir, mengarahkan ke halaman masuk...", true);
        setTimeout(() => window.location.replace("login.html"), 1000);
        return;
      }
      onStatus(error.message, true);
    } finally {
      isMutating = false;
      els.submitBtn.textContent = "Kirim Kata";
      renderBoardAndRack();
    }
  }

  async function roomAction(action, wsType) {
    if (!currentRoom || isMutating) return;
    isMutating = true;
    renderRoom();
    try {
      const data = await sendRoomCommand(
        { action, code: currentRoom.code },
        wsType,
        {},
        3200,
      );
      if (data?.room) {
        applyRoomState(data.room);
      }
    } catch (error) {
      onStatus(error.message, true);
    } finally {
      isMutating = false;
      renderRoom();
    }
  }

  function renderBoardAndRack() {
    if (!currentRoom || !els.board || !els.rack) return;
    const serverBoard = getServerBoardMap();
    const boardSigParts = [];
    for (const [idx, tile] of serverBoard.entries()) {
      boardSigParts.push(`s:${idx}:${tile.letter}`);
    }
    for (const [idx, tile] of localPlacements.entries()) {
      boardSigParts.push(`l:${idx}:${tile.letter}`);
    }
    const nextBoardSig = `${currentRoom.code}|${boardSigParts.sort().join(",")}`;

    if (nextBoardSig !== lastBoardSig) {
      lastBoardSig = nextBoardSig;
      els.board.replaceChildren();

      for (let row = 0; row < BOARD_SIZE; row += 1) {
        for (let column = 0; column < BOARD_SIZE; column += 1) {
          const index = row * BOARD_SIZE + column;
          const serverTile = serverBoard.get(index);
          const localTile = localPlacements.get(index);
          const tile = localTile || serverTile;

          const square = document.createElement("button");
          square.type = "button";
          square.className = "board-square";
          square.setAttribute("role", "gridcell");

          const premium = PREMIUM_SQUARES.get(`${row}-${column}`);
          if (premium) {
            square.classList.add(`premium-${premium.toLowerCase()}`);
            square.textContent = premium;
          }
          if (row === CENTER && column === CENTER) {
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
    }

    const nextRackSig = `${localRack.map((t) => `${t.letter}${t.value}`).join(",")}|${selectedRackIdx ?? -1}`;
    if (nextRackSig !== lastRackSig) {
      lastRackSig = nextRackSig;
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
    }

    const myTurn = isMyTurn();
    const boardCard = els.board.closest(".board-card");
    const rackPanel = els.rack.closest(".panel");
    boardCard?.classList.toggle("my-turn-active", myTurn);
    rackPanel?.classList.toggle("my-turn-active", myTurn);
    els.board?.classList.toggle("has-selected-tile", myTurn && selectedRackIdx !== null);
    els.rack.classList.toggle(
      "rack-waiting",
      currentRoom.status === "PLAYING" && !myTurn,
    );

    try {
      const candidate = getCandidate();
      if (!candidate) {
        els.wordPreview.textContent = "-";
        els.wordPoints.textContent = "0 poin";
        els.submitBtn.disabled = true;
      } else if (candidate.word.length < 2) {
        els.wordPreview.textContent = candidate.word;
        els.wordPoints.textContent = "Tambah 1 huruf lagi";
        els.submitBtn.disabled = true;
      } else {
        els.wordPreview.textContent = candidate.word;
        els.wordPoints.textContent = `${candidate.basePoints} poin dasar`;
        els.submitBtn.disabled = !myTurn || isMutating;
      }
    } catch (error) {
      els.wordPreview.textContent = "-";
      els.wordPoints.textContent = "Periksa susunan";
      els.submitBtn.disabled = true;
      onStatus(error.message, true);
    }

    els.passBtn.disabled = !myTurn || isMutating;
    els.swapBtn.disabled = !myTurn || isMutating || currentRoom.bagCount === 0;
    els.clearBtn.disabled = isMutating || localPlacements.size === 0;
  }

  function renderRoom() {
    if (!currentRoom) {
      stopCountdownTicker();
      if (els.turnBanner) els.turnBanner.hidden = true;
      els.board?.closest(".board-card")?.classList.remove("my-turn-active");
      els.rack?.closest(".panel")?.classList.remove("my-turn-active");
      document.title = "WordGameBoard";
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
      const hostPlayer = currentRoom.players.find((p) => p.id === currentRoom.hostId);
      els.waitingText.textContent = isHost
        ? `${currentRoom.players.length}/${currentRoom.maxPlayers} pemain siap. Bagikan kode ${currentRoom.code} atau tekan Mulai Permainan.`
        : `Kamu sudah bergabung (${currentRoom.players.length}/${currentRoom.maxPlayers} pemain). Permainan akan langsung dimulai saat ${hostPlayer?.username ?? "pembuat ruang"} menekan Mulai Permainan.`;
      els.startGameBtn.hidden = !isHost;
      els.startGameBtn.disabled = isMutating || currentRoom.players.length < 2;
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
      els.rematchBtn.disabled = isMutating;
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

    startCountdownTicker();
    els.endEarlyBtn.hidden = !(isHost && currentRoom.status === "PLAYING");

    // Players list
    els.playersList.replaceChildren();
    currentRoom.players.forEach((p, idx) => {
      const isActiveTurn = currentRoom.status === "PLAYING" && idx === currentRoom.turnIndex;
      const li = document.createElement("li");
      li.className = "mp-player-row";
      if (isActiveTurn) {
        li.classList.add("active-turn");
      }

      const info = document.createElement("div");
      info.className = "mp-player-info";

      const nameRow = document.createElement("div");
      nameRow.className = "mp-player-name";
      const dot = document.createElement("span");
      dot.className = `presence-dot ${p.connected ? "online" : ""}`;
      nameRow.append(dot);

      const emblemItem = p.equippedEmblem ? getCatalogItem?.(p.equippedEmblem) : null;
      if (emblemItem) {
        const badge = document.createElement("span");
        badge.className = "mp-player-emblem";
        badge.textContent = emblemItem.symbol || "★";
        badge.style.background = emblemItem.accent || "#2948b8";
        badge.title = emblemItem.title || "";
        nameRow.append(badge);
      }

      const nameText = document.createElement("span");
      nameText.textContent = p.id === me?.id ? `${p.username} (Kamu)` : p.username;
      nameRow.append(nameText);

      if (isActiveTurn) {
        const turnTag = document.createElement("span");
        turnTag.className = "active-turn-tag";
        turnTag.textContent = "Giliran";
        nameRow.append(turnTag);
      }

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
    renderChatMessages();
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

  els.chatForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    void sendChatMessage();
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

  function handleTabWakeup() {
    if (!currentRoom) return;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      connectSocket(currentRoom.code);
    }
    void syncRoomNow();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      handleTabWakeup();
    }
  });
  window.addEventListener("focus", handleTabWakeup);

  return {
    refreshOpenRooms,
    joinRoomByCode,
    renderRoom,
    syncCurrentRoom: handleTabWakeup,
  };
}
