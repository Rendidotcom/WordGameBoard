import { getRequestUser, getUserClient, updateCachedUser } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById } from "./_lib/rewards.js";
import {
  flushPendingRemoteWrites,
  getPlayerWallet,
  redeemPlayerReward,
  syncExtrasRedemption,
  updateRemoteUserMetadata,
} from "./_lib/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  res.setHeader("Cache-Control", "no-store");

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const rewardId =
    typeof req.body?.rewardId === "string" ? req.body.rewardId.trim().toLowerCase() : "";
  const reward = getRewardById(rewardId);
  if (!reward) {
    return sendJson(res, 400, { error: "Hadiah tidak ditemukan" });
  }

  try {
    await flushPendingRemoteWrites(authenticated.user.id);
    const client = getUserClient(authenticated.accessToken);
    const { data, error } = await client.rpc("redeem_points", {
      p_user_id: authenticated.user.id,
      p_reward_id: reward.id,
    });

    if (!error && data?.[0]) {
      const currentWallet = getPlayerWallet(authenticated.user);
      const shouldAutoEquip =
        reward.category === "emblem" &&
        !authenticated.user?.user_metadata?.equipped_emblem &&
        !currentWallet.equippedEmblem;
      syncExtrasRedemption(authenticated.user, reward, { autoEquip: shouldAutoEquip });
      if (shouldAutoEquip) {
        await client.rpc("equip_emblem", {
          p_user_id: authenticated.user.id,
          p_emblem_id: reward.id,
        });
        const metaRes = await updateRemoteUserMetadata(
          authenticated.accessToken,
          authenticated.user,
          { equipped_emblem: reward.id },
        );
        if (metaRes?.ok && metaRes.user) {
          updateCachedUser(authenticated.accessToken, metaRes.user);
        }
        await req.app?.locals?.syncPlayerRoomsEmblem?.(authenticated.user.id, reward.id);
      }
      return sendJson(res, 200, {
        reward: {
          id: data[0].reward_id,
          name: data[0].reward_name,
          cost: data[0].cost_points,
        },
        points: data[0].remaining_points,
        redemptionId: data[0].redemption_id,
      });
    }

    const message = String(error?.message ?? "");
    if (message.includes("already owned")) {
      return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
    }
    if (message.includes("Insufficient points") || message.includes("Poin tidak cukup")) {
      return sendJson(res, 400, {
        error: `Poin tidak cukup. Dibutuhkan ${reward.cost} poin.`,
      });
    }
    if (message.includes("Unauthorized")) {
      return sendJson(res, 403, { error: "Authentication required" });
    }

    const fallback = redeemPlayerReward(authenticated.user, reward);
    if (!fallback.ok) {
      return sendJson(res, 400, { error: fallback.error });
    }

    if (fallback.wallet.equippedEmblem) {
      const metaRes = await updateRemoteUserMetadata(
        authenticated.accessToken,
        authenticated.user,
        { equipped_emblem: fallback.wallet.equippedEmblem },
      );
      if (metaRes?.ok && metaRes.user) {
        updateCachedUser(authenticated.accessToken, metaRes.user);
      }
      await req.app?.locals?.syncPlayerRoomsEmblem?.(
        authenticated.user.id,
        fallback.wallet.equippedEmblem,
      );
    }

    return sendJson(res, 200, {
      reward: {
        id: reward.id,
        name: reward.title,
        cost: reward.cost,
      },
      points: fallback.wallet.availablePoints,
      wallet: fallback.wallet,
    });
  } catch (error) {
    console.error("Reward redemption failed", error);
    return sendJson(res, 500, { error: "Hadiah belum dapat ditukarkan" });
  }
}
