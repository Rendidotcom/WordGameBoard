import crypto from "node:crypto";
import { getAuthenticatedClient, getSupabaseClient } from "./supabase.js";

const ACCESS_COOKIE = "wgb_access";
const REFRESH_COOKIE = "wgb_refresh";
const VERIFIED_TOKEN_CACHE = new Map();
const TOKEN_CACHE_MAX_TTL_MS = 15_000;

function getTokenCacheKey(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function getJwtExpiryMs(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof payload?.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function getCachedUser(token) {
  const key = getTokenCacheKey(token);
  const entry = VERIFIED_TOKEN_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    VERIFIED_TOKEN_CACHE.delete(key);
    return null;
  }
  return entry.user;
}

function cacheVerifiedUser(token, user) {
  if (!token || !user?.id || String(token).startsWith("mock_access_")) return;
  const jwtExpMs = getJwtExpiryMs(token);
  const now = Date.now();
  const maxUntil = now + TOKEN_CACHE_MAX_TTL_MS;
  const expiresAt = jwtExpMs ? Math.min(maxUntil, jwtExpMs - 1000) : maxUntil;
  if (expiresAt <= now) return;
  if (VERIFIED_TOKEN_CACHE.size > 500) {
    VERIFIED_TOKEN_CACHE.clear();
  }
  VERIFIED_TOKEN_CACHE.set(getTokenCacheKey(token), { user, expiresAt });
}

export function updateCachedUser(token, user) {
  if (!token || !user?.id || String(token).startsWith("mock_access_")) return;
  const key = getTokenCacheKey(token);
  const existing = VERIFIED_TOKEN_CACHE.get(key);
  if (existing && Date.now() < existing.expiresAt) {
    VERIFIED_TOKEN_CACHE.set(key, { user, expiresAt: existing.expiresAt });
  } else {
    cacheVerifiedUser(token, user);
  }
}

function parseCookies(cookieHeader = "") {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const separator = entry.indexOf("=");
        if (separator === -1) return null;
        return [
          entry.slice(0, separator),
          decodeURIComponent(entry.slice(separator + 1)),
        ];
      })
      .filter(Boolean),
  );
}

function cookie(name, value, options = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    options.secure ? "SameSite=None" : "SameSite=Lax",
  ];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.secure) {
    parts.push("Secure");
    parts.push("Partitioned");
  }
  return parts.join("; ");
}

function isSecureRequest(req) {
  const proto = req.headers["x-forwarded-proto"];
  return proto === "https" || (typeof proto === "string" && proto.split(",")[0].trim() === "https") || req.secure === true;
}

export function setSessionCookies(req, res, session) {
  const secure = isSecureRequest(req);
  res.setHeader("Set-Cookie", [
    cookie(ACCESS_COOKIE, session.access_token, {
      maxAge: Math.max(1, session.expires_in ?? 3600),
      secure,
    }),
    cookie(REFRESH_COOKIE, session.refresh_token, {
      maxAge: 60 * 60 * 24 * 30,
      secure,
    }),
  ]);
}

export function clearSessionCookies(req, res) {
  const cookies = parseCookies(req?.headers?.cookie);
  if (cookies[ACCESS_COOKIE]) {
    VERIFIED_TOKEN_CACHE.delete(getTokenCacheKey(cookies[ACCESS_COOKIE]));
  }
  const secure = isSecureRequest(req);
  res.setHeader("Set-Cookie", [
    cookie(ACCESS_COOKIE, "", { maxAge: 0, secure }),
    cookie(REFRESH_COOKIE, "", { maxAge: 0, secure }),
  ]);
}

export async function getRequestUser(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let accessToken = cookies[ACCESS_COOKIE];
  const refreshToken = cookies[REFRESH_COOKIE];

  if (!accessToken && !refreshToken) return null;

  if (accessToken) {
    const cachedUser = getCachedUser(accessToken);
    if (cachedUser) {
      return { user: cachedUser, accessToken };
    }
  }

  const supabase = getSupabaseClient();
  let user = null;
  let error = null;

  if (accessToken) {
    const authenticated = await supabase.auth.getUser(accessToken);
    user = authenticated.data.user;
    error = authenticated.error;
    if (!error && user) {
      cacheVerifiedUser(accessToken, user);
    }
  } else {
    error = new Error("Access token missing");
  }

  if (error && refreshToken) {
    const refreshed = await supabase.auth.refreshSession({
      refresh_token: refreshToken,
    });
    if (!refreshed.error && refreshed.data.session) {
      if (res) setSessionCookies(req, res, refreshed.data.session);
      user = refreshed.data.user;
      error = null;
      accessToken = refreshed.data.session.access_token;
      cacheVerifiedUser(accessToken, user);
    }
  }

  if (error || !user) return null;
  return { user, accessToken };
}

export function getUserClient(accessToken) {
  return getAuthenticatedClient(accessToken);
}
