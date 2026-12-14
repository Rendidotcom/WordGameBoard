export function sendJson(res, status, body) {
  res.setHeader("Content-Type", "application/json");
  return res.status(status).json(body);
}

export function requireMethod(req, res, method) {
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
