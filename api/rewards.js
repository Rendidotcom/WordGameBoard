import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getRewardById, REWARDS_CATALOG } from "./_lib/rewards.js";
import {
  equipPlayerEmblem,
  flushPendingRemoteWrites,
  getPlayerWallet,
  hydrateValidatedMoves,
  isRealRemoteToken,
  redeemPlayerReward,
  syncExtrasFromRemote,
  syncExtrasRedemption,
  syncMovesToDatabase,
} from "./_lib/supabase.js";

async function getProfileSnapshot(authenticated) {
  const client = getUserClient(authenticated.accessToken);
  const full = await client
    .from("profiles")
    .select("points, equipped_emblem")
    .eq("id", authenticated.user.id)
    .maybeSingle();
  if (!full.error) {
    return {
      basePoints: typeof full.data?.points === "number" ? full.data.points : null,
      equippedEmblem: full.data?.equipped_emblem ?? null,
    };
  }
  const basic = await client
    .from("profiles")
    .select("points")
    .eq("id", authenticated.user.id)
    .maybeSingle();
  return {
    basePoints: !basic.error && typeof basic.data?.points === "number" ? basic.data.points : null,
    equippedEmblem: undefined,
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

  if (!redemptionsRes.error || remoteEmblem !== undefined || typeof basePoints === "number") {
    syncExtrasFromRemote(authenticated.user, {
      unlockedRewards: remoteUnlocked,
      spentPoints: remoteSpent,
      equippedEmblem: remoteEmblem,
      basePoints,
    });
  }

  const wallet = getPlayerWallet(authenticated.user, basePoints);
  const totalPoints = Math.max(basePoints ?? 0, wallet.totalPoints);
  const spentPoints = Math.max(remoteSpent, wallet.spentPoints);
  const availablePoints = Math.max(0, totalPoints - spentPoints);

  return {
    totalPoints,
    spentPoints,
    availablePoints,
    unlockedRewards: mergeUnlockedLists(remoteUnlocked, wallet.unlockedRewards),
    equippedEmblem:
      remoteEmblem !== undefined ? remoteEmblem : (wallet.equippedEmblem ?? null),
    matchesPlayed: wallet.matchesPlayed,
    multiplayerWins: wallet.multiplayerWins,
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    if (!requireMethod(req, res, "GET")) return res;
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      return sendJson(res, 401, { error: "Authentication required" });
    }
    await flushPendingRemoteWrites(authenticated.user.id);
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

  await flushPendingRemoteWrites(authenticated.user.id);

  const { action, rewardId, clientMoves } = req.body ?? {};
  const client = getUserClient(authenticated.accessToken);

  if (action === "equip") {
    const targetEmblem = rewardId === null ? null : String(rewardId ?? "").trim();
    if (targetEmblem !== null) {
      const rewardItem = getRewardById(targetEmblem);
      if (!rewardItem || rewardItem.category !== "emblem") {
        return sendJson(res, 400, { error: "Emblem tidak ditemukan" });
      }
    }

    const { data: ownedRows } = targetEmblem
      ? await client
          .from("reward_redemptions")
          .select("reward_id")
          .eq("user_id", authenticated.user.id)
          .eq("reward_id", targetEmblem)
      : { data: [] };

    const ownedRewardIds = Array.isArray(ownedRows)
      ? ownedRows.map((row) => row.reward_id)
      : [];

    const result = equipPlayerEmblem(authenticated.user, targetEmblem, {
      ownedRewardIds,
    });
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }

    await client
      .from("profiles")
      .update({ equipped_emblem: result.equippedEmblem })
      .eq("id", authenticated.user.id);

    await req.app?.locals?.syncPlayerRoomsEmblem?.(
      authenticated.user.id,
      result.equippedEmblem,
    );

    const wallet = await buildPersistentWallet(authenticated, client);
    return sendJson(res, 200, {
      equippedEmblem: result.equippedEmblem,
      wallet: { ...wallet, equippedEmblem: result.equippedEmblem },
    });
  }

  const reward = getRewardById(String(rewardId ?? "").trim());
  if (!reward) {
    return sendJson(res, 404, { error: "Hadiah tidak ditemukan" });
  }

  // Ensure any recent Solo/Multiplayer points on server/client are persisted to Supabase first
  if (isRealRemoteToken(authenticated.accessToken) || (Array.isArray(clientMoves) && clientMoves.length > 0)) {
    await syncMovesToDatabase(
      authenticated.accessToken,
      authenticated.user,
      Array.isArray(clientMoves) ? clientMoves : [],
    );
  }

  const { data: redemptionRows, error: redemptionLookupError } = await client
    .from("reward_redemptions")
    .select("reward_id")
    .eq("user_id", authenticated.user.id)
    .eq("reward_id", reward.id);
  const currentWallet = getPlayerWallet(authenticated.user);
  const alreadyOwnedRemote = !redemptionLookupError && Boolean(redemptionRows?.length);
  const alreadyOwnedLocal = currentWallet.unlockedRewards.some(
    (entry) => entry.rewardId === reward.id,
  );
  if (alreadyOwnedRemote) {
    syncExtrasRedemption(authenticated.user, reward, { autoEquip: false });
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }
  if (alreadyOwnedLocal && !isRealRemoteToken(authenticated.accessToken)) {
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }

  const { data, error } = await client.rpc("redeem_points", {
    p_user_id: authenticated.user.id,
    p_reward_id: reward.id,
  });

  if (!error && data?.[0]) {
    const snapBefore = await getProfileSnapshot(authenticated);
    const hasEquipped = Boolean(snapBefore.equippedEmblem ?? currentWallet.equippedEmblem);
    const shouldAutoEquip = reward.category === "emblem" && !hasEquipped;
    syncExtrasRedemption(authenticated.user, reward, { autoEquip: shouldAutoEquip });

    if (shouldAutoEquip) {
      await client
        .from("profiles")
        .update({ equipped_emblem: reward.id })
        .eq("id", authenticated.user.id);
      await req.app?.locals?.syncPlayerRoomsEmblem?.(authenticated.user.id, reward.id);
    }

    const wallet = await buildPersistentWallet(authenticated, client);
    return sendJson(res, 200, {
      message: `${reward.title} berhasil ditukarkan!`,
      reward,
      wallet,
    });
  }

  const errorMessage = String(error?.message ?? "");
  if (errorMessage.includes("already owned")) {
    syncExtrasRedemption(authenticated.user, reward, { autoEquip: false });
    return sendJson(res, 400, { error: "Hadiah ini sudah dimiliki" });
  }

  const { basePoints } = await getProfileSnapshot(authenticated);
  hydrateValidatedMoves(authenticated.user, clientMoves, basePoints);
  const result = redeemPlayerReward(authenticated.user, reward, basePoints);
  if (!result.ok) {
    return sendJson(res, 400, { error: result.error });
  }

  if (result.wallet.equippedEmblem) {
    await client
      .from("profiles")
      .update({ equipped_emblem: result.wallet.equippedEmblem })
      .eq("id", authenticated.user.id);
    await req.app?.locals?.syncPlayerRoomsEmblem?.(
      authenticated.user.id,
      result.wallet.equippedEmblem,
    );
  }

  const wallet = await buildPersistentWallet(authenticated, client);
  return sendJson(res, 200, {
    message: `${reward.title} berhasil ditukarkan!`,
    reward,
    wallet,
  });
}
