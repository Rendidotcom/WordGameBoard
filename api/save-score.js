import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { calculateScrabblePoints, normalizeWord } from "./_lib/game.js";
import { requireMethod, sendJson } from "./_lib/http.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const { word } = req.body ?? {};
  const normalizedWord = normalizeWord(word);

  try {
    try {
      calculateScrabblePoints(normalizedWord);
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }

    const dictionaryResponse = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(normalizedWord)}`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!dictionaryResponse.ok) {
      return sendJson(res, 400, { error: "That word is not in the dictionary" });
    }

    const authenticatedClient = getUserClient(authenticated.accessToken);
    const { data, error } = await authenticatedClient.rpc("submit_word", {
      p_user_id: authenticated.user.id,
      p_word: normalizedWord,
    });

    if (error || !data?.[0]) {
      console.error("Score update failed", error);
      return sendJson(res, 500, { error: "Unable to update score" });
    }

    return sendJson(res, 200, {
      word: data[0].word,
      points: data[0].total_points,
      addedPoints: data[0].points,
    });
  } catch (error) {
    console.error("Score update failed", error);
    return sendJson(res, 500, { error: "Unable to update score" });
  }
}
