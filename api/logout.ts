import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireMethod, sendJson } from "./_lib/http";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
  if (!requireMethod(req, res, "POST")) return res;
  return sendJson(res, 200, { message: "Logged out" });
}
