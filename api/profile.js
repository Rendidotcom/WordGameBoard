import { metric } from "@vercel/functions";
import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getFallbackMoves } from "./_lib/supabase.js";
import { getPersistentWallet } from "./_lib/wallet.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "GET")) return res;
  res.setHeader("Cache-Control", "no-store");
  const startedAt = performance.now();
  let outcome = "error";

  try {
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }

    const client = getUserClient(authenticated.accessToken);
    const [{ profile, wallet }, { data: moveRows, error: movesError }] =
      await Promise.all([
        getPersistentWallet(client, authenticated.user),
        client
          .from("game_moves")
          .select("id, word, points, language, mode, room_code, created_at")
          .eq("user_id", authenticated.user.id)
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

    if (movesError) {
      throw new Error("Unable to load game history");
    }

    const localMoves = getFallbackMoves(authenticated.user.id, 100);
    const remoteMoves = !movesError && Array.isArray(moveRows) ? moveRows : [];
    const mergedMap = new Map();
    for (const move of [...localMoves, ...remoteMoves]) {
      if (move?.id && !mergedMap.has(move.id)) {
        mergedMap.set(move.id, move);
      }
    }
    const moves = [...mergedMap.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, 100);

    outcome = "success";
    return sendJson(res, 200, {
      user: {
        id: authenticated.user.id,
        email: authenticated.user.email,
        username: profile.username,
        points: wallet.totalPoints,
        availablePoints: wallet.availablePoints,
        spentPoints: wallet.spentPoints,
        equippedEmblem: wallet.equippedEmblem,
        unlockedRewards: wallet.unlockedRewards,
        matchesPlayed: wallet.matchesPlayed,
        multiplayerWins: wallet.multiplayerWins,
      },
      moves,
    });
  } catch (error) {
    console.error("Profile lookup failed", error);
    return sendJson(res, 500, { error: "Unable to load profile" });
  } finally {
    metric("points.profile_read", 1, { outcome });
    metric("points.profile_read.duration_ms", performance.now() - startedAt);
  }
}
