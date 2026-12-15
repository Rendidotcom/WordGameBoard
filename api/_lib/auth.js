import { getAuthenticatedClient, getSupabaseClient } from "./supabase.js";

const ACCESS_COOKIE = "wgb_access";
const REFRESH_COOKIE = "wgb_refresh";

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

  const supabase = getSupabaseClient();
  let user = null;
  let error = null;

  if (accessToken) {
    const authenticated = await supabase.auth.getUser(accessToken);
    user = authenticated.data.user;
    error = authenticated.error;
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
    }
  }

  if (error || !user) return null;
  return { user, accessToken: accessToken };
}

export function getUserClient(accessToken) {
  return getAuthenticatedClient(accessToken);
}
