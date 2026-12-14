const ALLOWED_ORIGINS = new Set([
  "https://word-game-board.vercel.app",
  "https://word-game-board-rendis-projects-20b96378.vercel.app",
  "https://word-game-board-git-main-rendis-projects-20b96378.vercel.app",
]);

export function sendJson(res, status, body) {
  res.setHeader("Content-Type", "application/json");
  return res.status(status).json(body);
}

export function requireMethod(req, res, method) {
  const origin = req.headers.origin;
  const requestHost = req.headers.host;
  let originHost = null;
  try {
    originHost = origin ? new URL(origin).host : null;
  } catch {
    originHost = null;
  }
  if (origin && (ALLOWED_ORIGINS.has(origin) || originHost === requestHost)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Vary", "Origin");
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return false;
  }

  if (req.method === method) return true;
  res.setHeader("Allow", method);
  sendJson(res, 405, { error: "Method not allowed" });
  return false;
}

export function getBearerToken(req) {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.startsWith("Bearer ")) return null;

  const token = authorization.slice("Bearer ".length).trim();
  return token || null;
}

export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}
