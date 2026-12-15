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
    const [
      { data: profileRow, error: profileError },
      { data: emblemRow },
      { data: moveRows, error: movesError },
      { data: redemptionRows, error: redemptionError },
    ] = await Promise.all([
      client
        .from("profiles")
        .select("id, username, points")
        .eq("id", authenticated.user.id)
        .maybeSingle(),
      client
        .from("profiles")
        .select("equipped_emblem")
        .eq("id", authenticated.user.id)
        .maybeSingle(),
      client
        .from("game_moves")
        .select("id, word, points, created_at")
        .eq("user_id", authenticated.user.id)
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("reward_redemptions")
        .select("reward_id, cost_points, created_at")
        .eq("user_id", authenticated.user.id)
        .order("created_at", { ascending: false }),
    ]);

    if (profileError) {
      console.warn("Supabase profile query failed, using fallback:", profileError.message);
    }
    if (movesError) {
      console.warn("Supabase moves query failed, using fallback:", movesError.message);
    }
    if (redemptionError) {
      console.warn("Supabase redemptions query failed, using fallback:", redemptionError.message);
    }

    const profile = profileRow ?? getOrCreateFallbackProfile(authenticated.user);
    const basePoints = !profileError && typeof profileRow?.points === "number" ? profileRow.points : null;
    const wallet = getPlayerWallet(authenticated.user, basePoints);
    const remoteSpentPoints = !redemptionError && Array.isArray(redemptionRows)
      ? redemptionRows.reduce((sum, row) => sum + Number(row.cost_points ?? 0), 0)
      : 0;
    const remoteUnlockedRewards = !redemptionError && Array.isArray(redemptionRows)
      ? redemptionRows.map((row) => ({
          rewardId: row.reward_id,
          unlockedAt: row.created_at,
        }))
      : [];
    const unlockedMap = new Map();
    for (const item of [...remoteUnlockedRewards, ...wallet.unlockedRewards]) {
      if (item?.rewardId && !unlockedMap.has(item.rewardId)) {
        unlockedMap.set(item.rewardId, item);
      }
    }
    const mergedUnlockedRewards = [...unlockedMap.values()];
    const persistentSpentPoints = Math.max(remoteSpentPoints, wallet.spentPoints);
    const persistentTotalPoints = Math.max(
      typeof basePoints === "number" ? basePoints : 0,
      wallet.totalPoints,
    );
    const persistentAvailablePoints = Math.max(
      0,
      persistentTotalPoints - persistentSpentPoints,
    );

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
        points: persistentTotalPoints,
        availablePoints: persistentAvailablePoints,
        spentPoints: persistentSpentPoints,
        equippedEmblem: emblemRow?.equipped_emblem ?? wallet.equippedEmblem,
        unlockedRewards: mergedUnlockedRewards,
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
