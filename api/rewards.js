import { metric } from "@vercel/functions";
import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById, REWARDS_CATALOG } from "./_lib/rewards.js";
import { getPersistentWallet } from "./_lib/wallet.js";

export default async function handler(req, res) {
  const startedAt = performance.now();
  let outcome = "error";
  let action = req.method === "GET" ? "catalog" : "redeem";

  try {
    if (req.method === "GET") {
      if (!requireMethod(req, res, "GET")) {
        outcome = "rejected";
        return res;
      }
      res.setHeader("Cache-Control", "no-store");
    } else if (!requireMethod(req, res, "POST")) {
      outcome = "rejected";
      return res;
    }

    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      outcome = "unauthorized";
      return sendJson(res, 401, { error: "Authentication required" });
    }

    const client = getUserClient(authenticated.accessToken);
    if (req.method === "GET") {
      const { wallet } = await getPersistentWallet(client, authenticated.user);
      outcome = "success";
      return sendJson(res, 200, { catalog: REWARDS_CATALOG, wallet });
    }

    const { action: requestedAction, rewardId } = req.body ?? {};
    if (requestedAction === "equip") {
      action = "equip";
      const { data, error } = await client.rpc("equip_emblem", {
        p_user_id: authenticated.user.id,
        p_emblem_id: rewardId === null ? null : String(rewardId ?? ""),
      });
      if (error || !data?.[0]) {
        const message = error?.message ?? "";
        outcome = "rejected";
        return sendJson(res, message.includes("Unauthorized") ? 403 : 400, {
          error: message.includes("Emblem not owned")
            ? "Emblem belum ditukarkan"
            : "Emblem profil tidak dapat diperbarui",
        });
      }

      const { wallet } = await getPersistentWallet(client, authenticated.user);
      outcome = "success";
      return sendJson(res, 200, {
        equippedEmblem: data[0].equipped_emblem,
        wallet,
      });
    }

    const reward = getRewardById(String(rewardId ?? ""));
    if (!reward) {
      outcome = "rejected";
      return sendJson(res, 404, { error: "Hadiah tidak ditemukan" });
    }

    const { data, error } = await client.rpc("redeem_points", {
      p_user_id: authenticated.user.id,
      p_reward_id: reward.id,
    });

    if (error || !data?.[0]) {
      const message = error?.message ?? "";
      if (message.includes("Insufficient points")) {
        outcome = "rejected";
        return sendJson(res, 400, {
          error: `Poin belum cukup. Dibutuhkan ${reward.cost} poin.`,
        });
      }
      if (message.includes("Reward already owned") || message.includes("sudah dimiliki")) {
        outcome = "rejected";
        return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
      }
      if (message.includes("Unauthorized")) {
        outcome = "unauthorized";
        return sendJson(res, 403, { error: "Authentication required" });
      }
      console.error("Reward redemption failed", error);
      return sendJson(res, 500, {
        error: "Hadiah belum dapat ditukarkan. Pastikan migration Supabase sudah dijalankan.",
      });
    }

    let wallet = null;
    try {
      ({ wallet } = await getPersistentWallet(client, authenticated.user));
    } catch (error) {
      console.error("Reward redeemed but wallet refresh failed", error);
    }

    outcome = "success";
    return sendJson(res, 200, {
      message: `${reward.title} berhasil ditukarkan!`,
      reward,
      wallet,
    });
  } catch (error) {
    console.error("Reward request failed", error);
    return sendJson(res, 500, { error: "Permintaan hadiah gagal diproses" });
  } finally {
    metric("points.reward_operation", 1, { action, outcome });
    metric("points.reward_operation.duration_ms", performance.now() - startedAt, { action });
  }
}
