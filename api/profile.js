import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import {
  getFallbackMoves,
  getOrCreateFallbackProfile,
  getPlayerWallet,
} from "./_lib/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "GET")) return res;
  res.setHeader("Cache-Control", "no-store");

  try {
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }

    const client = getUserClient(authenticated.accessToken);
    const [{ data: profileRow, error: profileError }, { data: moveRows, error: movesError }] =
      await Promise.all([
        client
          .from("profiles")
          .select("id, username, points")
          .eq("id", authenticated.user.id)
          .maybeSingle(),
        client
          .from("game_moves")
          .select("id, word, points, created_at")
          .eq("user_id", authenticated.user.id)
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

    if (profileError) {
      console.warn("Supabase profile query failed, using fallback:", profileError.message);
    }
    if (movesError) {
      console.warn("Supabase moves query failed, using fallback:", movesError.message);
    }

    const profile = profileRow ?? getOrCreateFallbackProfile(authenticated.user);
    const basePoints = typeof profileRow?.points === "number" ? profileRow.points : null;
    const wallet = getPlayerWallet(authenticated.user, basePoints);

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
  }
}
