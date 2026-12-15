export const REWARDS = Object.freeze([
  Object.freeze({ id: "badge", name: "Badge Pemula", cost: 50 }),
  Object.freeze({ id: "theme", name: "Tema Eksklusif", cost: 100 }),
  Object.freeze({ id: "voucher", name: "Voucher Hadiah", cost: 250 }),
]);

export function getReward(rewardId) {
  return REWARDS.find((reward) => reward.id === rewardId) ?? null;
}
