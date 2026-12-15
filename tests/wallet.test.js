import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  getAuthenticatedClient,
  getPointsClient,
  getSupabaseClient,
} from "../api/_lib/supabase.js";
import { getPersistentWallet } from "../api/_lib/wallet.js";
import rewardsHandler from "../api/rewards.js";

function query(result) {
  const builder = {
    select() {
      return builder;
    },
    eq() {
      return builder;
    },
    order() {
      return builder;
    },
    maybeSingle() {
      return Promise.resolve(result);
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return builder;
}

test("builds point balance from persisted profile and redemption rows", async () => {
  const client = {
    from(table) {
      if (table === "profiles") {
        return query({
          data: {
            id: "player-1",
            username: "Player",
            points: 180,
            equipped_emblem: "emblem-id-sastrawan",
          },
          error: null,
        });
      }
      return query({
        data: [
          {
            reward_id: "star-id",
            cost_points: 15,
            created_at: "2026-12-15T00:00:00.000Z",
          },
          {
            reward_id: "poster-id-majas",
            cost_points: 35,
            created_at: "2026-12-15T01:00:00.000Z",
          },
        ],
        error: null,
      });
    },
  };

  const result = await getPersistentWallet(client, { id: "player-1" });
  assert.equal(result.wallet.totalPoints, 180);
  assert.equal(result.wallet.spentPoints, 50);
  assert.equal(result.wallet.availablePoints, 130);
  assert.deepEqual(
    result.wallet.unlockedRewards.map((reward) => reward.rewardId),
    ["star-id", "poster-id-majas"],
  );
  assert.equal(result.wallet.equippedEmblem, "emblem-id-sastrawan");
});

test("does not allow persistent scoring without a server-only Supabase key", () => {
  const oldUrl = process.env.SUPABASE_URL;
  const oldAnon = process.env.SUPABASE_ANON_KEY;
  const oldServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "test-anon-key";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.throws(
      () => getPointsClient("user-access-token"),
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
  } finally {
    if (oldUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = oldUrl;
    if (oldAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = oldAnon;
    if (oldServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = oldServiceRole;
  }
});

test("reward API debits and returns the persisted cross-device balance", async () => {
  const previous = {
    url: process.env.SUPABASE_URL,
    anon: process.env.SUPABASE_ANON_KEY,
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    const auth = getSupabaseClient();
    const { data: registration, error } = await auth.auth.signUp({
      email: `wallet-${randomUUID()}@example.com`,
      password: "test-password",
      options: { data: { username: "Wallet" } },
    });
    assert.equal(error, null);
    const user = registration.user;
    const client = getAuthenticatedClient(registration.session.access_token);
    const score = await client.rpc("submit_word", {
      p_user_id: user.id,
      p_word: "quiz",
      p_language: "en",
    });
    assert.equal(score.error, null);
    assert.equal(score.data[0].total_points, 22);

    const req = {
      method: "POST",
      headers: { cookie: `wgb_access=${registration.session.access_token}` },
      body: { rewardId: "star-id" },
    };
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(name, value) {
        this.headers[name] = value;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
      end() {},
    };

    await rewardsHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.wallet.totalPoints, 22);
    assert.equal(res.body.wallet.spentPoints, 15);
    assert.equal(res.body.wallet.availablePoints, 7);
    assert.deepEqual(
      res.body.wallet.unlockedRewards.map((reward) => reward.rewardId),
      ["star-id"],
    );

    const duplicateResponse = { ...res, statusCode: 200, body: undefined };
    await rewardsHandler(req, duplicateResponse);
    assert.equal(duplicateResponse.statusCode, 400);
    assert.match(duplicateResponse.body.error, /sudah dimiliki/);
  } finally {
    if (previous.url === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previous.url;
    if (previous.anon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = previous.anon;
    if (previous.serviceRole === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = previous.serviceRole;
    }
  }
});
