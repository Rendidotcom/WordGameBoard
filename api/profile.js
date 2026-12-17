import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById } from "./_lib/rewards.js";
import {
  flushPendingRemoteWrites,
  getFallbackMoves,
  getOrCreateFallbackProfile,
  getPlayerWallet,
  syncExtrasFromRemote,
} from "./_lib/supabase.js";

async function fetchProfileRow(client, userId) {
  const full = await client
    .from("profiles")
    .select("id, username, points, equipped_emblem")
    .eq("id", userId)
    .maybeSingle();
  if (!full.error) return { row: full.data, error: null, hasEmblemCol: true };

  const basic = await client
    .from("profiles")
    .select("id, username, points")
    .eq("id", userId)
    .maybeSingle();
  return { row: basic.data, error: basic.error, hasEmblemCol: false };
}

async function fetchMoveRows(client, userId) {
  const full = await client
    .from("game_moves")
    .select("id, word, points, language, mode, room_code, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (!full.error) return { rows: full.data, error: null };

  const basic = await client
    .from("game_moves")
    .select("id, word, points, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  return { rows: basic.data, error: basic.error };
}

function resolveAuthoritativeEmblem({
  user,
  remoteDbEmblem,
  walletEmblem,
  unlockedRewards,
  redemptionError,
}) {
  const meta = user?.user_metadata;
  const metaHasEmblem = Boolean(meta && Object.hasOwn(meta, "equipped_emblem"));
  const metaEmblem = metaHasEmblem ? (meta.equipped_emblem ?? null) : undefined;

  const isOwnedOrValid = (id) => {
    if (!id) return true;
    const item = getRewardById(id);
    if (!item || item.category !== "emblem") return false;
    if (unlockedRewards.some((r) => r.rewardId === id)) return true;
    return Boolean(redemptionError);
  };

  if (metaHasEmblem && isOwnedOrValid(metaEmblem)) {
    return metaEmblem;
  }
  if (typeof remoteDbEmblem === "string" && remoteDbEmblem && isOwnedOrValid(remoteDbEmblem)) {
    return remoteDbEmblem;
  }
  if (walletEmblem && isOwnedOrValid(walletEmblem)) {
    return walletEmblem;
  }
  if (remoteDbEmblem !== undefined) {
    return remoteDbEmblem;
  }
  return walletEmblem ?? null;
}

export default async function handler(req, res) {
  if (!requireMethod(req, res, "GET")) return res;
  res.setHeader("Cache-Control", "no-store");

  try {
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }

    await flushPendingRemoteWrites(authenticated.user.id);

    const client = getUserClient(authenticated.accessToken);
    const [
      { row: profileRow, error: profileError, hasEmblemCol },
      { rows: moveRows, error: movesError },
      { data: redemptionRows, error: redemptionError },
    ] = await Promise.all([
      fetchProfileRow(client, authenticated.user.id),
      fetchMoveRows(client, authenticated.user.id),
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
    const remoteSpentPoints = !redemptionError && Array.isArray(redemptionRows)
      ? redemptionRows.reduce((sum, row) => sum + Number(row.cost_points ?? 0), 0)
      : 0;
    const remoteUnlockedRewards = !redemptionError && Array.isArray(redemptionRows)
      ? redemptionRows.map((row) => ({
          rewardId: row.reward_id,
          unlockedAt: row.created_at,
        }))
      : [];
    const remoteDbEmblem =
      hasEmblemCol && profileRow && "equipped_emblem" in profileRow
        ? profileRow.equipped_emblem ?? null
        : undefined;

    const preWallet = getPlayerWallet(authenticated.user, basePoints);
    const unlockedMap = new Map();
    for (const item of [...remoteUnlockedRewards, ...preWallet.unlockedRewards]) {
      if (item?.rewardId && !unlockedMap.has(item.rewardId)) {
        unlockedMap.set(item.rewardId, item);
      }
    }
    const mergedUnlockedRewards = [...unlockedMap.values()];

    const authoritativeEmblem = resolveAuthoritativeEmblem({
      user: authenticated.user,
      remoteDbEmblem,
      walletEmblem: preWallet.equippedEmblem,
      unlockedRewards: mergedUnlockedRewards,
      redemptionError,
    });

    if (
      !redemptionError ||
      authoritativeEmblem !== undefined ||
      typeof basePoints === "number"
    ) {
      syncExtrasFromRemote(authenticated.user, {
        unlockedRewards: remoteUnlockedRewards,
        spentPoints: remoteSpentPoints,
        equippedEmblem: authoritativeEmblem,
        basePoints,
      });
    }

    const wallet = getPlayerWallet(authenticated.user, basePoints);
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
      if (move?.id) {
        const existing = mergedMap.get(move.id);
        mergedMap.set(
          move.id,
          existing
            ? {
                ...existing,
                ...move,
                language: existing.language || move.language || "id",
                mode: existing.mode || move.mode || "solo",
                room_code: existing.room_code || move.room_code || null,
              }
            : move,
        );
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
        equippedEmblem: authoritativeEmblem,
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
