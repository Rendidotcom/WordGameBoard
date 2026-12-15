import { getRequestUser } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getFallbackMoves, syncMovesToDatabase } from "./_lib/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  res.setHeader("Cache-Control", "no-store");

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  try {
    const clientMoves = Array.isArray(req.body?.moves) ? req.body.moves : [];
    const wallet = await syncMovesToDatabase(
      authenticated.accessToken,
      authenticated.user,
      clientMoves,
    );
    const moves = getFallbackMoves(authenticated.user.id, 100);

    return sendJson(res, 200, {
      wallet,
      moves,
    });
  } catch (error) {
    console.error("Account sync failed", error);
    return sendJson(res, 500, { error: "Unable to sync account" });
  }
}
