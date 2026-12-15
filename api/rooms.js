import { metric } from "@vercel/functions";
import { getRequestUser } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import {
  createRoom,
  finishRoomEarly,
  getSyncedRoom,
  joinRoom,
  listOpenRooms,
  passRoomTurn,
  serializeRoomForUser,
  startRoom,
  submitRoomMove,
  swapRoomTiles,
} from "./_lib/rooms.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    if (!requireMethod(req, res, "GET")) return res;
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }

    const code = typeof req.query?.code === "string" ? req.query.code.trim() : "";
    if (code) {
      const room = getSyncedRoom(code);
      if (!room) {
        return sendJson(res, 404, { error: "Ruang permainan tidak ditemukan" });
      }
      return sendJson(res, 200, {
        room: serializeRoomForUser(room, authenticated.user.id),
      });
    }

    return sendJson(res, 200, {
      rooms: listOpenRooms(authenticated.user.id),
    });
  }

  if (!requireMethod(req, res, "POST")) return res;

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const { action = "create", code, maxPlayers, language, placements } = req.body ?? {};

  if (action === "create") {
    const room = createRoom(authenticated.user, { maxPlayers, language });
    return sendJson(res, 201, {
      room: serializeRoomForUser(room, authenticated.user.id),
    });
  }

  if (action === "join") {
    const result = joinRoom(code, authenticated.user);
    if (!result.ok) {
      return sendJson(res, result.status ?? 400, { error: result.error });
    }
    req.app?.locals?.broadcastRoom?.(result.room.code);
    return sendJson(res, 200, {
      room: serializeRoomForUser(result.room, authenticated.user.id),
    });
  }

  if (action === "start") {
    const result = startRoom(code, authenticated.user.id);
    if (!result.ok) {
      return sendJson(res, result.status ?? 400, { error: result.error });
    }
    req.app?.locals?.broadcastRoom?.(result.room.code);
    return sendJson(res, 200, {
      room: serializeRoomForUser(result.room, authenticated.user.id),
    });
  }

  if (action === "move") {
    const startedAt = performance.now();
    let outcome = "error";
    try {
      const result = await submitRoomMove(
        code,
        authenticated.user,
        placements,
        authenticated.accessToken,
      );
      if (!result.ok) {
        outcome = "rejected";
        return sendJson(res, 400, { error: result.error });
      }
      req.app?.locals?.broadcastRoom?.(result.room.code, result.move);
      outcome = "success";
      return sendJson(res, 200, {
        room: serializeRoomForUser(result.room, authenticated.user.id),
        move: result.move,
        personalMove: result.personalMove ?? result.move,
        personalWallet: result.personalWallet,
      });
    } catch (error) {
      console.error("Persistent multiplayer score update failed", error);
      return sendJson(res, 500, {
        error:
          error instanceof Error && error.message.includes("SUPABASE_SERVICE_ROLE_KEY")
            ? error.message
            : "Poin gagal disimpan. Periksa migration Supabase.",
      });
    } finally {
      metric("points.multiplayer_credit", 1, { outcome });
      metric("points.multiplayer_credit.duration_ms", performance.now() - startedAt);
    }
  }

  if (action === "pass") {
    const result = passRoomTurn(code, authenticated.user.id);
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }
    req.app?.locals?.broadcastRoom?.(result.room.code);
    return sendJson(res, 200, {
      room: serializeRoomForUser(result.room, authenticated.user.id),
    });
  }

  if (action === "swap") {
    const result = swapRoomTiles(code, authenticated.user.id);
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }
    req.app?.locals?.broadcastRoom?.(result.room.code);
    return sendJson(res, 200, {
      room: serializeRoomForUser(result.room, authenticated.user.id),
    });
  }

  if (action === "finish") {
    const result = finishRoomEarly(code, authenticated.user.id);
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }
    req.app?.locals?.broadcastRoom?.(result.room.code);
    return sendJson(res, 200, {
      room: serializeRoomForUser(result.room, authenticated.user.id),
    });
  }

  return sendJson(res, 400, { error: "Aksi ruang tidak dikenali" });
}
