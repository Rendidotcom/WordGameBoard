import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getReward } from "./_lib/rewards.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const rewardId =
    typeof req.body?.rewardId === "string" ? req.body.rewardId.trim() : "";
  const reward = getReward(rewardId);
  if (!reward) {
    return sendJson(res, 400, { error: "Hadiah tidak ditemukan" });
  }

  try {
    const client = getUserClient(authenticated.accessToken);
    const { data, error } = await client.rpc("redeem_points", {
      p_user_id: authenticated.user.id,
      p_reward_id: reward.id,
    });

    if (error) {
      const message = error.message ?? "";
      if (
        message.includes("Insufficient points") ||
        message.includes("Poin tidak cukup")
      ) {
        return sendJson(res, 400, {
          error: `Poin tidak cukup. Dibutuhkan ${reward.cost} poin.`,
        });
      }
      if (message.includes("Unauthorized")) {
        return sendJson(res, 403, { error: "Authentication required" });
      }
      console.error("Reward redemption failed", error);
      return sendJson(res, 500, { error: "Hadiah belum dapat ditukarkan" });
    }

    if (!data?.[0]) {
      return sendJson(res, 500, { error: "Hadiah belum dapat ditukarkan" });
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
  } catch (error) {
    console.error("Reward redemption failed", error);
    return sendJson(res, 500, { error: "Hadiah belum dapat ditukarkan" });
  }
}
