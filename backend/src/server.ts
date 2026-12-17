import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import dotenv from "dotenv";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

dotenv.config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });
dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const port = 3000;
const host = "0.0.0.0";
const app = express();

app.set("trust proxy", 1);
app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(
  express.static("frontend", {
    setHeaders(res, filePath) {
      if (/\.(html|js|css)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.setHeader("Pragma", "no-cache");
      }
    },
  }),
);

async function runApi(
  modulePath: string,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const module = await import(modulePath);
    await module.default(req, res);
  } catch (error) {
    next(error);
  }
}

app.post("/api/register", (req, res, next) =>
  runApi("../../api/register.js", req, res, next),
);
app.post("/api/login", (req, res, next) =>
  runApi("../../api/login.js", req, res, next),
);
app.post("/api/logout", (req, res, next) =>
  runApi("../../api/logout.js", req, res, next),
);
app.get("/api/profile", (req, res, next) =>
  runApi("../../api/profile.js", req, res, next),
);
app.get("/api/user", (req, res, next) =>
  runApi("../../api/user.js", req, res, next),
);
app.post("/api/save-score", (req, res, next) =>
  runApi("../../api/save-score.js", req, res, next),
);
app.post("/api/sync", (req, res, next) =>
  runApi("../../api/sync.js", req, res, next),
);
app.post("/api/redeem", (req, res, next) =>
  runApi("../../api/redeem.js", req, res, next),
);
app.all("/api/rewards", (req, res, next) =>
  runApi("../../api/rewards.js", req, res, next),
);
app.all("/api/rooms", (req, res, next) =>
  runApi("../../api/rooms.js", req, res, next),
);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(
  (
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    console.error("Unexpected server error", error);
    res.status(500).json({ error: "Internal server error" });
  },
);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

interface SocketMeta {
  ws: WebSocket;
  userId: string;
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
  accessToken: string;
  roomCode: string | null;
  isAlive: boolean;
  missedPings: number;
}

const roomSubscribers = new Map<string, Set<SocketMeta>>();
let roomsModulePromise: Promise<typeof import("../../api/_lib/rooms.js")> | null = null;
function loadRoomsModule() {
  roomsModulePromise ??= import("../../api/_lib/rooms.js");
  return roomsModulePromise;
}

function hasOtherOpenSocket(roomCode: string, userId: string, excludeMeta: SocketMeta): boolean {
  const subs = roomSubscribers.get(roomCode);
  if (!subs) return false;
  for (const client of subs) {
    if (client !== excludeMeta && client.userId === userId && client.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

async function broadcastRoom(
  roomCode: string,
  lastMove: unknown = null,
  excludeMeta: SocketMeta | null = null,
) {
  const { getSyncedRoom, serializeRoomForUser } = await loadRoomsModule();
  const room = getSyncedRoom(roomCode);
  if (!room) return;
  const subs = roomSubscribers.get(room.code);
  if (!subs) return;

  for (const client of subs) {
    if (client !== excludeMeta && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(
        JSON.stringify({
          type: "room:state",
          room: serializeRoomForUser(room, client.userId),
          lastMove,
        }),
      );
    }
  }
}

async function broadcastChatMessage(roomCode: string, message: unknown) {
  const subs = roomSubscribers.get(roomCode);
  if (!subs) return;
  const payload = JSON.stringify({
    type: "chat:message",
    code: roomCode,
    message,
  });
  for (const client of subs) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

async function syncPlayerRoomsEmblem(
  userId: string,
  equippedEmblem: string | null,
) {
  const { updatePlayerEmblemInRooms } = await loadRoomsModule();
  const roomCodes = updatePlayerEmblemInRooms(userId, equippedEmblem);
  for (const code of roomCodes) {
    await broadcastRoom(code);
  }
}

app.locals.broadcastRoom = broadcastRoom;
app.locals.broadcastChatMessage = broadcastChatMessage;
app.locals.syncPlayerRoomsEmblem = syncPlayerRoomsEmblem;

Promise.all([
  import("../../api/_lib/supabase.js"),
  loadRoomsModule(),
]).then(([{ enableDiskPersistence }, { setRoomTimeoutBroadcast }]) => {
  enableDiskPersistence();
  setRoomTimeoutBroadcast((code) => {
    void broadcastRoom(code);
  });
}).catch((err) => {
  console.error("Failed to initialize persistence/timeout hooks", err);
});

wss.on("connection", async (ws, req) => {
  try {
    const { getRequestUser } = await import("../../api/_lib/auth.js");
    const authenticated = await getRequestUser(req, null);
    if (!authenticated?.user) {
      ws.send(JSON.stringify({ type: "error", error: "Authentication required" }));
      ws.close(4401, "Unauthorized");
      return;
    }

    const meta: SocketMeta = {
      ws,
      userId: authenticated.user.id,
      user: authenticated.user,
      accessToken: authenticated.accessToken,
      roomCode: null,
      isAlive: true,
      missedPings: 0,
    };

    ws.on("pong", () => {
      meta.isAlive = true;
      meta.missedPings = 0;
    });

    const url = new URL(req.url ?? "/ws", `http://${req.headers.host || "localhost"}`);
    const initialRoom = url.searchParams.get("room");

    const subscribeToRoom = async (code: string) => {
      const {
        getSyncedRoom,
        joinRoom,
        setPlayerConnected,
      } = await loadRoomsModule();

      if (meta.roomCode && roomSubscribers.has(meta.roomCode)) {
        roomSubscribers.get(meta.roomCode)!.delete(meta);
        if (!hasOtherOpenSocket(meta.roomCode, meta.userId, meta)) {
          setPlayerConnected(meta.roomCode, meta.userId, false);
        }
        await broadcastRoom(meta.roomCode);
      }

      const normalizedCode = code.trim().toUpperCase();
      const existingRoom = getSyncedRoom(normalizedCode);
      if (!existingRoom) {
        ws.send(JSON.stringify({ type: "error", error: "Ruang permainan tidak ditemukan" }));
        return;
      }

      const joined = joinRoom(normalizedCode, meta.user);
      if (!joined.ok) {
        ws.send(JSON.stringify({ type: "error", error: joined.error }));
        return;
      }

      meta.roomCode = normalizedCode;
      if (!roomSubscribers.has(normalizedCode)) {
        roomSubscribers.set(normalizedCode, new Set());
      }
      roomSubscribers.get(normalizedCode)!.add(meta);
      setPlayerConnected(normalizedCode, meta.userId, true);

      await broadcastRoom(normalizedCode);
    };

    if (initialRoom) {
      await subscribeToRoom(initialRoom);
    }

    ws.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (!msg || typeof msg.type !== "string") return;
        const reqId = typeof msg.reqId === "string" ? msg.reqId : null;

        if (msg.type === "ping") {
          meta.isAlive = true;
          meta.missedPings = 0;
          ws.send(JSON.stringify({ type: "pong" }));
          return;
        }

        if (msg.type === "room:join" && typeof msg.code === "string") {
          await subscribeToRoom(msg.code);
          return;
        }

        if (!meta.roomCode) {
          ws.send(JSON.stringify({ type: "error", reqId, error: "Belum bergabung ke ruang" }));
          return;
        }

        const {
          addRoomChatMessage,
          finishRoomEarly,
          passRoomTurn,
          serializeRoomForUser,
          startRoom,
          submitRoomMove,
          swapRoomTiles,
        } = await loadRoomsModule();

        const sendActionError = (error: string | undefined) => {
          const message = error || "Aksi gagal dijalankan";
          if (reqId) {
            ws.send(JSON.stringify({ type: "action:ack", reqId, ok: false, error: message }));
          } else {
            ws.send(JSON.stringify({ type: "error", error: message }));
          }
        };

        if (msg.type === "room:start") {
          const result = startRoom(meta.roomCode, meta.userId);
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                room: serializeRoomForUser(result.room, meta.userId),
              }),
            );
          }
          await broadcastRoom(meta.roomCode, null, reqId ? meta : null);
          return;
        }

        if (msg.type === "word:submit") {
          const result = await submitRoomMove(
            meta.roomCode,
            meta.user,
            msg.placements,
            meta.accessToken,
          );
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                room: serializeRoomForUser(result.room, meta.userId),
                move: result.move,
                personalMove: result.personalMove ?? result.move,
                personalWallet: result.personalWallet,
              }),
            );
          } else {
            ws.send(
              JSON.stringify({
                type: "wallet:updated",
                wallet: result.personalWallet,
                move: result.personalMove ?? result.move,
              }),
            );
          }
          await broadcastRoom(meta.roomCode, result.move, reqId ? meta : null);
          return;
        }

        if (msg.type === "turn:pass") {
          const result = passRoomTurn(meta.roomCode, meta.userId);
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                room: serializeRoomForUser(result.room, meta.userId),
              }),
            );
          }
          await broadcastRoom(meta.roomCode, null, reqId ? meta : null);
          return;
        }

        if (msg.type === "tiles:swap") {
          const result = swapRoomTiles(meta.roomCode, meta.userId);
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                room: serializeRoomForUser(result.room, meta.userId),
              }),
            );
          }
          await broadcastRoom(meta.roomCode, null, reqId ? meta : null);
          return;
        }

        if (msg.type === "game:finish") {
          const result = finishRoomEarly(meta.roomCode, meta.userId);
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                room: serializeRoomForUser(result.room, meta.userId),
              }),
            );
          }
          await broadcastRoom(meta.roomCode, null, reqId ? meta : null);
          return;
        }

        if (msg.type === "chat:send") {
          const result = addRoomChatMessage(meta.roomCode, meta.user, msg.text);
          if (!result.ok) {
            sendActionError(result.error);
            return;
          }
          if (reqId) {
            ws.send(
              JSON.stringify({
                type: "action:ack",
                reqId,
                ok: true,
                message: result.message,
              }),
            );
          }
          await broadcastChatMessage(meta.roomCode, result.message);
        }
      } catch (error) {
        console.error("WebSocket message error", error);
        ws.send(JSON.stringify({ type: "error", error: "Pesan tidak valid" }));
      }
    });

    ws.on("close", async () => {
      if (meta.roomCode && roomSubscribers.has(meta.roomCode)) {
        roomSubscribers.get(meta.roomCode)!.delete(meta);
        if (!hasOtherOpenSocket(meta.roomCode, meta.userId, meta)) {
          const { setPlayerConnected } = await loadRoomsModule();
          setPlayerConnected(meta.roomCode, meta.userId, false);
        }
        await broadcastRoom(meta.roomCode);
      }
    });
  } catch (error) {
    console.error("WebSocket connection error", error);
    ws.close(1011, "Server error");
  }
});

const heartbeatInterval = setInterval(() => {
  for (const subs of roomSubscribers.values()) {
    for (const meta of subs) {
      if (!meta.isAlive) {
        meta.missedPings += 1;
        if (meta.missedPings >= 2) {
          meta.ws.terminate();
          continue;
        }
      } else {
        meta.missedPings = 0;
      }
      meta.isAlive = false;
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.ping();
      }
    }
  }
}, 15_000);
heartbeatInterval.unref?.();

server.listen(port, host, () => {
  console.log(`Server running at http://${host}:${port}`);
});
