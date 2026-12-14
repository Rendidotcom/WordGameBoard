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
