import { getPlayerStats } from "./supabase.js";

export async function getPersistentWallet(client, user) {
  const [
    { data: profile, error: profileError },
    { data: redemptions, error: redemptionsError },
  ] = await Promise.all([
    client
      .from("profiles")
      .select("id, username, points, equipped_emblem")
      .eq("id", user.id)
      .maybeSingle(),
    client
      .from("reward_redemptions")
      .select("reward_id, cost_points, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
  ]);

  if (profileError) throw new Error("Unable to load point balance");
  if (redemptionsError) throw new Error("Unable to load reward redemptions");
  if (!profile) throw new Error("Player profile not found");

  const spentPoints = (redemptions ?? []).reduce(
    (total, redemption) => total + Number(redemption.cost_points ?? 0),
    0,
  );
  const localStats = getPlayerStats(user.id);
  const totalPoints = Number(profile.points ?? 0);

  return {
    profile,
    wallet: {
      totalPoints,
      spentPoints,
      availablePoints: Math.max(0, totalPoints - spentPoints),
      unlockedRewards: (redemptions ?? []).map((redemption) => ({
        rewardId: redemption.reward_id,
        unlockedAt: redemption.created_at,
      })),
      equippedEmblem: profile.equipped_emblem ?? null,
      matchesPlayed: localStats.matchesPlayed,
      multiplayerWins: localStats.multiplayerWins,
    },
  };
}
