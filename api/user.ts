import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  getBearerToken,
  requireMethod,
  sendJson,
} from "./_lib/http";
import { getSupabaseClient } from "./_lib/supabase";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
  if (!requireMethod(req, res, "GET")) return res;

  const accessToken = getBearerToken(req);
  if (!accessToken) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  try {
    const supabase = getSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(accessToken);

    if (error || !user) {
      return sendJson(res, 401, { error: "Invalid or expired session" });
    }

    return sendJson(res, 200, {
      user: {
        id: user.id,
        email: user.email,
      },
    });
  } catch (error) {
    console.error("User lookup failed", error);
    return sendJson(res, 500, { error: "Unable to load user" });
  }
}
