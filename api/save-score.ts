import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  getBearerToken,
  isNonEmptyString,
  requireMethod,
  sendJson,
} from "./_lib/http";
import {
  getAuthenticatedClient,
  getSupabaseClient,
} from "./_lib/supabase";

const WORD_PATTERN = /^[a-z]+$/i;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
  if (!requireMethod(req, res, "POST")) return res;

  const accessToken = getBearerToken(req);
  if (!accessToken) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const { word } = req.body ?? {};
  if (
    !isNonEmptyString(word) ||
    word.trim().length < 2 ||
    word.trim().length > 30 ||
    !WORD_PATTERN.test(word.trim())
  ) {
    return sendJson(res, 400, {
      error: "Word must contain 2-30 letters",
    });
  }

  try {
    const supabase = getSupabaseClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return sendJson(res, 401, { error: "Invalid or expired session" });
    }

    const authenticated = getAuthenticatedClient(accessToken);
    const normalizedWord = word.trim().toLowerCase();
    const points = normalizedWord.length;
    const { data: profile, error: profileError } = await authenticated
      .from("ProfileScores")
      .select("points")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) {
      return sendJson(res, 404, { error: "User profile not found" });
    }

    const nextPoints = profile.points + points;
    const { error: updateError } = await authenticated
      .from("ProfileScores")
      .update({ points: nextPoints })
      .eq("id", user.id);

    if (updateError) {
      return sendJson(res, 500, { error: "Unable to update score" });
    }

    return sendJson(res, 200, {
      word: normalizedWord,
      points: nextPoints,
      addedPoints: points,
    });
  } catch (error) {
    console.error("Score update failed", error);
    return sendJson(res, 500, { error: "Unable to update score" });
  }
}
