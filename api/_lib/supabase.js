import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { calculateScrabblePoints, normalizeWord } from "./game.js";
import { getRewardById } from "./rewards.js";

// In-memory fallback store used when Supabase env vars are not configured
const mockStore = {
  usersByEmail: new Map(),
  usersById: new Map(),
  sessionsByAccessToken: new Map(),
  sessionsByRefreshToken: new Map(),
  profiles: new Map(),
  moves: [],
  rewardRedemptions: [],
};

function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

function createMockSession(user) {
  const accessToken = `mock_access_${crypto.randomUUID()}`;
  const refreshToken = `mock_refresh_${crypto.randomUUID()}`;
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: 3600,
    user: {
      id: user.id,
      email: user.email,
      user_metadata: { ...(user.user_metadata ?? {}) },
    },
  };
  mockStore.sessionsByAccessToken.set(accessToken, session);
  mockStore.sessionsByRefreshToken.set(refreshToken, session);
  return session;
}

function createMockQuery(tableName, accessToken) {
  const filters = [];
  let orderConfig = null;
  let limitCount = null;
  let updatePatch = null;

  const builder = {
    select() {
      return builder;
    },
    update(patch) {
      updatePatch = patch && typeof patch === "object" ? { ...patch } : {};
      return builder;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return builder;
    },
    order(column, options = {}) {
      orderConfig = { column, ascending: options.ascending !== false };
      return builder;
    },
    limit(count) {
      limitCount = count;
      return builder;
    },
    async maybeSingle() {
      const result = await execute();
      return { data: result.data[0] ?? null, error: null };
    },
    async single() {
      const result = await execute();
      if (!result.data[0]) {
        return { data: null, error: new Error("Row not found") };
      }
      return { data: result.data[0], error: null };
    },
    then(resolve, reject) {
      return execute().then(resolve, reject);
    },
  };

  async function execute() {
    const session = accessToken
      ? mockStore.sessionsByAccessToken.get(accessToken)
      : null;
    if (!session) {
      return { data: [], error: new Error("Unauthorized") };
    }

    let rows = [];
    if (tableName === "profiles") {
      rows = [...mockStore.profiles.values()].filter(
        (profile) => profile.id === session.user.id,
      );
    } else if (tableName === "game_moves") {
      rows = mockStore.moves.filter(
        (move) => move.user_id === session.user.id,
      );
    } else if (tableName === "reward_redemptions") {
      rows = mockStore.rewardRedemptions.filter(
        (redemption) => redemption.user_id === session.user.id,
      );
    }

    for (const predicate of filters) {
      rows = rows.filter(predicate);
    }

    if (updatePatch && tableName === "profiles") {
      for (const row of rows) {
        Object.assign(row, updatePatch);
      }
      persistToDisk();
    }

    if (orderConfig) {
      const { column, ascending } = orderConfig;
      rows = [...rows].sort((a, b) => {
        if (a[column] === b[column]) return 0;
        const cmp = a[column] < b[column] ? -1 : 1;
        return ascending ? cmp : -cmp;
      });
    }

    if (typeof limitCount === "number") {
      rows = rows.slice(0, limitCount);
    }

    return { data: rows.map((row) => ({ ...row })), error: null };
  }

  return builder;
}

function createMockClient(accessToken = null) {
  return {
    auth: {
      async signUp({ email, password, options }) {
        const normalizedEmail = email.trim().toLowerCase();
        if (mockStore.usersByEmail.has(normalizedEmail)) {
          return {
            data: { user: null, session: null },
            error: new Error("User already registered"),
          };
        }

        const id = crypto.randomUUID();
        const username =
          options?.data?.username?.trim() || normalizedEmail.split("@")[0] || "Player";
        const userRecord = {
          id,
          email: normalizedEmail,
          passwordHash: hashPassword(password),
          user_metadata: { username },
        };
        mockStore.usersByEmail.set(normalizedEmail, userRecord);
        mockStore.usersById.set(id, userRecord);
        mockStore.profiles.set(id, {
          id,
          username,
          points: 0,
          equipped_emblem: null,
        });

        const session = createMockSession(userRecord);
        persistToDisk();
        return {
          data: {
            user: {
              id,
              email: normalizedEmail,
              user_metadata: { ...userRecord.user_metadata },
            },
            session,
          },
          error: null,
        };
      },

      async signInWithPassword({ email, password }) {
        const normalizedEmail = email.trim().toLowerCase();
        const userRecord = mockStore.usersByEmail.get(normalizedEmail);
        if (!userRecord || userRecord.passwordHash !== hashPassword(password)) {
          return {
            data: { user: null, session: null },
            error: new Error("Invalid login credentials"),
          };
        }

        const session = createMockSession(userRecord);
        persistToDisk();
        return {
          data: {
            user: {
              id: userRecord.id,
              email: userRecord.email,
              user_metadata: { ...(userRecord.user_metadata ?? {}) },
            },
            session,
          },
          error: null,
        };
      },

      async getUser(token) {
        const session = mockStore.sessionsByAccessToken.get(token);
        if (!session) {
          return { data: { user: null }, error: new Error("Invalid session") };
        }
        return { data: { user: session.user }, error: null };
      },

      async refreshSession({ refresh_token }) {
        const existing = mockStore.sessionsByRefreshToken.get(refresh_token);
        if (!existing) {
          return {
            data: { user: null, session: null },
            error: new Error("Invalid refresh token"),
          };
        }
        const session = createMockSession(existing.user);
        persistToDisk();
        return {
          data: { user: session.user, session },
          error: null,
        };
      },
    },

    from(tableName) {
      return createMockQuery(tableName, accessToken);
    },

    async rpc(fnName, params) {
      const session = accessToken
        ? mockStore.sessionsByAccessToken.get(accessToken)
        : null;
      if (!session) {
        return { data: null, error: new Error("Unauthorized") };
      }

      if (fnName === "submit_word") {
        const { p_user_id, p_word } = params ?? {};
        if (!p_user_id || p_user_id !== session.user.id) {
          return { data: null, error: new Error("Unauthorized") };
        }
        getOrCreateFallbackProfile(session.user);
        const profile = mockStore.profiles.get(p_user_id);
        if (!profile) {
          return { data: null, error: new Error("Profile not found") };
        }

        const normalized = normalizeWord(p_word);
        const addedPoints = calculateScrabblePoints(normalized);
        profile.points += addedPoints;
        const moveId = crypto.randomUUID();
        mockStore.moves.push({
          id: moveId,
          user_id: p_user_id,
          word: normalized,
          points: addedPoints,
          mode: "solo",
          created_at: new Date().toISOString(),
        });
        const extras = getOrCreateExtras(p_user_id);
        extras.lastKnownBasePoints = profile.points;
        if (extras.hydratedPoints > 0) {
          extras.hydratedBaseSnapshot = Math.max(
            extras.hydratedBaseSnapshot ?? 0,
            profile.points,
          );
        }
        persistToDisk();

        return {
          data: [
            {
              move_id: moveId,
              word: normalized,
              points: addedPoints,
              total_points: profile.points,
            },
          ],
          error: null,
        };
      }

      if (fnName === "credit_points") {
        const {
          p_user_id,
          p_move_id,
          p_word,
          p_points,
          p_language,
          p_mode,
          p_room_code,
        } = params ?? {};
        if (!p_user_id || p_user_id !== session.user.id) {
          return { data: null, error: new Error("Unauthorized") };
        }
        getOrCreateFallbackProfile(session.user);
        const profile = mockStore.profiles.get(p_user_id);
        const moveId = p_move_id || crypto.randomUUID();
        const normalized = normalizeWord(p_word);
        const points = Math.max(1, Math.round(Number(p_points ?? 0)));
        const existingInMoves = mockStore.moves.find((move) => move.id === moveId);
        const extras = getOrCreateExtras(p_user_id);
        const existingInExtras = extras.recentMoves.find((move) => move.id === moveId);

        if (!existingInMoves) {
          if (existingInExtras && !existingInExtras.syncedToDb) {
            existingInExtras.syncedToDb = true;
            if (existingInExtras.bucket === "hydrated") {
              extras.hydratedPoints = Math.max(0, extras.hydratedPoints - existingInExtras.points);
            } else if (existingInExtras.mode === "multiplayer") {
              extras.bonusPoints = Math.max(0, extras.bonusPoints - existingInExtras.points);
            } else {
              extras.fallbackSoloPoints = Math.max(0, extras.fallbackSoloPoints - existingInExtras.points);
            }
          }
          profile.points += points;
          mockStore.moves.push({
            id: moveId,
            user_id: p_user_id,
            word: normalized,
            points,
            language: p_language ?? "id",
            mode: p_mode ?? "multiplayer",
            room_code: p_room_code ?? null,
            created_at: new Date().toISOString(),
          });
          extras.lastKnownBasePoints = Math.max(extras.lastKnownBasePoints ?? 0, profile.points);
          persistToDisk();
        }
        return {
          data: [{
            move_id: moveId,
            word: normalized,
            points,
            total_points: profile.points,
          }],
          error: null,
        };
      }

      if (fnName === "redeem_points") {
        const { p_user_id, p_reward_id } = params ?? {};
        if (!p_user_id || p_user_id !== session.user.id) {
          return { data: null, error: new Error("Unauthorized") };
        }
        const reward = getRewardById(p_reward_id);
        if (!reward) {
          return { data: null, error: new Error("Reward not found") };
        }
        const result = redeemPlayerReward(session.user, reward);
        if (!result.ok) {
          return {
            data: null,
            error: new Error(
              result.error.includes("belum cukup")
                ? "Insufficient points"
                : result.error.includes("sudah dimiliki")
                  ? "Reward already owned"
                  : result.error,
            ),
          };
        }
        if (!mockStore.rewardRedemptions.some((r) => r.user_id === p_user_id && r.reward_id === reward.id)) {
          mockStore.rewardRedemptions.push({
            id: crypto.randomUUID(),
            user_id: p_user_id,
            reward_id: reward.id,
            reward_name: reward.title,
            cost_points: reward.cost,
            created_at: new Date().toISOString(),
          });
        }
        if (reward.category === "emblem" && result.wallet.equippedEmblem === reward.id) {
          const profile = mockStore.profiles.get(p_user_id);
          if (profile) profile.equipped_emblem = reward.id;
        }
        persistToDisk();
        return {
          data: [{
            redemption_id: crypto.randomUUID(),
            reward_id: reward.id,
            reward_name: reward.title,
            cost_points: reward.cost,
            remaining_points: result.wallet.availablePoints,
          }],
          error: null,
        };
      }

      if (fnName === "equip_emblem") {
        const { p_user_id, p_emblem_id } = params ?? {};
        if (!p_user_id || p_user_id !== session.user.id) {
          return { data: null, error: new Error("Unauthorized") };
        }
        const ownedRewardIds = mockStore.rewardRedemptions
          .filter((r) => r.user_id === p_user_id)
          .map((r) => r.reward_id);
        const equipped = equipPlayerEmblem(
          session.user,
          p_emblem_id === undefined ? null : p_emblem_id,
          { ownedRewardIds },
        );
        if (!equipped.ok) {
          return { data: null, error: new Error(equipped.error) };
        }
        return {
          data: [{ equipped_emblem: equipped.equippedEmblem }],
          error: null,
        };
      }

      return { data: null, error: new Error(`Unknown RPC function: ${fnName}`) };
    },
  };
}

let realClient;
let mockClientInstance;
let supabaseUnavailable = false;

function isNetworkFailure(error) {
  if (!error) return false;
  const name = String(error.name ?? "");
  const message = String(error.message ?? "");
  return (
    name === "AuthRetryableFetchError" ||
    message.includes("fetch failed") ||
    message.includes("ECONNREFUSED") ||
    message.includes("ENOTFOUND")
  );
}

function getMockClientSingleton() {
  mockClientInstance ??= createMockClient();
  return mockClientInstance;
}

function wrapSupabaseClient(supabase) {
  const mock = getMockClientSingleton();

  return {
    auth: {
      async signUp(args) {
        if (supabaseUnavailable) return mock.auth.signUp(args);
        try {
          const result = await supabase.auth.signUp(args);
          if (isNetworkFailure(result.error)) {
            console.warn("[AI Studio] Supabase unreachable — using in-memory mock store");
            supabaseUnavailable = true;
            return mock.auth.signUp(args);
          }
          return result;
        } catch (error) {
          if (isNetworkFailure(error)) {
            console.warn("[AI Studio] Supabase unreachable — using in-memory mock store");
            supabaseUnavailable = true;
            return mock.auth.signUp(args);
          }
          throw error;
        }
      },

      async signInWithPassword(args) {
        if (supabaseUnavailable) return mock.auth.signInWithPassword(args);
        try {
          const result = await supabase.auth.signInWithPassword(args);
          if (isNetworkFailure(result.error)) {
            console.warn("[AI Studio] Supabase unreachable — using in-memory mock store");
            supabaseUnavailable = true;
            return mock.auth.signInWithPassword(args);
          }
          return result;
        } catch (error) {
          if (isNetworkFailure(error)) {
            console.warn("[AI Studio] Supabase unreachable — using in-memory mock store");
            supabaseUnavailable = true;
            return mock.auth.signInWithPassword(args);
          }
          throw error;
        }
      },

      async getUser(token) {
        if (supabaseUnavailable || String(token ?? "").startsWith("mock_access_")) {
          return mock.auth.getUser(token);
        }
        try {
          const result = await supabase.auth.getUser(token);
          if (isNetworkFailure(result.error)) {
            supabaseUnavailable = true;
            return mock.auth.getUser(token);
          }
          return result;
        } catch (error) {
          if (isNetworkFailure(error)) {
            supabaseUnavailable = true;
            return mock.auth.getUser(token);
          }
          throw error;
        }
      },

      async refreshSession(args) {
        if (
          supabaseUnavailable ||
          String(args?.refresh_token ?? "").startsWith("mock_refresh_")
        ) {
          return mock.auth.refreshSession(args);
        }
        try {
          const result = await supabase.auth.refreshSession(args);
          if (isNetworkFailure(result.error)) {
            supabaseUnavailable = true;
            return mock.auth.refreshSession(args);
          }
          return result;
        } catch (error) {
          if (isNetworkFailure(error)) {
            supabaseUnavailable = true;
            return mock.auth.refreshSession(args);
          }
          throw error;
        }
      },
    },

    from(tableName) {
      return supabase.from(tableName);
    },

    rpc(fnName, params) {
      return supabase.rpc(fnName, params);
    },
  };
}

function getConfiguration() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return null;
  }

  return { url, anonKey };
}

export function getSupabaseClient() {
  const config = getConfiguration();
  if (!config || supabaseUnavailable) {
    if (!mockClientInstance) {
      console.warn(
        "[AI Studio] SUPABASE_URL / SUPABASE_ANON_KEY not available — using in-memory mock store",
      );
    }
    return getMockClientSingleton();
  }
  if (!realClient) {
    realClient = wrapSupabaseClient(createClient(config.url, config.anonKey));
  }
  return realClient;
}

export function getAuthenticatedClient(accessToken) {
  const config = getConfiguration();
  if (
    !config ||
    supabaseUnavailable ||
    String(accessToken ?? "").startsWith("mock_access_")
  ) {
    return createMockClient(accessToken);
  }
  return createClient(config.url, config.anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

const accountExtras = new Map();

let persistFilePath = null;

function getDefaultPersistencePath() {
  return path.join(process.cwd(), ".data", "wordgameboard-state.json");
}

function persistToDisk() {
  if (!persistFilePath) return;
  try {
    fs.mkdirSync(path.dirname(persistFilePath), { recursive: true });
    const payload = {
      users: [...mockStore.usersByEmail.values()],
      sessions: [...mockStore.sessionsByAccessToken.values()],
      profiles: [...mockStore.profiles.values()],
      moves: mockStore.moves.slice(-500),
      rewardRedemptions: mockStore.rewardRedemptions.slice(-500),
      accountExtras: [...accountExtras.entries()],
    };
    const serialized = JSON.stringify(payload);
    const tmpPath = `${persistFilePath}.tmp.${process.pid}`;
    try {
      fs.writeFileSync(tmpPath, serialized, "utf8");
      fs.renameSync(tmpPath, persistFilePath);
    } catch {
      fs.writeFileSync(persistFilePath, serialized, "utf8");
    }
  } catch {
    // Ignore disk persistence errors in read-only environments
  }
}

export function enableDiskPersistence(
  filePath = getDefaultPersistencePath(),
) {
  if (persistFilePath === filePath) return;
  persistFilePath = filePath;
  try {
    const legacyPath = path.join(os.tmpdir(), "wordgameboard-state.json");
    const sourcePath = fs.existsSync(persistFilePath)
      ? persistFilePath
      : fs.existsSync(legacyPath)
        ? legacyPath
        : null;
    if (!sourcePath) return;
    const raw = fs.readFileSync(sourcePath, "utf8");
    const parsed = JSON.parse(raw);
    for (const u of parsed.users ?? []) {
      if (u?.email && u?.id) {
        mockStore.usersByEmail.set(u.email, u);
        mockStore.usersById.set(u.id, u);
      }
    }
    for (const s of parsed.sessions ?? []) {
      if (s?.access_token && s?.refresh_token) {
        mockStore.sessionsByAccessToken.set(s.access_token, s);
        mockStore.sessionsByRefreshToken.set(s.refresh_token, s);
      }
    }
    for (const p of parsed.profiles ?? []) {
      if (p?.id) mockStore.profiles.set(p.id, p);
    }
    if (Array.isArray(parsed.moves)) {
      for (const m of parsed.moves) {
        if (m?.id && !mockStore.moves.some((x) => x.id === m.id)) {
          mockStore.moves.push(m);
        }
      }
    }
    if (Array.isArray(parsed.rewardRedemptions)) {
      for (const r of parsed.rewardRedemptions) {
        if (r?.id && !mockStore.rewardRedemptions.some((x) => x.id === r.id)) {
          mockStore.rewardRedemptions.push(r);
        }
      }
    }
    for (const [userId, extras] of parsed.accountExtras ?? []) {
      if (userId && extras && !accountExtras.has(userId)) {
        accountExtras.set(userId, extras);
      }
    }
  } catch {
    // Ignore corrupt or missing cache file
  }
}

const isTestProcess =
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => arg.includes("test"));
if (!isTestProcess) {
  enableDiskPersistence();
}

function getOrCreateExtras(userId) {
  let extras = accountExtras.get(userId);
  if (!extras) {
    extras = {
      bonusPoints: 0,
      fallbackSoloPoints: 0,
      hydratedPoints: 0,
      hydratedBaseSnapshot: 0,
      lastKnownBasePoints: null,
      spentPoints: 0,
      unlockedRewards: [],
      equippedEmblem: null,
      matchesPlayed: 0,
      multiplayerWins: 0,
      recentMoves: [],
    };
    accountExtras.set(userId, extras);
  }
  if (typeof extras.fallbackSoloPoints !== "number") {
    extras.fallbackSoloPoints = 0;
  }
  if (typeof extras.hydratedPoints !== "number") {
    extras.hydratedPoints = 0;
  }
  if (typeof extras.hydratedBaseSnapshot !== "number") {
    extras.hydratedBaseSnapshot = 0;
  }
  return extras;
}

export function getOrCreateFallbackProfile(user) {
  let profile = mockStore.profiles.get(user.id);
  if (!profile) {
    const metaUsername =
      typeof user.user_metadata?.username === "string"
        ? user.user_metadata.username.trim()
        : "";
    const emailPrefix =
      typeof user.email === "string" && user.email.includes("@")
        ? user.email.split("@")[0]
        : "";
    profile = {
      id: user.id,
      username: metaUsername || emailPrefix || "Player",
      points: 0,
      equipped_emblem: null,
    };
    mockStore.profiles.set(user.id, profile);
    persistToDisk();
  }
  return { ...profile };
}

export function getFallbackMoves(userId, limit = 30) {
  const extras = getOrCreateExtras(userId);
  const combined = [...mockStore.moves, ...extras.recentMoves]
    .filter((move) => move.user_id === userId);
  const seen = new Set();
  return combined
    .filter((move) => {
      if (seen.has(move.id)) return false;
      seen.add(move.id);
      return true;
    })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, limit)
    .map((move) => ({ ...move }));
}

export function recordFallbackMove(user, word, language = "en", customPoints = null, mode = "solo", roomCode = null) {
  mockStore.profiles.get(user.id) ?? getOrCreateFallbackProfile(user);
  const normalized = normalizeWord(word);
  const addedPoints = typeof customPoints === "number" && customPoints > 0
    ? customPoints
    : calculateScrabblePoints(normalized);
  const extras = getOrCreateExtras(user.id);
  if (mode === "multiplayer") {
    extras.bonusPoints += addedPoints;
  } else {
    extras.fallbackSoloPoints += addedPoints;
  }
  const move = {
    id: crypto.randomUUID(),
    user_id: user.id,
    word: normalized,
    points: addedPoints,
    language,
    mode,
    room_code: roomCode,
    syncedToDb: false,
    created_at: new Date().toISOString(),
  };
  extras.recentMoves.push(move);
  persistToDisk();
  const wallet = getPlayerWallet(user);
  return {
    move,
    word: normalized,
    points: addedPoints,
    total_points: wallet.totalPoints,
    wallet,
    language,
    mode,
  };
}

export function getPlayerWallet(user, basePoints = null) {
  const profile = getOrCreateFallbackProfile(user);
  const extras = getOrCreateExtras(user.id);
  if (typeof basePoints === "number") {
    extras.lastKnownBasePoints = Math.max(extras.lastKnownBasePoints ?? 0, basePoints);
  }
  const effectiveBase =
    typeof basePoints === "number"
      ? Math.max(basePoints, extras.lastKnownBasePoints ?? 0)
      : typeof extras.lastKnownBasePoints === "number"
        ? extras.lastKnownBasePoints
        : profile.points;
  const totalPoints =
    effectiveBase +
    extras.hydratedPoints +
    extras.fallbackSoloPoints +
    extras.bonusPoints;
  const availablePoints = Math.max(0, totalPoints - extras.spentPoints);
  return {
    totalPoints,
    spentPoints: extras.spentPoints,
    availablePoints,
    unlockedRewards: [...extras.unlockedRewards],
    equippedEmblem: extras.equippedEmblem,
    matchesPlayed: extras.matchesPlayed,
    multiplayerWins: extras.multiplayerWins,
  };
}

export function creditMultiplayerPoints(user, { word, points, language = "id", roomCode = null, moveId = null }) {
  const normalized = normalizeWord(word);
  const addedPoints = Math.max(1, Math.round(points));
  getOrCreateFallbackProfile(user);
  const extras = getOrCreateExtras(user.id);
  const id = moveId || crypto.randomUUID();
  const alreadyRecorded =
    extras.recentMoves.some((m) => m.id === id) ||
    mockStore.moves.some((m) => m.id === id);

  if (!alreadyRecorded) {
    extras.bonusPoints += addedPoints;
    const move = {
      id,
      user_id: user.id,
      word: normalized,
      points: addedPoints,
      language,
      mode: "multiplayer",
      room_code: roomCode,
      syncedToDb: false,
      created_at: new Date().toISOString(),
    };
    extras.recentMoves.push(move);
    persistToDisk();
    return {
      move,
      wallet: getPlayerWallet(user),
    };
  }

  const existing =
    extras.recentMoves.find((m) => m.id === id) ??
    mockStore.moves.find((m) => m.id === id);
  return {
    move: existing,
    wallet: getPlayerWallet(user),
  };
}

const pendingRemoteWrites = new Map();

function trackPendingRemoteWrite(userId, promise) {
  if (!userId || !promise) return;
  let list = pendingRemoteWrites.get(userId);
  if (!list) {
    list = new Set();
    pendingRemoteWrites.set(userId, list);
  }
  list.add(promise);
  promise.finally(() => {
    list.delete(promise);
    if (list.size === 0) {
      pendingRemoteWrites.delete(userId);
    }
  });
}

export async function flushPendingRemoteWrites(userId) {
  const list = pendingRemoteWrites.get(userId);
  if (!list || list.size === 0) return;
  await Promise.allSettled([...list]);
}

export function isRealRemoteToken(accessToken) {
  return (
    Boolean(getConfiguration()) &&
    !supabaseUnavailable &&
    Boolean(accessToken) &&
    !String(accessToken).startsWith("mock_access_")
  );
}

export async function updateRemoteUserMetadata(accessToken, user, patch) {
  if (!user?.id || !patch || typeof patch !== "object") {
    return { ok: false, user: null };
  }

  if (isRealRemoteToken(accessToken)) {
    const config = getConfiguration();
    try {
      const response = await fetch(`${config.url}/auth/v1/user`, {
        method: "PUT",
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: patch }),
      });
      if (response.ok) {
        const updatedUser = await response.json().catch(() => null);
        return { ok: true, user: updatedUser?.id ? updatedUser : null };
      }
    } catch {
      // Ignore transient network errors when updating user_metadata
    }
    return { ok: false, user: null };
  }

  const userRecord = mockStore.usersById.get(user.id);
  const nextMeta = {
    ...(userRecord?.user_metadata ?? user.user_metadata ?? {}),
    ...patch,
  };
  if (userRecord) {
    userRecord.user_metadata = nextMeta;
  }
  const session = accessToken ? mockStore.sessionsByAccessToken.get(accessToken) : null;
  if (session?.user) {
    session.user.user_metadata = { ...nextMeta };
  }
  if (typeof user === "object") {
    user.user_metadata = { ...nextMeta };
  }
  persistToDisk();
  return { ok: true, user: { ...user, user_metadata: nextMeta } };
}

export async function creditPersistedMove(accessToken, user, args, { nonBlockingRemote = false } = {}) {
  const normalized = normalizeWord(args.word);
  const addedPoints = Math.max(1, Math.round(args.points));
  const moveId = args.moveId || crypto.randomUUID();
  const language = args.language ?? "id";
  const roomCode = args.roomCode ?? null;

  if (isRealRemoteToken(accessToken)) {
    const syncRemote = async () => {
      try {
        const client = getAuthenticatedClient(accessToken);
        const { data, error } = await client.rpc("credit_points", {
          p_user_id: user.id,
          p_move_id: moveId,
          p_word: normalized,
          p_points: addedPoints,
          p_language: language,
          p_mode: "multiplayer",
          p_room_code: roomCode,
        });
        if (!error && data?.[0]) {
          const extras = getOrCreateExtras(user.id);
          const localEntry = extras.recentMoves.find((m) => m.id === moveId);
          if (localEntry && !localEntry.syncedToDb) {
            localEntry.syncedToDb = true;
            extras.bonusPoints = Math.max(0, extras.bonusPoints - addedPoints);
          }
          extras.lastKnownBasePoints = Math.max(
            extras.lastKnownBasePoints ?? 0,
            Number(data[0].total_points ?? 0),
          );
          persistToDisk();
          return {
            move: {
              id: data[0].move_id ?? moveId,
              user_id: user.id,
              word: data[0].word,
              points: data[0].points,
              language,
              mode: "multiplayer",
              room_code: roomCode,
              created_at: localEntry?.created_at ?? new Date().toISOString(),
            },
            wallet: getPlayerWallet(user, Number(data[0].total_points)),
          };
        }
      } catch {
        // Keep local fallback move when remote RPC fails transiently
      }
      return null;
    };

    if (nonBlockingRemote) {
      const localResult = creditMultiplayerPoints(user, {
        ...args,
        word: normalized,
        points: addedPoints,
        language,
        roomCode,
        moveId,
      });
      trackPendingRemoteWrite(user.id, syncRemote());
      return localResult;
    }

    const remoteResult = await syncRemote();
    if (remoteResult) return remoteResult;
    return creditMultiplayerPoints(user, {
      ...args,
      word: normalized,
      points: addedPoints,
      language,
      roomCode,
      moveId,
    });
  }

  if (accessToken) {
    const client = getAuthenticatedClient(accessToken);
    const { data, error } = await client.rpc("credit_points", {
      p_user_id: user.id,
      p_move_id: moveId,
      p_word: normalized,
      p_points: addedPoints,
      p_language: language,
      p_mode: "multiplayer",
      p_room_code: roomCode,
    });
    if (!error && data?.[0]) {
      const wallet = getPlayerWallet(user, data[0].total_points);
      return {
        move: {
          id: data[0].move_id ?? moveId,
          user_id: user.id,
          word: data[0].word,
          points: data[0].points,
          language,
          mode: "multiplayer",
          room_code: roomCode,
          created_at: new Date().toISOString(),
        },
        wallet,
      };
    }
  }

  return creditMultiplayerPoints(user, {
    ...args,
    word: normalized,
    points: addedPoints,
    language,
    roomCode,
    moveId,
  });
}

export function annotateSoloMoveMetadata(user, { moveId = null, word, points, language = "id" }) {
  const normalized = normalizeWord(word);
  const existing = moveId
    ? mockStore.moves.find((m) => m.id === moveId && m.user_id === user.id)
    : [...mockStore.moves]
        .reverse()
        .find((m) => m.user_id === user.id && m.word === normalized && !m.language);
  if (existing) {
    existing.language = language;
    existing.mode = "solo";
  } else {
    const extras = getOrCreateExtras(user.id);
    const id = moveId || crypto.randomUUID();
    const addedPts = Math.max(1, Math.round(points || calculateScrabblePoints(normalized)));
    if (extras.hydratedPoints > 0) {
      extras.hydratedBaseSnapshot += addedPts;
    }
    if (!extras.recentMoves.some((m) => m.id === id)) {
      extras.recentMoves.push({
        id,
        user_id: user.id,
        word: normalized,
        points: addedPts,
        language,
        mode: "solo",
        room_code: null,
        syncedToDb: true,
        created_at: new Date().toISOString(),
      });
    }
  }
  persistToDisk();
}

export function redeemPlayerReward(user, reward, basePoints = null) {
  const extras = getOrCreateExtras(user.id);
  if (extras.unlockedRewards.some((entry) => entry.rewardId === reward.id)) {
    return { ok: false, error: "Hadiah ini sudah dimiliki" };
  }
  const wallet = getPlayerWallet(user, basePoints);
  if (wallet.availablePoints < reward.cost) {
    return {
      ok: false,
      error: `Poin belum cukup. Butuh ${reward.cost} poin, tersisa ${wallet.availablePoints} poin.`,
    };
  }
  extras.spentPoints += reward.cost;
  extras.unlockedRewards.push({
    rewardId: reward.id,
    unlockedAt: new Date().toISOString(),
  });
  if (reward.category === "emblem" && !extras.equippedEmblem) {
    extras.equippedEmblem = reward.id;
    const profile = mockStore.profiles.get(user.id);
    if (profile) profile.equipped_emblem = reward.id;
  }
  persistToDisk();
  return { ok: true, wallet: getPlayerWallet(user, basePoints) };
}

export function syncExtrasRedemption(user, reward, { autoEquip = true } = {}) {
  const extras = getOrCreateExtras(user.id);
  if (!extras.unlockedRewards.some((entry) => entry.rewardId === reward.id)) {
    extras.unlockedRewards.push({
      rewardId: reward.id,
      unlockedAt: new Date().toISOString(),
    });
  }
  if (autoEquip && reward.category === "emblem" && !extras.equippedEmblem) {
    extras.equippedEmblem = reward.id;
    const profile = mockStore.profiles.get(user.id);
    if (profile) profile.equipped_emblem = reward.id;
  }
  persistToDisk();
  return extras;
}

export function syncExtrasFromRemote(user, { unlockedRewards = [], spentPoints = 0, equippedEmblem = undefined, basePoints = null } = {}) {
  getOrCreateFallbackProfile(user);
  const extras = getOrCreateExtras(user.id);
  let changed = false;

  if (typeof basePoints === "number") {
    const nextKnown = Math.max(extras.lastKnownBasePoints ?? 0, basePoints);
    if (nextKnown !== extras.lastKnownBasePoints) {
      extras.lastKnownBasePoints = nextKnown;
      changed = true;
    }
  }

  for (const entry of unlockedRewards) {
    if (entry?.rewardId && !extras.unlockedRewards.some((r) => r.rewardId === entry.rewardId)) {
      extras.unlockedRewards.push({
        rewardId: entry.rewardId,
        unlockedAt: entry.unlockedAt || new Date().toISOString(),
      });
      changed = true;
    }
  }

  if (typeof spentPoints === "number" && spentPoints > extras.spentPoints) {
    extras.spentPoints = spentPoints;
    changed = true;
  }

  if (equippedEmblem !== undefined && equippedEmblem !== extras.equippedEmblem) {
    if (equippedEmblem === null || extras.unlockedRewards.some((r) => r.rewardId === equippedEmblem)) {
      extras.equippedEmblem = equippedEmblem;
      const profile = mockStore.profiles.get(user.id);
      if (profile) profile.equipped_emblem = equippedEmblem;
      changed = true;
    }
  }

  if (changed) persistToDisk();
  return extras;
}

export function hydrateValidatedMoves(user, clientMoves = [], basePoints = null) {
  getOrCreateFallbackProfile(user);
  const extras = getOrCreateExtras(user.id);

  if (
    extras.hydratedPoints > 0 &&
    typeof basePoints === "number" &&
    basePoints > extras.hydratedBaseSnapshot
  ) {
    const absorbed = basePoints - extras.hydratedBaseSnapshot;
    extras.hydratedPoints = Math.max(0, extras.hydratedPoints - absorbed);
    extras.hydratedBaseSnapshot = basePoints;
    persistToDisk();
  }

  if (!Array.isArray(clientMoves) || !clientMoves.length) {
    return getPlayerWallet(user, basePoints);
  }

  const currentWallet = getPlayerWallet(user, basePoints);
  const existingMoves = getFallbackMoves(user.id, 500);
  const existingIds = new Set(existingMoves.map((m) => m.id));
  const existingPointsSum = existingMoves.reduce(
    (sum, m) => sum + Math.max(0, Number(m.points ?? 0)),
    0,
  );

  let clientValidPoints = 0;
  const candidates = [];
  for (const raw of clientMoves.slice(0, 100)) {
    if (!raw || typeof raw !== "object") continue;
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : null;
    if (!id || existingIds.has(id)) continue;

    let normalized;
    let baseWordScore;
    try {
      normalized = normalizeWord(raw.word);
      baseWordScore = calculateScrabblePoints(normalized);
    } catch {
      continue;
    }

    const pts = Math.round(Number(raw.points ?? 0));
    if (!Number.isFinite(pts) || pts < 1 || pts > baseWordScore * 9 + 50) {
      continue;
    }

    candidates.push({
      id,
      user_id: user.id,
      word: normalized,
      points: pts,
      language: typeof raw.language === "string" ? raw.language : "id",
      mode: raw.mode === "multiplayer" ? "multiplayer" : "solo",
      room_code: typeof raw.room_code === "string" ? raw.room_code : null,
      bucket: "hydrated",
      syncedToDb: false,
      created_at:
        typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    });
    clientValidPoints += pts;
  }

  const accountedPoints = Math.max(currentWallet.totalPoints, existingPointsSum);
  const totalCandidateAndExisting = existingPointsSum + clientValidPoints;
  if (candidates.length > 0 && totalCandidateAndExisting > accountedPoints) {
    const delta = totalCandidateAndExisting - accountedPoints;
    for (const move of candidates) {
      existingIds.add(move.id);
      extras.recentMoves.push(move);
    }
    extras.hydratedPoints += delta;
    extras.hydratedBaseSnapshot =
      typeof basePoints === "number"
        ? Math.max(basePoints, extras.lastKnownBasePoints ?? 0)
        : extras.lastKnownBasePoints ?? mockStore.profiles.get(user.id)?.points ?? 0;
    persistToDisk();
  }

  return getPlayerWallet(user, basePoints);
}

function toUuidFormat(rawId) {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof rawId === "string" && uuidRegex.test(rawId.trim())) {
    return rawId.trim().toLowerCase();
  }
  const hex = crypto.createHash("sha256").update(String(rawId ?? "")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function syncMovesToDatabase(accessToken, user, clientMoves = []) {
  await flushPendingRemoteWrites(user.id);
  const client = getAuthenticatedClient(accessToken);
  const { data: profileRow, error: profileError } = await client
    .from("profiles")
    .select("points")
    .eq("id", user.id)
    .maybeSingle();
  let basePoints = !profileError && typeof profileRow?.points === "number" ? profileRow.points : null;

  hydrateValidatedMoves(user, clientMoves, basePoints);

  if (isRealRemoteToken(accessToken)) {
    const extras = getOrCreateExtras(user.id);
    const localUnsynced = extras.recentMoves.filter((m) => !m.syncedToDb);
    const combinedInput = [
      ...localUnsynced,
      ...(Array.isArray(clientMoves) ? clientMoves : []),
    ];

    if (combinedInput.length > 0) {
      const { data: existingRows, error: existingErr } = await client
        .from("game_moves")
        .select("id")
        .eq("user_id", user.id)
        .limit(200);
      const remoteIds = new Set(
        (!existingErr && Array.isArray(existingRows) ? existingRows : []).map((r) => r.id),
      );
      const currentDbPoints = typeof basePoints === "number" ? basePoints : 0;
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      let totalKnownClientPoints = 0;
      const seenCandidateIds = new Set();
      const validatedCandidates = [];
      for (const raw of combinedInput.slice(0, 120)) {
        if (!raw || typeof raw !== "object") continue;
        let normalized;
        let baseWordScore;
        try {
          normalized = normalizeWord(raw.word);
          baseWordScore = calculateScrabblePoints(normalized);
        } catch {
          continue;
        }
        const pts = Math.round(Number(raw.points ?? 0));
        if (!Number.isFinite(pts) || pts < 1 || pts > baseWordScore * 9 + 50) continue;

        const rawId = typeof raw.id === "string" ? raw.id.trim() : "";
        const isNativeUuid = uuidRegex.test(rawId);
        const moveUuid = toUuidFormat(rawId || `${normalized}-${raw.created_at || Date.now()}`);
        if (seenCandidateIds.has(moveUuid)) continue;
        seenCandidateIds.add(moveUuid);

        totalKnownClientPoints += pts;
        if (remoteIds.has(moveUuid) || (rawId && remoteIds.has(rawId))) {
          const matchedLocal = extras.recentMoves.find(
            (m) => !m.syncedToDb && (m.id === rawId || m.id === moveUuid),
          );
          if (matchedLocal) {
            matchedLocal.syncedToDb = true;
            if (matchedLocal.bucket === "hydrated") {
              extras.hydratedPoints = Math.max(0, extras.hydratedPoints - matchedLocal.points);
            } else if (matchedLocal.mode === "multiplayer") {
              extras.bonusPoints = Math.max(0, extras.bonusPoints - matchedLocal.points);
            } else {
              extras.fallbackSoloPoints = Math.max(0, extras.fallbackSoloPoints - matchedLocal.points);
            }
          }
          continue;
        }
        validatedCandidates.push({
          id: moveUuid,
          rawId,
          isNativeUuid,
          word: normalized,
          points: pts,
          language: typeof raw.language === "string" ? raw.language : "id",
          mode: raw.mode === "multiplayer" ? "multiplayer" : "solo",
          room_code: typeof raw.room_code === "string" ? raw.room_code : null,
        });
      }

      validatedCandidates.sort((a, b) => Number(b.isNativeUuid) - Number(a.isNativeUuid));

      const targetPoints = Math.max(
        totalKnownClientPoints,
        currentDbPoints + extras.hydratedPoints + extras.fallbackSoloPoints + extras.bonusPoints,
      );
      let remainingBudget = Math.max(0, targetPoints - currentDbPoints);

      if (validatedCandidates.length > 0 && remainingBudget > 0) {
        for (const move of validatedCandidates) {
          if (remainingBudget <= 0) break;
          if (move.points > remainingBudget) continue;
          const { data: rpcData, error: rpcErr } = await client.rpc("credit_points", {
            p_user_id: user.id,
            p_move_id: move.id,
            p_word: move.word,
            p_points: move.points,
            p_language: move.language,
            p_mode: move.mode,
            p_room_code: move.room_code,
          });
          if (!rpcErr && rpcData?.[0]?.total_points !== undefined) {
            basePoints = Number(rpcData[0].total_points);
            remainingBudget -= move.points;
            const matchedLocal = extras.recentMoves.find(
              (m) => !m.syncedToDb && (m.id === move.rawId || m.id === move.id),
            );
            if (matchedLocal) {
              matchedLocal.syncedToDb = true;
              if (matchedLocal.bucket === "hydrated") {
                extras.hydratedPoints = Math.max(0, extras.hydratedPoints - matchedLocal.points);
              } else if (matchedLocal.mode === "multiplayer") {
                extras.bonusPoints = Math.max(0, extras.bonusPoints - matchedLocal.points);
              } else {
                extras.fallbackSoloPoints = Math.max(0, extras.fallbackSoloPoints - matchedLocal.points);
              }
            } else if (extras.hydratedPoints > 0) {
              extras.hydratedPoints = Math.max(0, extras.hydratedPoints - move.points);
            }
            extras.hydratedBaseSnapshot = Math.max(extras.hydratedBaseSnapshot ?? 0, basePoints);
            extras.lastKnownBasePoints = Math.max(extras.lastKnownBasePoints ?? 0, basePoints);
          } else {
            break;
          }
        }
        persistToDisk();
      }
    }
  }

  return getPlayerWallet(user, basePoints);
}

export function equipPlayerEmblem(user, rewardId, options = {}) {
  const extras = getOrCreateExtras(user.id);
  const profile = mockStore.profiles.get(user.id);

  if (rewardId === null) {
    extras.equippedEmblem = null;
    if (profile) profile.equipped_emblem = null;
    persistToDisk();
    return { ok: true, equippedEmblem: null };
  }

  const normalizedId = String(rewardId ?? "").trim();
  const reward = getRewardById(normalizedId);
  if (!reward || reward.category !== "emblem") {
    return { ok: false, error: "Emblem tidak ditemukan" };
  }

  const remoteOwned = Array.isArray(options?.ownedRewardIds)
    ? options.ownedRewardIds.includes(normalizedId)
    : false;
  if (remoteOwned && !extras.unlockedRewards.some((entry) => entry.rewardId === normalizedId)) {
    extras.unlockedRewards.push({
      rewardId: normalizedId,
      unlockedAt: new Date().toISOString(),
    });
  }

  const owned = extras.unlockedRewards.some((entry) => entry.rewardId === normalizedId);
  if (!owned) {
    return { ok: false, error: "Emblem belum ditukarkan" };
  }

  extras.equippedEmblem = normalizedId;
  if (profile) profile.equipped_emblem = normalizedId;
  persistToDisk();
  return { ok: true, equippedEmblem: normalizedId };
}

export function reconcilePlayerAccount(
  user,
  { syncMoves = [], syncUnlockedRewardIds = [] } = {},
  basePoints = null,
) {
  getOrCreateFallbackProfile(user);
  const extras = getOrCreateExtras(user.id);
  const seenIds = new Set();

  for (const m of mockStore.moves) {
    if (m?.user_id === user.id && m?.id) seenIds.add(m.id);
  }
  for (const m of extras.recentMoves) {
    if (m?.id) seenIds.add(m.id);
  }

  let changed = false;

  if (Array.isArray(syncMoves)) {
    for (const raw of syncMoves.slice(0, 100)) {
      const id = typeof raw?.id === "string" ? raw.id.trim() : "";
      if (!id || id.length > 120 || seenIds.has(id)) continue;

      const normalized = normalizeWord(raw?.word);
      let baseScrabble = 0;
      try {
        baseScrabble = calculateScrabblePoints(normalized);
      } catch {
        continue;
      }

      const rawPts = Number(raw?.points);
      if (!Number.isFinite(rawPts) || rawPts <= 0) continue;
      // Cap restored points to prevent client tampering (max Scrabble 3x word + letter bonus)
      const safePoints = Math.min(Math.round(rawPts), baseScrabble * 4);
      const mode = raw?.mode === "multiplayer" ? "multiplayer" : "solo";
      const language =
        typeof raw?.language === "string" && ["id", "en", "su"].includes(raw.language.toLowerCase())
          ? raw.language.toLowerCase()
          : "id";

      seenIds.add(id);
      if (mode === "multiplayer") {
        extras.bonusPoints += safePoints;
      } else {
        extras.fallbackSoloPoints += safePoints;
      }
      extras.recentMoves.push({
        id,
        user_id: user.id,
        word: normalized,
        points: safePoints,
        language,
        mode,
        room_code: typeof raw?.room_code === "string" ? raw.room_code : null,
        created_at:
          typeof raw?.created_at === "string" && raw.created_at
            ? raw.created_at
            : new Date().toISOString(),
      });
      changed = true;
    }
  }

  if (Array.isArray(syncUnlockedRewardIds)) {
    for (const rawId of syncUnlockedRewardIds) {
      const reward = getRewardById(String(rawId ?? ""));
      if (!reward) continue;
      if (extras.unlockedRewards.some((entry) => entry.rewardId === reward.id)) {
        continue;
      }
      extras.unlockedRewards.push({
        rewardId: reward.id,
        unlockedAt: new Date().toISOString(),
      });
      extras.spentPoints += reward.cost;
      changed = true;
    }
  }

  if (changed) {
    persistToDisk();
  }
  return getPlayerWallet(user, basePoints);
}

export function recordMatchCompletion(userId, won = false) {
  const extras = getOrCreateExtras(userId);
  extras.matchesPlayed += 1;
  if (won) extras.multiplayerWins += 1;
  persistToDisk();
}
