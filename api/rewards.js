import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById, REWARDS_CATALOG } from "./_lib/rewards.js";
import {
  equipPlayerEmblem,
  getPlayerWallet,
  hydrateValidatedMoves,
  redeemPlayerReward,
  syncExtrasRedemption,
} from "./_lib/supabase.js";

async function getProfileSnapshot(authenticated) {
  const client = getUserClient(authenticated.accessToken);
  const [{ data: profileRow, error }, { data: emblemRow }] = await Promise.all([
    client
      .from("profiles")
      .select("points")
      .eq("id", authenticated.user.id)
      .maybeSingle(),
    client
      .from("profiles")
      .select("equipped_emblem")
      .eq("id", authenticated.user.id)
      .maybeSingle(),
  ]);
  return {
    basePoints: !error && typeof profileRow?.points === "number" ? profileRow.points : null,
    equippedEmblem: emblemRow?.equipped_emblem ?? null,
  };
}

function mergeUnlockedLists(...lists) {
  const byId = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item?.rewardId && !byId.has(item.rewardId)) {
        byId.set(item.rewardId, item);
      }
    }
  }
  return [...byId.values()];
}

async function buildPersistentWallet(authenticated, client) {
  const [{ basePoints, equippedEmblem: remoteEmblem }, redemptionsRes] = await Promise.all([
    getProfileSnapshot(authenticated),
    client
      .from("reward_redemptions")
      .select("reward_id, cost_points, created_at")
      .eq("user_id", authenticated.user.id),
  ]);

  const wallet = getPlayerWallet(authenticated.user, basePoints);
  const remoteRows = !redemptionsRes.error && Array.isArray(redemptionsRes.data)
    ? redemptionsRes.data
    : [];
  const remoteSpent = remoteRows.reduce(
    (sum, row) => sum + Number(row.cost_points ?? 0),
    0,
  );
  const remoteUnlocked = remoteRows.map((row) => ({
    rewardId: row.reward_id,
    unlockedAt: row.created_at,
  }));

  const totalPoints = Math.max(basePoints ?? 0, wallet.totalPoints);
  const spentPoints = Math.max(remoteSpent, wallet.spentPoints);
  const availablePoints = Math.max(0, totalPoints - spentPoints);

  return {
    totalPoints,
    spentPoints,
    availablePoints,
    unlockedRewards: mergeUnlockedLists(remoteUnlocked, wallet.unlockedRewards),
    equippedEmblem: remoteEmblem ?? wallet.equippedEmblem ?? null,
    matchesPlayed: wallet.matchesPlayed,
    multiplayerWins: wallet.multiplayerWins,
  };
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    if (!requireMethod(req, res, "GET")) return res;
    res.setHeader("Cache-Control", "no-store");
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }
    const client = getUserClient(authenticated.accessToken);
    const wallet = await buildPersistentWallet(authenticated, client);
    return sendJson(res, 200, {
      catalog: REWARDS_CATALOG,
      wallet,
    });
  }

  if (!requireMethod(req, res, "POST")) return res;

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const { action, rewardId, clientMoves } = req.body ?? {};
  const client = getUserClient(authenticated.accessToken);

  if (action === "equip") {
    const { data: ownedRows, error: ownedError } = await client
      .from("reward_redemptions")
      .select("reward_id")
      .eq("user_id", authenticated.user.id)
      .eq("reward_id", rewardId === null ? "" : String(rewardId ?? ""));
    if (rewardId !== null && (ownedError || !ownedRows?.length)) {
      const result = equipPlayerEmblem(authenticated.user, String(rewardId ?? ""));
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      const wallet = await buildPersistentWallet(authenticated, client);
      return sendJson(res, 200, {
        equippedEmblem: result.equippedEmblem,
        wallet: { ...wallet, equippedEmblem: result.equippedEmblem },
      });
    }
    if (rewardId === null) {
      await client
        .from("profiles")
        .update({ equipped_emblem: null })
        .eq("id", authenticated.user.id);
    } else {
      await client
        .from("profiles")
        .update({ equipped_emblem: String(rewardId) })
        .eq("id", authenticated.user.id);
    }
    const result = equipPlayerEmblem(
      authenticated.user,
      rewardId === null ? null : String(rewardId ?? ""),
    );
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }
    const wallet = await buildPersistentWallet(authenticated, client);
    return sendJson(res, 200, {
      equippedEmblem: result.equippedEmblem,
      wallet: { ...wallet, equippedEmblem: result.equippedEmblem },
    });
  }

  const reward = getRewardById(String(rewardId ?? ""));
  if (!reward) {
    return sendJson(res, 404, { error: "Hadiah tidak ditemukan" });
  }

  const { data: redemptionRows, error: redemptionLookupError } = await client
    .from("reward_redemptions")
    .select("reward_id")
    .eq("user_id", authenticated.user.id)
    .eq("reward_id", reward.id);
  const currentWallet = getPlayerWallet(authenticated.user);
  const alreadyOwnedInExtras = currentWallet.unlockedRewards.some(
    (entry) => entry.rewardId === reward.id,
  );
  if ((!redemptionLookupError && redemptionRows?.length) || alreadyOwnedInExtras) {
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }

  const { data, error } = await client.rpc("redeem_points", {
    p_user_id: authenticated.user.id,
    p_reward_id: reward.id,
  });

  if (!error && data?.[0]) {
    syncExtrasRedemption(authenticated.user, reward);
    const wallet = await buildPersistentWallet(authenticated, client);
    return sendJson(res, 200, {
      message: `${reward.title} berhasil ditukarkan!`,
      reward,
      wallet,
    });
  }

  const errorMessage = String(error?.message ?? "");
  if (errorMessage.includes("already owned")) {
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }

  const { basePoints } = await getProfileSnapshot(authenticated);
  hydrateValidatedMoves(authenticated.user, clientMoves, basePoints);
  const result = redeemPlayerReward(authenticated.user, reward, basePoints);
  if (!result.ok) {
    return sendJson(res, 400, { error: result.error });
  }

  const wallet = await buildPersistentWallet(authenticated, client);
  return sendJson(res, 200, {
    message: `${reward.title} berhasil ditukarkan!`,
    reward,
    wallet,
  });
}
