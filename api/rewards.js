import { getRequestUser, getUserClient, updateCachedUser } from "./_lib/auth.js";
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
  updateRemoteUserMetadata,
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

async function persistEquippedEmblemRemote(authenticated, client, equippedEmblem) {
  let dbPersisted = false;

  const rpcRes = await client.rpc("equip_emblem", {
    p_user_id: authenticated.user.id,
    p_emblem_id: equippedEmblem,
  });
  if (!rpcRes.error) {
    dbPersisted = true;
  } else {
    const updateRes = await client
      .from("profiles")
      .update({ equipped_emblem: equippedEmblem })
      .eq("id", authenticated.user.id)
      .select("equipped_emblem")
      .maybeSingle();
    if (!updateRes.error && updateRes.data) {
      dbPersisted = true;
    }
  }

  const metaRes = await updateRemoteUserMetadata(
    authenticated.accessToken,
    authenticated.user,
    { equipped_emblem: equippedEmblem },
  );
  if (metaRes?.ok && metaRes.user) {
    authenticated.user = metaRes.user;
    updateCachedUser(authenticated.accessToken, metaRes.user);
  }

  return dbPersisted || Boolean(metaRes?.ok);
}

async function buildPersistentWallet(authenticated, client, { preserveLocalEmblem = false } = {}) {
  const [{ basePoints, equippedEmblem: remoteDbEmblem }, redemptionsRes] = await Promise.all([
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

  const preWallet = getPlayerWallet(authenticated.user, basePoints);
  const unlockedRewards = mergeUnlockedLists(remoteUnlocked, preWallet.unlockedRewards);
  const authoritativeEmblem = preserveLocalEmblem
    ? preWallet.equippedEmblem
    : resolveAuthoritativeEmblem({
        user: authenticated.user,
        remoteDbEmblem,
        walletEmblem: preWallet.equippedEmblem,
        unlockedRewards,
        redemptionError: redemptionsRes.error,
      });

  if (!redemptionsRes.error || authoritativeEmblem !== undefined || typeof basePoints === "number") {
    syncExtrasFromRemote(authenticated.user, {
      unlockedRewards: remoteUnlocked,
      spentPoints: remoteSpent,
      equippedEmblem: authoritativeEmblem,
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
    unlockedRewards,
    equippedEmblem: authoritativeEmblem ?? null,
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

  const { action, rewardId, clientMoves, clientUnlockedRewards } = req.body ?? {};
  const client = getUserClient(authenticated.accessToken);

  if (action === "equip") {
    const targetEmblem =
      rewardId === null || rewardId === undefined || rewardId === ""
        ? null
        : String(rewardId).trim().toLowerCase();

    let rewardItem = null;
    if (targetEmblem !== null) {
      rewardItem = getRewardById(targetEmblem);
      if (!rewardItem || rewardItem.category !== "emblem") {
        return sendJson(res, 400, { error: "Emblem tidak ditemukan" });
      }
    }

    const { data: ownedRows, error: ownedLookupError } = targetEmblem
      ? await client
          .from("reward_redemptions")
          .select("reward_id")
          .eq("user_id", authenticated.user.id)
          .eq("reward_id", targetEmblem)
      : { data: [], error: null };

    const ownedRewardIds = Array.isArray(ownedRows)
      ? ownedRows.map((row) => String(row.reward_id).trim().toLowerCase())
      : [];

    if (
      targetEmblem &&
      !ownedRewardIds.includes(targetEmblem) &&
      Array.isArray(clientUnlockedRewards) &&
      clientUnlockedRewards.map((id) => String(id).trim().toLowerCase()).includes(targetEmblem)
    ) {
      if (isRealRemoteToken(authenticated.accessToken) || (Array.isArray(clientMoves) && clientMoves.length > 0)) {
        await syncMovesToDatabase(
          authenticated.accessToken,
          authenticated.user,
          Array.isArray(clientMoves) ? clientMoves : [],
        );
      }

      const { data: redeemedData, error: redeemErr } = await client.rpc("redeem_points", {
        p_user_id: authenticated.user.id,
        p_reward_id: targetEmblem,
      });
      if (!redeemErr && redeemedData?.[0]) {
        ownedRewardIds.push(targetEmblem);
        syncExtrasRedemption(authenticated.user, rewardItem, { autoEquip: false });
      } else if (String(redeemErr?.message ?? "").includes("already owned")) {
        ownedRewardIds.push(targetEmblem);
        syncExtrasRedemption(authenticated.user, rewardItem, { autoEquip: false });
      } else if (ownedLookupError) {
        const currentWallet = getPlayerWallet(authenticated.user);
        if (currentWallet.totalPoints >= rewardItem.cost) {
          ownedRewardIds.push(targetEmblem);
          syncExtrasRedemption(authenticated.user, rewardItem, { autoEquip: false });
        }
      }
    }

    const result = equipPlayerEmblem(authenticated.user, targetEmblem, {
      ownedRewardIds,
    });
    if (!result.ok) {
      return sendJson(res, 400, { error: result.error });
    }

    const remoteSaved = await persistEquippedEmblemRemote(
      authenticated,
      client,
      result.equippedEmblem,
    );

    await req.app?.locals?.syncPlayerRoomsEmblem?.(
      authenticated.user.id,
      result.equippedEmblem,
    );

    const wallet = await buildPersistentWallet(authenticated, client, {
      preserveLocalEmblem: !remoteSaved,
    });
    return sendJson(res, 200, {
      equippedEmblem: result.equippedEmblem,
      wallet: { ...wallet, equippedEmblem: result.equippedEmblem },
    });
  }

  const normalizedRewardId = String(rewardId ?? "").trim().toLowerCase();
  const reward = getRewardById(normalizedRewardId);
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
    const metaEmblem = authenticated.user?.user_metadata?.equipped_emblem;
    const hasEquipped = Boolean(metaEmblem ?? snapBefore.equippedEmblem ?? currentWallet.equippedEmblem);
    const shouldAutoEquip = reward.category === "emblem" && !hasEquipped;
    syncExtrasRedemption(authenticated.user, reward, { autoEquip: shouldAutoEquip });

    let remoteSaved = false;
    if (shouldAutoEquip) {
      remoteSaved = await persistEquippedEmblemRemote(authenticated, client, reward.id);
      await req.app?.locals?.syncPlayerRoomsEmblem?.(authenticated.user.id, reward.id);
    }

    const wallet = await buildPersistentWallet(authenticated, client, {
      preserveLocalEmblem: shouldAutoEquip && !remoteSaved,
    });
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

  let remoteSaved = false;
  if (result.wallet.equippedEmblem) {
    remoteSaved = await persistEquippedEmblemRemote(
      authenticated,
      client,
      result.wallet.equippedEmblem,
    );
    await req.app?.locals?.syncPlayerRoomsEmblem?.(
      authenticated.user.id,
      result.wallet.equippedEmblem,
    );
  }

  const wallet = await buildPersistentWallet(authenticated, client, {
    preserveLocalEmblem: Boolean(result.wallet.equippedEmblem) && !remoteSaved,
  });
  return sendJson(res, 200, {
    message: `${reward.title} berhasil ditukarkan!`,
    reward,
    wallet,
  });
}
