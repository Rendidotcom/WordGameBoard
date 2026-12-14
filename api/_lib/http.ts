import type { VercelRequest, VercelResponse } from "@vercel/node";

export function sendJson(
  res: VercelResponse,
  status: number,
  body: Record<string, unknown>,
): VercelResponse {
  res.setHeader("Content-Type", "application/json");
  return res.status(status).json(body);
}

export function requireMethod(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
): boolean {
  if (req.method === method) return true;
  res.setHeader("Allow", method);
  sendJson(res, 405, { error: "Method not allowed" });
  return false;
}

export function getBearerToken(req: VercelRequest): string | null {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.startsWith("Bearer ")) return null;

  const token = authorization.slice("Bearer ".length).trim();
  return token || null;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
