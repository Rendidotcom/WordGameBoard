import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById, REWARDS_CATALOG } from "./_lib/rewards.js";
import {
  equipPlayerEmblem,
  getPlayerWallet,
  redeemPlayerReward,
} from "./_lib/supabase.js";

async function getBasePoints(authenticated) {
  const client = getUserClient(authenticated.accessToken);
  const { data: profileRow } = await client
    .from("profiles")
    .select("points")
    .eq("id", authenticated.user.id)
    .maybeSingle();
  return typeof profileRow?.points === "number" ? profileRow.points : null;
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    if (!requireMethod(req, res, "GET")) return res;
    res.setHeader("Cache-Control", "no-store");
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }
    const basePoints = await getBasePoints(authenticated);
    const wallet = getPlayerWallet(authenticated.user, basePoints);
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

  const { action, rewardId } = req.body ?? {};
  if (action === "equip") {
    const client = getUserClient(authenticated.accessToken);
    const { data: ownedRows, error: ownedError } = await client
      .from("reward_redemptions")
      .select("reward_id")
      .eq("user_id", authenticated.user.id)
      .eq("reward_id", rewardId === null ? "" : String(rewardId ?? ""));
    if (rewardId !== null && (ownedError || !ownedRows?.length)) {
      const result = equipPlayerEmblem(authenticated.user, String(rewardId ?? ""));
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      const basePoints = await getBasePoints(authenticated);
      return sendJson(res, 200, {
        equippedEmblem: result.equippedEmblem,
        wallet: getPlayerWallet(authenticated.user, basePoints),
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
    const basePoints = await getBasePoints(authenticated);
    return sendJson(res, 200, {
      equippedEmblem: result.equippedEmblem,
      wallet: getPlayerWallet(authenticated.user, basePoints),
    });
  }

  const reward = getRewardById(String(rewardId ?? ""));
  if (!reward) {
    return sendJson(res, 404, { error: "Hadiah tidak ditemukan" });
  }

  const client = getUserClient(authenticated.accessToken);
  const { data: redemptionRows, error: redemptionLookupError } = await client
    .from("reward_redemptions")
    .select("reward_id")
    .eq("user_id", authenticated.user.id)
    .eq("reward_id", reward.id);
  if (!redemptionLookupError && redemptionRows?.length) {
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }

  const { data, error } = await client.rpc("redeem_points", {
    p_user_id: authenticated.user.id,
    p_reward_id: reward.id,
  });
  if (!error && data?.[0]) {
    const wallet = getPlayerWallet(authenticated.user, data[0].remaining_points + 0);
    const totalPoints = await getBasePoints(authenticated);
    const spentResponse = await client
      .from("reward_redemptions")
      .select("cost_points")
      .eq("user_id", authenticated.user.id);
    const spentPoints = (spentResponse.data ?? []).reduce(
      (sum, row) => sum + Number(row.cost_points ?? 0),
      0,
    );
    const persistentWallet = {
      totalPoints: typeof totalPoints === "number" ? totalPoints : data[0].remaining_points,
      spentPoints,
      availablePoints: data[0].remaining_points,
      unlockedRewards: (await client
        .from("reward_redemptions")
        .select("reward_id, created_at")
        .eq("user_id", authenticated.user.id)).data?.map((row) => ({
          rewardId: row.reward_id,
          unlockedAt: row.created_at,
        })) ?? [],
      equippedEmblem: reward.category === "emblem" ? reward.id : null,
      matchesPlayed: wallet.matchesPlayed,
      multiplayerWins: wallet.multiplayerWins,
    };
    return sendJson(res, 200, {
      message: `${reward.title} berhasil ditukarkan!`,
      reward,
      wallet: persistentWallet,
    });
  }
  if (error && !String(error.message ?? "").includes("Unknown RPC")) {
    if (String(error.message ?? "").includes("Insufficient")) {
      const basePoints = await getBasePoints(authenticated);
      const wallet = getPlayerWallet(authenticated.user, basePoints);
      return sendJson(res, 400, {
        error: `Poin belum cukup. Butuh ${reward.cost} poin, tersisa ${wallet.availablePoints} poin.`,
      });
    }
  }

  const basePoints = await getBasePoints(authenticated);
  const result = redeemPlayerReward(authenticated.user, reward, basePoints);
  if (!result.ok) {
    return sendJson(res, 400, { error: result.error });
  }

  return sendJson(res, 200, {
    message: `${reward.title} berhasil ditukarkan!`,
    reward,
    wallet: result.wallet,
  });
}
